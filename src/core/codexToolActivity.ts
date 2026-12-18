import { reclaimDeadWriterLock } from './reclaimWriterLock';
import { publishDurableSidecar } from './durableSidecar';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as os from 'os';
import { constants as fsConstants } from 'fs';
import { createHash, randomUUID } from 'crypto';
import { assertStableStorageIdentity, sameStableStorageIdentity } from './storageIdentity';

export interface CodexToolObservation {
 schemaVersion:1; kind:'post-tool'; observationId:string; workspaceId:string;
 providerSessionKey:string; turnKey:string; toolKey:string; category:'shell'|'edit'|'mcp'|'other'; observedAt:number;
}
export interface CodexToolActivityStoreLimits {maxEntries?:number;maxBytes?:number}
const DEFAULT_MAX_ENTRIES=1000,DEFAULT_MAX_BYTES=4*1024*1024,MAX_RECORD_BYTES=1024;
const MAX_DATE_TIMESTAMP=8_640_000_000_000_000;
const HASH=/^[a-f0-9]{64}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Convert a documented Codex post-tool hook to bounded, payload-free metadata. */
export function parseCodexToolObservation(value:unknown,workspaceId:string,observedAt=Date.now()):CodexToolObservation {
 if(!HASH.test(workspaceId)||!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid Codex tool input');
 const input=value as Record<string,unknown>;
 const identifier=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=256&&!/[\x00-\x1f\x7f]/u.test(v);
 if(input.hook_event_name!=='PostToolUse'||!identifier(input.session_id)||!identifier(input.turn_id)||
  !identifier(input.tool_use_id)||!identifier(input.tool_name))throw new Error('Invalid Codex tool identity');
 const digest=(...parts:string[]):string=>{const hash=createHash('sha256');for(const part of parts)hash.update(part,'utf8').update('\0');return hash.digest('hex');};
 const category=input.tool_name==='Bash'||input.tool_name==='shell_command'?'shell':input.tool_name==='apply_patch'?'edit':
  input.tool_name.startsWith('mcp__')?'mcp':'other';
 const observation:CodexToolObservation={schemaVersion:1,kind:'post-tool',observationId:randomUUID(),workspaceId,
  providerSessionKey:digest('codex-session-v1\0',workspaceId,input.session_id),
  turnKey:digest('codex-turn-v1\0',workspaceId,input.session_id,input.turn_id),
  toolKey:digest('codex-tool-v1',workspaceId,input.session_id,input.turn_id,input.tool_use_id),category,observedAt};
 validateCodexToolObservation(observation);return observation;
}

export function validateCodexToolObservation(value:unknown):asserts value is CodexToolObservation {
 if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid Codex tool observation');
 const r=value as Record<string,unknown>;
 const keys=['schemaVersion','kind','observationId','workspaceId','providerSessionKey','turnKey','toolKey','category','observedAt'];
 if(Object.keys(r).length!==keys.length||Object.keys(r).some(key=>!keys.includes(key))||
  r.schemaVersion!==1||r.kind!=='post-tool'||typeof r.observationId!=='string'||!UUID.test(r.observationId)||
  typeof r.workspaceId!=='string'||!HASH.test(r.workspaceId)||
  ![r.providerSessionKey,r.turnKey,r.toolKey].every(key=>typeof key==='string'&&HASH.test(key))||
  !['shell','edit','mcp','other'].includes(String(r.category))||typeof r.category!=='string'||
  typeof r.observedAt!=='number'||!Number.isSafeInteger(r.observedAt)||r.observedAt<0||r.observedAt>MAX_DATE_TIMESTAMP)
  throw new Error('Invalid Codex tool observation identity or bounds');
}

export class CodexToolActivityStore {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly maxEntries: number;
  private readonly maxBytes: number;

  constructor(private readonly root: string, readonly workspaceId: string, limits: CodexToolActivityStoreLimits = {}) {
    if (!path.isAbsolute(root)||!HASH.test(workspaceId)) throw new Error('Invalid Codex tool activity workspace identity');
    this.maxEntries = limits.maxEntries ?? DEFAULT_MAX_ENTRIES;
    this.maxBytes = limits.maxBytes ?? DEFAULT_MAX_BYTES;
    if (!Number.isSafeInteger(this.maxEntries) || this.maxEntries < 1 || !Number.isSafeInteger(this.maxBytes) || this.maxBytes < 1024) throw new Error('Invalid Codex tool activity storage limits');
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
      if(!same(await fs.realpath(path.dirname(this.root)),path.dirname(this.root)))throw new Error('Unsafe Codex tool activity directory');
      await fs.mkdir(this.root,{mode:0o700}).catch(error=>{if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;});
      before=await fs.lstat(this.root,{bigint:true});
    }
    assertStableStorageIdentity(before);
    if(!before.isDirectory()||before.isSymbolicLink()||!same(await fs.realpath(this.root),this.root))throw new Error('Unsafe Codex tool activity directory');
    const check=async()=>{const current=await fs.lstat(this.root,{bigint:true});
      if(!current.isDirectory()||current.isSymbolicLink()||current.dev!==before.dev||current.ino!==before.ino||
        !same(await fs.realpath(this.root),this.root))throw new Error('Codex tool activity directory changed');};
    if(process.platform!=='linux')return task(this.root,check);
    const handle=await fs.open(this.root,fsConstants.O_RDONLY|fsConstants.O_DIRECTORY|(fsConstants.O_NOFOLLOW??0));
    try{const opened=await handle.stat({bigint:true}),pinned='/proc/self/fd/'+handle.fd;
      if(!sameStableStorageIdentity(opened,before)||!same(await fs.realpath(pinned),this.root))throw new Error('Codex tool activity directory changed');
      await check();return await task(pinned,check);
    }finally{await handle.close();}
  }

  private async withFileLock<T>(directory:string,check:()=>Promise<void>,task: () => Promise<T>): Promise<T> {
    const token = randomUUID();
    const lockFile=path.join(directory,'codex-tool-observations-v1.jsonl.lock');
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
    if (!acquired) throw new Error('Codex tool activity history is being updated by another Parallax window');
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
    const file=path.join(directory,'codex-tool-observations-v1.jsonl');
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
        process.platform==='linux'&&await fs.realpath('/proc/self/fd/'+handle.fd)!==await fs.realpath(file)) throw new Error('Unsafe Codex tool activity file');
      const bytes = Buffer.alloc(Number(before.size));
      let offset = 0;
      while (offset < bytes.length) {
        const read = await handle.read(bytes, offset, bytes.length - offset, offset);
        if (read.bytesRead === 0) throw new Error('Codex tool activity history changed while it was read');
        offset += read.bytesRead;
      }
      const after = await handle.stat({bigint:true});
      if (!sameStableStorageIdentity(after,before)||after.nlink!==1n||after.size !== before.size || after.mtimeNs !== before.mtimeNs || after.ctimeNs !== before.ctimeNs) throw new Error('Codex tool activity history changed while it was read');
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } finally {
      await handle.close();
    }
  }

  private parseEntries(raw: string): CodexToolObservation[] {
    if (!raw) return [];
    const lines = raw.split('\n');
    if (lines.at(-1) === '') lines.pop();
    if (lines.length > this.maxEntries) throw new Error('Codex tool activity history exceeds its record limit');
    const ids = new Set<string>(),tools=new Set<string>();
    const entries = lines.map(line => {
      if (!line || Buffer.byteLength(line, 'utf8') > MAX_RECORD_BYTES) throw new Error('Invalid Codex tool activity record size');
      const value = JSON.parse(line) as unknown;
      validateCodexToolObservation(value);
      if (value.workspaceId !== this.workspaceId || ids.has(value.observationId)||tools.has(value.toolKey)) throw new Error('Codex tool activity history contains a duplicate or another workspace identity');
      ids.add(value.observationId);tools.add(value.toolKey);
      return value;
    });
    return entries;
  }

  async append(observation: CodexToolObservation, authorized?:()=>Promise<boolean>): Promise<boolean> {
    validateCodexToolObservation(observation);
    if (observation.workspaceId !== this.workspaceId) throw new Error('Codex tool activity belongs to another workspace');
    const serialized = JSON.stringify(observation);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_RECORD_BYTES) throw new Error('Codex tool activity record exceeds its size limit');
    return this.serialize(async()=>await this.withRoot(true,(directory,check)=>this.withFileLock(directory,check,async () => {
      await check();if(authorized&&!await authorized())return false;
      const entries = this.parseEntries(await this.readRaw(directory));
      if (entries.some(item => item.toolKey === observation.toolKey)) return false;
      if (entries.some(item => item.observationId === observation.observationId)) throw new Error('Duplicate Codex tool activity observation');
      entries.push(observation);
      entries.sort((a, b) => a.observedAt - b.observedAt || a.observationId.localeCompare(b.observationId));
      const contentFor = (rows: readonly CodexToolObservation[]): string => rows.length ? `${rows.map(row => JSON.stringify(row)).join('\n')}\n` : '';
      while (entries.length > this.maxEntries || Buffer.byteLength(contentFor(entries), 'utf8') > this.maxBytes) entries.shift();
      if (!entries.some(item => item.observationId === observation.observationId)) throw new Error('Codex tool activity limits cannot retain this observation');
      const allowed=async()=>{await check();return authorized?await authorized():true;};
      if(!await allowed())return false;
      return publishDurableSidecar(path.join(directory,'codex-tool-observations-v1.jsonl'),contentFor(entries),allowed);
    }))??false);
  }

  async observations(): Promise<CodexToolObservation[]> {
    const raw = await this.withRoot(false,async(directory,check)=>{const result=await this.readRaw(directory);await check();return result;})??'';
    if (Buffer.byteLength(raw, 'utf8') > this.maxBytes) throw new Error('Codex tool activity history exceeds its storage limit');
    return this.parseEntries(raw);
  }
}

function delay(ms:number):Promise<void>{return new Promise(resolve=>setTimeout(resolve,ms));}
