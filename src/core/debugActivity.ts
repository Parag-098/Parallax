import { reclaimDeadWriterLock } from './reclaimWriterLock';
import { publishDurableSidecar } from './durableSidecar';
import { assertHistoryActivityWritable } from './historyLinkedActivityWriter';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as os from 'os';
import { constants as fsConstants } from 'fs';
import { randomUUID } from 'crypto';
import { assertStableStorageIdentity, sameStableStorageIdentity } from './storageIdentity';

export interface DebugObservation {
 schemaVersion:1; kind:'boundary'; observationId:string; runId:string; workspaceId:string; sessionId:string;
 phase:'started'|'terminated'; observedAt:number;
}
export interface DebugActivityStoreLimits {maxEntries?:number;maxBytes?:number}
const DEFAULT_MAX_ENTRIES=1000,DEFAULT_MAX_BYTES=4*1024*1024,MAX_RECORD_BYTES=1024;
const MAX_DATE_TIMESTAMP=8_640_000_000_000_000;
const HASH=/^[a-f0-9]{64}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function validateDebugObservation(value:unknown):asserts value is DebugObservation {
 if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid debug activity record');
 const r=value as Record<string,unknown>;
 const keys=['schemaVersion','kind','observationId','runId','workspaceId','sessionId','phase','observedAt'];
 if(Object.keys(r).length!==keys.length||Object.keys(r).some(key=>!keys.includes(key))||
  r.schemaVersion!==1||r.kind!=='boundary'||typeof r.observationId!=='string'||!UUID.test(r.observationId)||
  typeof r.runId!=='string'||!UUID.test(r.runId)||typeof r.workspaceId!=='string'||!HASH.test(r.workspaceId)||
  typeof r.sessionId!=='string'||!UUID.test(r.sessionId)||(r.phase!=='started'&&r.phase!=='terminated')||
  typeof r.observedAt!=='number'||!Number.isSafeInteger(r.observedAt)||r.observedAt<0||r.observedAt>MAX_DATE_TIMESTAMP)
  throw new Error('Invalid debug activity identity or bounds');
}

export class DebugActivityStore {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly maxEntries: number;
  private readonly maxBytes: number;

  static forHistory(historyRoot:string,workspaceId:string,limits:DebugActivityStoreLimits={}):DebugActivityStore {
    if(!path.isAbsolute(historyRoot))throw new Error('Invalid debug history location');
    const root=path.resolve(historyRoot);return new DebugActivityStore(path.join(root,'black-box'),workspaceId,limits,root);
  }

  constructor(private readonly root: string, readonly workspaceId: string, limits: DebugActivityStoreLimits = {},
    private readonly historyRoot?:string) {
    if (!path.isAbsolute(root)||!HASH.test(workspaceId)) throw new Error('Invalid debug activity workspace identity');
    this.maxEntries = limits.maxEntries ?? DEFAULT_MAX_ENTRIES;
    this.maxBytes = limits.maxBytes ?? DEFAULT_MAX_BYTES;
    if (!Number.isSafeInteger(this.maxEntries) || this.maxEntries < 1 || !Number.isSafeInteger(this.maxBytes) || this.maxBytes < 1024) throw new Error('Invalid debug activity storage limits');
  }

  private serialize<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task, task);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private async withRoot<T>(create:boolean,task:(directory:string,check:()=>Promise<void>)=>Promise<T>):Promise<T|undefined>{
    const same=(a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
    let before:import('fs').BigIntStats;
    try{before=await fs.lstat(this.root,{bigint:true});}catch(error){
      if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;
      if(!create)return undefined;
      if(!same(await fs.realpath(path.dirname(this.root)),path.dirname(this.root)))throw new Error('Unsafe debug activity directory');
      await fs.mkdir(this.root,{mode:0o700}).catch(error=>{if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;});
      before=await fs.lstat(this.root,{bigint:true});
    }
    assertStableStorageIdentity(before);
    if(!before.isDirectory()||before.isSymbolicLink()||!same(await fs.realpath(this.root),this.root))throw new Error('Unsafe debug activity directory');
    const check=async()=>{const current=await fs.lstat(this.root,{bigint:true});
      if(!current.isDirectory()||current.isSymbolicLink()||current.dev!==before.dev||current.ino!==before.ino||
        !same(await fs.realpath(this.root),this.root))throw new Error('Debug activity directory changed');};
    if(process.platform!=='linux')return task(this.root,check);
    const handle=await fs.open(this.root,fsConstants.O_RDONLY|fsConstants.O_DIRECTORY|(fsConstants.O_NOFOLLOW??0));
    try{const opened=await handle.stat({bigint:true}),pinned='/proc/self/fd/'+handle.fd;
      if(!sameStableStorageIdentity(opened,before)||!same(await fs.realpath(pinned),this.root))throw new Error('Debug activity directory changed');
      await check();return await task(pinned,check);
    }finally{await handle.close();}
  }

  private async withFileLock<T>(directory:string,check:()=>Promise<void>,task: () => Promise<T>): Promise<T> {
    const token = randomUUID();
    const lockFile=path.join(directory,'debug-observations-v1.jsonl.lock');
    let acquired = false;
    for (let attempt = 0; attempt < 80; attempt++) {
      let handle;
      try {
        await check();handle = await fs.open(lockFile, 'wx', 0o600);
        try {
          await handle.writeFile(JSON.stringify({ token, pid: process.pid, host: os.hostname() }));
        } catch (error) {
          await handle.close();
          await fs.unlink(lockFile).catch(() => undefined);
          throw error;
        }
        await handle.close();
        acquired = true;
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        await reclaimDeadWriterLock(lockFile,`${lockFile}.reclaim`);
        await delay(50);
      }
    }
    if (!acquired) throw new Error('Debug activity history is being updated by another Parallax window');
    try {
      return await task();
    } finally {
      try{await check();const owner = await this.readLockOwner(lockFile);
        if (owner?.token === token) await fs.unlink(lockFile);
      }catch{/* A changed directory or lock is left for inspection. */}
    }
  }

  private async readLockOwner(lockFile:string): Promise<{ token?: string; pid?: number; host?: string } | undefined> {
    const handle = await fs.open(lockFile, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > 1024) return undefined;
      return JSON.parse(await handle.readFile('utf8')) as { token?: string; pid?: number; host?: string };
    } finally {
      await handle.close();
    }
  }

  private async readRaw(directory:string): Promise<string> {
    const file=path.join(directory,'debug-observations-v1.jsonl');
    let handle;
    try {
      handle = await fs.open(file, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
      throw error;
    }
    try {
      const before = await handle.stat({bigint:true});
      const located=await fs.lstat(file,{bigint:true});
      if (!before.isFile() || !located.isFile()||located.isSymbolicLink()||!sameStableStorageIdentity(before,located)||before.nlink!==1n||before.size > BigInt(this.maxBytes)||
        process.platform==='linux'&&await fs.realpath('/proc/self/fd/'+handle.fd)!==await fs.realpath(file)) throw new Error('Unsafe debug activity file');
      const bytes = Buffer.alloc(Number(before.size));
      let offset = 0;
      while (offset < bytes.length) {
        const read = await handle.read(bytes, offset, bytes.length - offset, offset);
        if (read.bytesRead === 0) throw new Error('Debug activity history changed while it was read');
        offset += read.bytesRead;
      }
      const after = await handle.stat({bigint:true});
      if (!sameStableStorageIdentity(after,before)||after.nlink!==1n||after.size !== before.size || after.mtimeNs !== before.mtimeNs || after.ctimeNs !== before.ctimeNs) throw new Error('Debug activity history changed while it was read');
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } finally {
      await handle.close();
    }
  }

  private parseEntries(raw: string): DebugObservation[] {
    if (!raw) return [];
    const lines = raw.split('\n');
    if (lines.at(-1) === '') lines.pop();
    if (lines.length > this.maxEntries) throw new Error('Debug activity history exceeds its record limit');
    const ids = new Set<string>();
    const entries = lines.map(line => {
      if (!line || Buffer.byteLength(line, 'utf8') > MAX_RECORD_BYTES) throw new Error('Invalid debug activity record size');
      const value = JSON.parse(line) as unknown;
      validateDebugObservation(value);
      if (value.workspaceId !== this.workspaceId || ids.has(value.observationId)) throw new Error('Debug activity history contains a duplicate or another workspace identity');
      ids.add(value.observationId);
      return value;
    });
    return entries;
  }

  async append(observation: DebugObservation, authorized?:()=>Promise<boolean>): Promise<boolean> {
    validateDebugObservation(observation);
    if (observation.workspaceId !== this.workspaceId) throw new Error('Debug activity belongs to another workspace');
    const serialized = JSON.stringify(observation);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_RECORD_BYTES) throw new Error('Debug activity record exceeds its size limit');
    return this.serialize(async()=>await this.withRoot(true,(directory,check)=>this.withFileLock(directory,check,async () => {
      await check();if(authorized&&!await authorized())return false;
      await assertHistoryActivityWritable(this.historyRoot,this.workspaceId,observation.sessionId);
      const entries = this.parseEntries(await this.readRaw(directory));
      if (entries.some(item => item.observationId === observation.observationId)) throw new Error('Duplicate debug activity observation');
      entries.push(observation);
      entries.sort((a, b) => a.observedAt - b.observedAt || a.observationId.localeCompare(b.observationId));
      const contentFor = (rows: readonly DebugObservation[]): string => rows.length ? `${rows.map(row => JSON.stringify(row)).join('\n')}\n` : '';
      while (entries.length > this.maxEntries || Buffer.byteLength(contentFor(entries), 'utf8') > this.maxBytes) entries.shift();
      if (!entries.some(item => item.observationId === observation.observationId)) throw new Error('Debug activity limits cannot retain this observation');
      const allowed=async()=>{await check();await assertHistoryActivityWritable(this.historyRoot,this.workspaceId,observation.sessionId);return authorized?await authorized():true;};
      if(!await allowed())return false;
      return publishDurableSidecar(path.join(directory,'debug-observations-v1.jsonl'),contentFor(entries),allowed);
    }))??false);
  }

  async observations(): Promise<DebugObservation[]> {
    const raw = await this.withRoot(false,async(directory,check)=>{const result=await this.readRaw(directory);await check();return result;})??'';
    if (Buffer.byteLength(raw, 'utf8') > this.maxBytes) throw new Error('Debug activity history exceeds its storage limit');
    return this.parseEntries(raw);
  }
}

function delay(ms:number):Promise<void>{return new Promise(resolve=>setTimeout(resolve,ms));}
