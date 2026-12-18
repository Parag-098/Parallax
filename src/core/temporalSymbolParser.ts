import * as path from 'path';
import { Worker } from 'node:worker_threads';

export const MAX_TEMPORAL_SYMBOL_FILE_BYTES = 512 * 1024;
export const TEMPORAL_PARSER_OLD_GENERATION_MB = 96;
export const TEMPORAL_PARSER_FILE_TIMEOUT_MS = 3_000;
export const TEMPORAL_PARSER_STARTUP_TIMEOUT_MS = 15_000;

export type TemporalDeclarationKind = 'function' | 'class' | 'interface' | 'type' | 'enum' | 'method' | 'method signature' | 'property' | 'getter' | 'setter';

export interface TemporalDeclaration {
  kind: TemporalDeclarationKind;
  name: string;
  container: string[];
  occurrence: number;
  line: number;
  column: number;
  /** SHA-256 of the exact UTF-8 declaration text, when explicitly requested. */
  fingerprint?: string;
  /** Exact declaration text with only its own top-level name omitted. */
  nameIndependentFingerprint?: string;
  /** Syntax-tree evidence, available for supported TypeScript/JavaScript declarations. */
  structure?: {whole?:string;signature?:string;body?:string};
}

export type TemporalParserOutcome =
  | { status: 'ok'; parserVersion: string; declarations: TemporalDeclaration[]; unsupportedDeclarationCount: number }
  | { status: 'incomplete'; reason: 'syntax-diagnostics' | 'node-limit' | 'declaration-limit' | 'fingerprint-limit' | 'parser-error' | 'worker-error' | 'timeout'; parserVersion?: string }
  | { status: 'unsupported'; reason: 'extension' | 'too-large' };

export class TemporalSymbolSearchCancelledError extends Error {
  constructor() {
    super('Temporal symbol search was cancelled');
    this.name = 'TemporalSymbolSearchCancelledError';
  }
}

interface WorkerResponse {
  id: number;
  outcome: TemporalParserOutcome;
}

interface PendingRequest {
  id: number;
  resolve: (outcome: TemporalParserOutcome) => void;
  reject: (error: Error) => void;
  timeout: NodeJS.Timeout;
  cancellationPoll: NodeJS.Timeout;
  message: { id:number; fileName:string; text:string; symbolName?:string; includeFingerprint:boolean; includeNameIndependentFingerprint:boolean; includeStructure:boolean };
}

interface ParserWorkerOptions {
  createWorker?:()=>Worker;
  startupTimeoutMs?:number;
  fileTimeoutMs?:number;
}

function createParserWorker():Worker {
  return new Worker(path.join(__dirname, 'temporalParserWorker.js'), {
    resourceLimits: { maxOldGenerationSizeMb: TEMPORAL_PARSER_OLD_GENERATION_MB, maxYoungGenerationSizeMb: 16, stackSizeMb: 4 },
  });
}

const supportedExtensions = new Set(['.ts', '.tsx', '.js', '.jsx', '.py']);

function workerFileName(extension: string): string {
  return `temporal-symbol-input${extension}`;
}

function validWorkerResponse(value: unknown): value is WorkerResponse {
  if (!value || typeof value !== 'object') return false;
  const response = value as Partial<WorkerResponse>;
  if (!Number.isSafeInteger(response.id) || !response.outcome || typeof response.outcome !== 'object') return false;
  const outcome = response.outcome as Partial<TemporalParserOutcome>;
  if (outcome.status === 'unsupported') return outcome.reason === 'extension' || outcome.reason === 'too-large';
  if (outcome.status === 'incomplete') return ['syntax-diagnostics', 'node-limit', 'declaration-limit', 'fingerprint-limit', 'parser-error', 'worker-error', 'timeout'].includes(outcome.reason ?? '');
  if (outcome.status !== 'ok' || typeof outcome.parserVersion !== 'string' || !Array.isArray(outcome.declarations) || !Number.isSafeInteger(outcome.unsupportedDeclarationCount)) return false;
  if (outcome.declarations.length > 20_000 || outcome.unsupportedDeclarationCount! < 0 || outcome.unsupportedDeclarationCount! > 1_000_000) return false;
  const hash=(value:unknown)=>value===undefined||typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
  return outcome.declarations.every(item => !!item && ['function','class','interface','type','enum','method','method signature','property','getter','setter'].includes(item.kind) && typeof item.name === 'string' && item.name.length <= 512 && Array.isArray(item.container) && item.container.length <= 256 && item.container.every(part => typeof part === 'string' && part.length <= 512) && Number.isSafeInteger(item.line) && item.line > 0 && Number.isSafeInteger(item.column) && item.column > 0 && Number.isSafeInteger(item.occurrence) && item.occurrence > 0 && hash(item.fingerprint) && hash(item.nameIndependentFingerprint) && (item.structure===undefined||!!item.structure&&typeof item.structure==='object'&&Object.keys(item.structure).every(key=>['whole','signature','body'].includes(key))&&hash(item.structure.whole)&&hash(item.structure.signature)&&hash(item.structure.body)));
}

/** A single serial parser isolate is created lazily for each explicit search. */
export class TemporalSymbolParser {
  private worker: Worker | undefined;
  private pending: PendingRequest | undefined;
  private nextRequestId = 0;
  private disposed = false;
  private ready = false;
  constructor(private readonly options:ParserWorkerOptions={}) {}

  async parse(text: string, extension: string, isCancelled: () => boolean, symbolName?: string, includeFingerprint = false, includeNameIndependentFingerprint = false, includeStructure = false): Promise<TemporalParserOutcome> {
    if (this.disposed) throw new Error('Temporal symbol parser is disposed');
    if (!supportedExtensions.has(extension.toLowerCase())) return { status: 'unsupported', reason: 'extension' };
    if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > MAX_TEMPORAL_SYMBOL_FILE_BYTES) return { status: 'unsupported', reason: 'too-large' };
    if (isCancelled()) throw new TemporalSymbolSearchCancelledError();
    if (this.pending) throw new Error('Temporal symbol parser accepts only one file at a time');

    let worker: Worker;
    try { worker = this.getWorker(); }
    catch { return { status: 'incomplete', reason: 'worker-error' }; }
    const id = ++this.nextRequestId;
    return new Promise<TemporalParserOutcome>((resolve, reject) => {
      const timeout = this.deadline(worker,id,this.ready ? this.options.fileTimeoutMs??TEMPORAL_PARSER_FILE_TIMEOUT_MS : this.options.startupTimeoutMs??TEMPORAL_PARSER_STARTUP_TIMEOUT_MS);
      const cancellationPoll = setInterval(() => {
        if (isCancelled()) this.cancelWorker();
      }, 25);
      this.pending = { id, resolve, reject, timeout, cancellationPoll,
        message:{ id, fileName:workerFileName(extension.toLowerCase()), text, symbolName, includeFingerprint, includeNameIndependentFingerprint, includeStructure } };
      if(this.ready)this.dispatch(worker,this.pending);
    });
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    const worker = this.worker;
    this.worker = undefined;
    this.ready = false;
    const pending = this.pending;
    this.pending = undefined;
    if (pending) {
      clearTimeout(pending.timeout);
      clearInterval(pending.cancellationPoll);
      pending.reject(new TemporalSymbolSearchCancelledError());
    }
    if (worker) await worker.terminate().catch(() => undefined);
  }

  private getWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = (this.options.createWorker??createParserWorker)();
    this.worker = worker;
    this.ready = false;
    worker.on('message', (value: unknown) => {
      if(this.worker!==worker)return;
      const pending = this.pending;
      if(!this.ready){
        if(!value||typeof value!=='object'||(value as {type?:unknown}).type!=='ready'||Object.keys(value).length!==1){
          this.stopWorker({status:'incomplete',reason:'worker-error'});return;
        }
        this.ready=true;
        if(pending){clearTimeout(pending.timeout);pending.timeout=this.deadline(worker,pending.id,this.options.fileTimeoutMs??TEMPORAL_PARSER_FILE_TIMEOUT_MS);this.dispatch(worker,pending);}
        return;
      }
      if (!pending) return;
      if (!validWorkerResponse(value) || value.id !== pending.id) {
        this.stopWorker({ status: 'incomplete', reason: 'worker-error' });
        return;
      }
      this.clearPending(pending);
      pending.resolve(value.outcome);
    });
    worker.on('error', () => {if(this.worker===worker)this.stopWorker({ status: 'incomplete', reason: 'worker-error' });});
    worker.on('exit', code => {
      if (this.worker !== worker) return;
      this.worker = undefined;
      this.ready = false;
      if (this.pending) this.stopWorker({ status: 'incomplete', reason: code === 0 ? 'parser-error' : 'worker-error' });
    });
    return worker;
  }

  private deadline(worker:Worker,id:number,ms:number):NodeJS.Timeout{
    return setTimeout(()=>{if(this.worker===worker&&this.pending?.id===id)this.stopWorker({status:'incomplete',reason:'timeout'});},ms);
  }

  private dispatch(worker:Worker,pending:PendingRequest):void{
    try{worker.postMessage(pending.message);}
    catch{if(this.worker===worker)this.stopWorker({status:'incomplete',reason:'worker-error'});}
  }

  private clearPending(pending: PendingRequest): void {
    clearTimeout(pending.timeout);
    clearInterval(pending.cancellationPoll);
    if (this.pending === pending) this.pending = undefined;
  }

  private stopWorker(outcome: TemporalParserOutcome): void {
    const worker = this.worker;
    this.worker = undefined;
    this.ready = false;
    const pending = this.pending;
    this.pending = undefined;
    if (pending) {
      this.clearPending(pending);
      pending.resolve(outcome);
    }
    if (worker) void worker.terminate().catch(() => undefined);
  }

  private cancelWorker(): void {
    const worker = this.worker;
    this.worker = undefined;
    this.ready = false;
    const pending = this.pending;
    this.pending = undefined;
    if (pending) {
      this.clearPending(pending);
      pending.reject(new TemporalSymbolSearchCancelledError());
    }
    if (worker) void worker.terminate().catch(() => undefined);
  }
}
