import { strict as assert } from 'assert';
import { EventEmitter } from 'events';
import { Worker } from 'node:worker_threads';
import { MAX_TEMPORAL_SYMBOL_FILE_BYTES, TEMPORAL_PARSER_OLD_GENERATION_MB, TemporalSymbolParser, TemporalSymbolSearchCancelledError } from '../src/core/temporalSymbolParser';

describe('bounded temporal syntax parser worker', () => {
  class FakeWorker extends EventEmitter {
    requests:unknown[]=[];
    terminated=false;
    respond=true;
    postMessage(request:{id:number}):void{
      this.requests.push(request);
      if(this.respond)queueMicrotask(()=>this.emit('message',{id:request.id,outcome:{status:'ok',parserVersion:'test',declarations:[],unsupportedDeclarationCount:0}}));
    }
    async terminate():Promise<number>{this.terminated=true;return 0;}
    asWorker():Worker{return this as unknown as Worker;}
  }
  it('waits for readiness before starting the file deadline',async()=>{
    const worker=new FakeWorker(),parser=new TemporalSymbolParser({createWorker:()=>worker.asWorker(),startupTimeoutMs:1000,fileTimeoutMs:25});
    try{
      const result=parser.parse('function f() {}','.ts',()=>false);
      await new Promise(resolve=>setTimeout(resolve,75));assert.equal(worker.requests.length,0);
      worker.emit('message',{type:'ready'});assert.equal((await result).status,'ok');assert.equal(worker.requests.length,1);
    }finally{await parser.dispose();}
  });
  it('bounds startup and file time separately and ignores events from replaced workers',async()=>{
    const workers:FakeWorker[]=[],parser=new TemporalSymbolParser({createWorker:()=>{
      const worker=new FakeWorker();workers.push(worker);return worker.asWorker();
    },startupTimeoutMs:30,fileTimeoutMs:30});
    try{
      assert.deepEqual(await parser.parse('x','.ts',()=>false),{status:'incomplete',reason:'timeout'});
      assert.equal(workers[0]!.terminated,true);
      const next=parser.parse('x','.ts',()=>false);workers[0]!.emit('error',new Error('late'));
      workers[0]!.emit('message',{type:'ready'});workers[1]!.respond=false;workers[1]!.emit('message',{type:'ready'});
      assert.deepEqual(await next,{status:'incomplete',reason:'timeout'});assert.equal(workers[1]!.terminated,true);
      const last=parser.parse('x','.ts',()=>false);workers[2]!.emit('message',{type:'ready'});
      assert.equal((await last).status,'ok');
    }finally{await parser.dispose();}
  });
  it('cancels and disposes while waiting for startup',async()=>{
    const workers:FakeWorker[]=[],parser=new TemporalSymbolParser({createWorker:()=>{
      const worker=new FakeWorker();workers.push(worker);return worker.asWorker();
    }});
    let cancelled=false;const first=parser.parse('x','.ts',()=>cancelled);cancelled=true;
    await assert.rejects(first,TemporalSymbolSearchCancelledError);assert.equal(workers[0]!.terminated,true);
    const second=parser.parse('x','.ts',()=>false);await parser.dispose();
    await assert.rejects(second,TemporalSymbolSearchCancelledError);assert.equal(workers[1]!.terminated,true);
  });
  it('returns exact named declaration locations, lexical scopes, and deterministic same-scope occurrences', async () => {
    const parser = new TemporalSymbolParser();
    try {
      const result = await parser.parse([
        'export function locate() {}',
        'export function locate() {}',
        'class Box {',
        '  field = 1;',
        '  run() {}',
        '  get value() { return 1; }',
        '  set value(input: number) {}',
        '}',
        'interface Contract { run(): void; title: string; [Symbol.iterator](): unknown; }',
        'type Alias = string;',
      ].join('\n'), '.ts', () => false);
      assert.strictEqual(result.status, 'ok');
      if (result.status !== 'ok') return;
      assert.strictEqual(result.parserVersion, '5.9.3');
      assert.deepStrictEqual(result.declarations.filter(item => item.name === 'locate').map(item => ({ kind: item.kind, occurrence: item.occurrence, line: item.line })), [
        { kind: 'function', occurrence: 1, line: 1 },
        { kind: 'function', occurrence: 2, line: 2 },
      ]);
      assert.ok(result.declarations.some(item => item.name === 'run' && item.kind === 'method' && item.container.join('.') === 'Box' && item.line === 5));
      assert.ok(result.declarations.some(item => item.name === 'field' && item.kind === 'property' && item.container.join('.') === 'Box'));
      assert.ok(result.declarations.some(item => item.name === 'value' && item.kind === 'getter'));
      assert.ok(result.declarations.some(item => item.name === 'value' && item.kind === 'setter'));
      assert.ok(result.declarations.some(item => item.name === 'run' && item.kind === 'method signature' && item.container.join('.') === 'Contract'));
      assert.ok(result.declarations.some(item => item.name === 'title' && item.kind === 'property' && item.container.join('.') === 'Contract'));
      assert.ok(result.declarations.some(item => item.name === 'Alias' && item.kind === 'type'));
      assert.ok(result.unsupportedDeclarationCount >= 1, 'computed members are visible as unsupported coverage');

      const unsupportedScopes = await parser.parse('const left = { run() {} }; const right = { run() {} }; const Anonymous = class { run() {} }; export default class { run() {} }; const callback = () => { function local() {} };', '.ts', () => false, 'run');
      assert.strictEqual(unsupportedScopes.status, 'ok');
      if (unsupportedScopes.status === 'ok') {
        assert.strictEqual(unsupportedScopes.declarations.length, 0, 'methods without a supported named lexical container must not look identical');
        assert.ok(unsupportedScopes.unsupportedDeclarationCount >= 5);
      }

      const namedClassExpression = await parser.parse('const Box = class Inner { run() {} };', '.ts', () => false, 'run');
      assert.strictEqual(namedClassExpression.status, 'ok');
      if (namedClassExpression.status === 'ok') assert.deepStrictEqual(namedClassExpression.declarations.map(item => item.container), [['Inner']]);
    } finally {
      await parser.dispose();
    }
  });

  it('uses syntax diagnostics to reject malformed TypeScript, JavaScript and JSX rather than returning a clean miss', async () => {
    const parser = new TemporalSymbolParser();
    try {
      assert.deepStrictEqual(await parser.parse('function {', '.ts', () => false), { status: 'incomplete', reason: 'syntax-diagnostics', parserVersion: '5.9.3' });
      const jsx = await parser.parse('const view = <Panel>unfinished', '.tsx', () => false);
      assert.strictEqual(jsx.status, 'incomplete');
      if (jsx.status === 'incomplete') assert.strictEqual(jsx.reason, 'syntax-diagnostics');
      assert.deepStrictEqual(await parser.parse('const value: number = 1;', '.js', () => false),
        { status: 'incomplete', reason: 'syntax-diagnostics', parserVersion: '5.9.3' });
      assert.strictEqual((await parser.parse('const value: number = 1;', '.ts', () => false)).status, 'ok');
      assert.strictEqual((await parser.parse('export function View() { return <Panel />; }', '.jsx', () => false)).status, 'ok');
    } finally {
      await parser.dispose();
    }
  });

  it('reports unsupported extensions, enforces the 512 KiB input bound, and terminates on cancellation', async () => {
    const parser = new TemporalSymbolParser();
    try {
      assert.deepStrictEqual(await parser.parse('def target(): pass', '.rb', () => false), { status: 'unsupported', reason: 'extension' });
      assert.deepStrictEqual(await parser.parse('x'.repeat(MAX_TEMPORAL_SYMBOL_FILE_BYTES + 1), '.ts', () => false), { status: 'unsupported', reason: 'too-large' });
      await assert.rejects(parser.parse('export function target() {}', '.ts', () => true), TemporalSymbolSearchCancelledError);
      assert.strictEqual(TEMPORAL_PARSER_OLD_GENERATION_MB, 96);
    } finally {
      await parser.dispose();
    }
  });

  it('terminates a worker after an in-flight request is cancelled and creates a fresh worker for later work', async () => {
    const parser = new TemporalSymbolParser();
    try {
      const source = Array.from({ length: 10_000 }, (_, index) => `export function cancelProbe${index}() { return ${index}; }`).join('\n');
      assert.ok(Buffer.byteLength(source, 'utf8') <= MAX_TEMPORAL_SYMBOL_FILE_BYTES);
      let cancelled = false;
      const pending = parser.parse(source, '.ts', () => cancelled, 'cancelProbe9999');
      const cancelTimer = setTimeout(() => { cancelled = true; }, 50);
      try { await assert.rejects(pending, TemporalSymbolSearchCancelledError); }
      finally { clearTimeout(cancelTimer); }
      const recovered = await parser.parse('export function afterCancel() {}', '.ts', () => false, 'afterCancel');
      assert.strictEqual(recovered.status, 'ok');
      if (recovered.status === 'ok') assert.deepStrictEqual(recovered.declarations.map(item => item.name), ['afterCancel']);
    } finally {
      await parser.dispose();
    }
  });
});
