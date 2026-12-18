import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as path from 'path';
import { JSDOM } from 'jsdom';

type Message = Record<string, unknown>;
const assertMessage = (actual: unknown, expected: unknown): void => {
  // Webview messages originate in the JSDOM realm.
  assert.deepStrictEqual(JSON.parse(JSON.stringify(actual)), expected);
};

async function createWebview() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'vscode-webview://test/', runScripts: 'outside-only', pretendToBeVisual: true,
  });
  const { window } = dom, messages: Message[] = [];
  Object.assign(window, { acquireVsCodeApi: () => ({ postMessage: (message: Message) => messages.push(message) }) });
  window.eval(await fs.readFile(path.join(process.cwd(), 'media', 'main.js'), 'utf8'));
  const send = (data: Message): void => { window.dispatchEvent(new window.MessageEvent('message', { data })); };
  const wait = async (predicate: () => boolean): Promise<void> => {
    const until = Date.now() + 3000;
    while (Date.now() < until) {
      if (predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error('Timed out waiting for regression webview');
  };
  const click = (label: string): void => {
    const button = [...window.document.querySelectorAll('button')].find(item => item.textContent === label);
    assert.ok(button, `Missing button: ${label}`);
    button.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  };
  const session = (id: string): void => send({ type: 'history', events: [], hasMore: false,
    sessions: [{ id, startedAt: 0 }], checkpoints: [], viewedSessionId: id, recording: false });
  const open = (): void => {
    const details = window.document.querySelector('details.activity-card') as HTMLDetailsElement | null;
    assert.ok(details, 'Missing development activity');
    details.open = true;
  };
  const lastLoad = (): Message | undefined => messages.filter(message => message.type === 'load-unified').at(-1);
  await wait(() => messages.some(message => message.type === 'refresh'));
  return { dom, window, messages, send, wait, click, session, open, lastLoad };
}

const row = (id: string, timestamp: number): Message => ({
  id, timestamp, kind: 'history', scope: 'session', sequence: 7, eventKind: 'modify', path: 'src/a.ts',
});
const page = (rows: Message[], next?: Message): Message => ({ rows, ...(next ? { next } : {}), incomplete: false, unavailable: [] });

describe('Regression investigation webview', () => {
  it('preserves native disclosure keyboard behavior and routes manual task actions',async()=>{
    const ui=await createWebview();
    try{
      ui.session('s1');
      await ui.wait(()=>ui.window.document.querySelector<HTMLSelectElement>('select[aria-label="Session"]')?.value==='s1');
      const summary=[...ui.window.document.querySelectorAll('summary')].find(item=>item.textContent==='Manual Agent Tasks')!;
      const key=new ui.window.KeyboardEvent('keydown',{key:' ',bubbles:true,cancelable:true});
      summary.dispatchEvent(key);assert.equal(key.defaultPrevented,false);
      ui.click('Start task');assertMessage(ui.messages.at(-1),{type:'workspace-tool-action',sessionId:'s1',action:'start-agent-task'});
      ui.click('Review or finish tasks');assertMessage(ui.messages.at(-1),{type:'workspace-tool-action',sessionId:'s1',action:'review-agent-tasks'});
    }finally{ui.dom.window.close();}
  });
  it('loads experiment and memory tools with scoped actions and rejects stale or invalid responses',async()=>{
    const ui=await createWebview();
    try{
      ui.session('s1');
      await ui.wait(()=>ui.window.document.querySelector<HTMLSelectElement>('select[aria-label="Session"]')?.value==='s1');
      const lab=[...ui.window.document.querySelectorAll('details')].find(d=>d.querySelector('summary')?.textContent==='Experiment Lab')!;
      lab.open=true;lab.dispatchEvent(new ui.window.Event('toggle'));
      await ui.wait(()=>ui.messages.some(m=>m.type==='load-workspace-tools'));
      const request=ui.messages.filter(m=>m.type==='load-workspace-tools').at(-1)!;
      const id='12345678-1234-4123-8123-123456789abc';
      const tools={experiments:[{id,name:'Trial',phase:'after',status:'ready',createdAt:1,
        verification:{profileId:'tests',status:'failed',durationMs:2000}}],
        notes:[{id,text:'Investigated the parser',createdAt:1,evidence:'Event #2',category:'decision'}],unavailableNotes:1,moreNotes:false};
      ui.send({type:'workspace-tools',sessionId:'old',requestId:request.requestId,tools});
      ui.send({type:'workspace-tools',sessionId:'s1',requestId:request.requestId,tools:{...tools,experiments:[{}]}});
      await ui.wait(()=>lab.textContent?.includes('Workspace tools are unavailable')===true);
      ui.click('Refresh');
      const next=ui.messages.filter(m=>m.type==='load-workspace-tools').at(-1)!;
      ui.send({type:'workspace-tools',sessionId:'s1',requestId:next.requestId,tools});
      await ui.wait(()=>lab.textContent?.includes('Latest verification · tests · failed · 2.0s')===true);
      ui.click('Manage Trial');
      assertMessage(ui.messages.at(-1),{type:'workspace-tool-action',sessionId:'s1',action:'manage-experiment',id});
      ui.click('Create experiment');
      assertMessage(ui.messages.at(-1),{type:'workspace-tool-action',sessionId:'s1',action:'create-experiment'});
      await ui.wait(()=>ui.window.document.body.textContent?.includes('Investigated the parser')===true);
      ui.click('Add evidence-linked note');
      assertMessage(ui.messages.at(-1),{type:'workspace-tool-action',sessionId:'s1',action:'add-note'});
      ui.send({type:'workspace-tools-changed',sessionId:'s1'});
      await ui.wait(()=>ui.messages.filter(m=>m.type==='load-workspace-tools').length===3);
    }finally{ui.dom.window.close();}
  });
  it('loads workspace overview and routes quick actions', async () => {
    const ui=await createWebview();
    try{
      ui.session('s1');
      await ui.wait(()=>!!ui.window.document.querySelector('details.activity-card'));
      await ui.wait(()=>[...ui.window.document.querySelectorAll('details')].some(d=>d.querySelector('summary')?.textContent==='Workspace overview'));
      const overview=[...ui.window.document.querySelectorAll('details')].find(d=>d.querySelector('summary')?.textContent==='Workspace overview')!;
      overview.open=true;
      overview.dispatchEvent(new ui.window.Event('toggle'));
      await ui.wait(()=>ui.messages.some(message=>message.type==='load-overview'));
      const request=ui.messages.filter(message=>message.type==='load-overview').at(-1)!;
      ui.send({type:'workspace-overview',sessionId:'s1',requestId:request.requestId,
        overview:{storage:{bytes:1024,entries:2,incomplete:false},state:'no-passing-run',recentFailures:0}});
      await ui.wait(()=>overview.textContent?.includes('No complete passing endpoint')===true);
      ui.click('Run verification');
      assertMessage(ui.messages.at(-1),{type:'overview-action',action:'run-verification'});
    }finally{ui.dom.window.close();}
  });
  it('loads, pages, navigates and investigates session-linked observations', async () => {
    const ui = await createWebview();
    try {
      ui.session('s1');
      await ui.wait(() => !!ui.window.document.querySelector('details.activity-card'));
      ui.open();
      await ui.wait(() => !!ui.lastLoad());
      const first = ui.lastLoad()!;
      assert.strictEqual(first.sessionId, 's1');
      assert.strictEqual(first.cursor, undefined);
      const cursor = { fingerprint: 'a'.repeat(64), offset: 100 };
      ui.send({ type: 'unified-page', sessionId: 's1', requestId: first.requestId, page: page([
        row('history:7', 2000),
        { id: 'verification:run1', timestamp: 1500, kind: 'verification', scope: 'session',
          runId: 'run1', profileId: 'tests', status: 'failed', result: 'failed', sequence: 7, phase: 'after' },
        { id: 'agent:1', timestamp: 1000, kind: 'agent', scope: 'workspace', turnKey: 'turn1', state: 'open' },
        { id: 'debug:d1', timestamp: 1001, kind: 'debug', scope: 'session', runId: 'r1', phase: 'started' },
        { id: 'codex-tool:c1', timestamp: 1002, kind: 'codex-tool', scope: 'workspace', category: 'shell' },
        { id: 'agent-boundary:b1', timestamp: 1003, kind: 'agent-boundary', scope: 'workspace', provider: 'Cline', boundary: 'task-started' },
      ], cursor) });
      await ui.wait(() => ui.window.document.body.textContent?.includes('workspace observation') === true);
      assert.match(ui.window.document.body.textContent ?? '', /Timing alone does not establish causation/);
      assert.match(ui.window.document.body.textContent ?? '', /Debug session · started/);
      assert.match(ui.window.document.body.textContent ?? '', /Codex tool observation · shell · workspace observation/);
      assert.match(ui.window.document.body.textContent ?? '', /Cline · task started · workspace observation/);
      ui.click('Open');
      assertMessage(ui.messages.at(-1), { type: 'open-history', sessionId: 's1', sequence: 7, path: 'src/a.ts' });
      ui.click('Investigate');
      assertMessage(ui.messages.at(-1), { type: 'investigate-run', sessionId: 's1', runId: 'run1' });
      ui.click('Next');
      const second = ui.lastLoad()!;
      assertMessage(second.cursor, cursor);
      ui.send({ type: 'unified-page', sessionId: 's1', requestId: first.requestId, page: page([row('stale', 3000)]) });
      ui.send({ type: 'unified-page', sessionId: 's1', requestId: second.requestId, page: page([]) });
      await ui.wait(() => ui.window.document.body.textContent?.includes('No observations are available') === true);
      ui.click('Previous');
      const back = ui.lastLoad()!;
      assert.strictEqual(back.cursor, undefined);
      ui.send({ type: 'unified-error', sessionId: 's1', requestId: back.requestId, message: 'Timeline changed' });
      await ui.wait(() => ui.window.document.body.textContent?.includes('Timeline changed') === true);
      ui.click('Refresh activity');
      assert.strictEqual(ui.lastLoad()!.cursor, undefined);
    } finally { ui.dom.window.close(); }
  });

  it('routes recovery and isolated experiments with the investigation fingerprint', async () => {
    const ui = await createWebview();
    try {
      ui.session('s1');
      await ui.wait(() => !!ui.window.document.querySelector('details.activity-card'));
      const investigation = { schemaVersion: 1, sessionId: 's1', fingerprint: 'a'.repeat(64), profileId: 'tests',
        passingRunId: 'pass', failingRunId: 'fail', passingSequence: 3, failingSequence: 7, profileMatch: 'same',
        excludedChanges: 0, changes: [{ id: 'unit1', path: 'src/a.ts', kind: 'modified', beforeHash: 'b'.repeat(64), afterHash: 'c'.repeat(64) }] };
      ui.send({ type: 'regression-state', sessionId: 's1', investigation });
      await ui.wait(() => !!ui.window.document.querySelector('[aria-label="Regression investigation"]'));
      assert.match(ui.window.document.body.textContent ?? '', /Changes have not been established as causes/);
      ui.click('Passing');
      assertMessage(ui.messages.at(-1), { type: 'open-history', sessionId: 's1', sequence: 3, path: 'src/a.ts' });
      ui.click('Failing');
      assertMessage(ui.messages.at(-1), { type: 'open-history', sessionId: 's1', sequence: 7, path: 'src/a.ts' });
      ui.click('Review selective recovery');
      assertMessage(ui.messages.at(-1), { type: 'review-regression-recovery', sessionId: 's1', fingerprint: investigation.fingerprint });
      ui.click('Explain evidence with local AI');
      assertMessage(ui.messages.at(-1), { type: 'explain-regression', sessionId: 's1', fingerprint: investigation.fingerprint });
      ui.click('Run isolated experiment');
      assertMessage(ui.messages.at(-1), { type: 'run-regression-experiment', sessionId: 's1', fingerprint: investigation.fingerprint });
      ui.send({ type: 'regression-experiment', sessionId: 's1', fingerprint: 'wrong', result: { status: 'one-minimal', units: ['unit1'], observations: [], cleanup: 'complete' } });
      ui.send({ type: 'regression-experiment', sessionId: 's1', fingerprint: investigation.fingerprint, result: { status: 'one-minimal', units: ['unit1'], observations: [{}, {}], cleanup: 'complete' } });
      await ui.wait(() => ui.window.document.body.textContent?.includes('2 executions observed') === true);
      assert.match(ui.window.document.querySelector('[aria-label="Regression investigation"]')?.textContent ?? '', /src\/a\.ts/);
      ui.click('Review experimentally supported recovery');
      assertMessage(ui.messages.at(-1), { type: 'review-experimental-recovery', sessionId: 's1', fingerprint: investigation.fingerprint });
      ui.send({ type: 'regression-experiment-reset', sessionId: 's1', fingerprint: investigation.fingerprint });
      await ui.wait(() => ![...ui.window.document.querySelectorAll('button')].some(button => button.textContent === 'Review experimentally supported recovery'));
      ui.send({ type: 'regression-state', sessionId: 's1', investigation: { ...investigation, profileMatch: 'different' } });
      await ui.wait(() => ui.window.document.body.textContent?.includes('configuration changed') === true);
      assert.ok(![...ui.window.document.querySelectorAll('button')].some(button => button.textContent === 'Run isolated experiment'));
      ui.send({ type: 'unified-reset', sessionId: 's1' });
      await ui.wait(() => !ui.window.document.body.textContent?.includes('2 executions observed'));
    } finally { ui.dom.window.close(); }
  });

  it('drops stale pages after policy reset and session changes and rejects invalid dates', async () => {
    const ui = await createWebview();
    try {
      ui.session('s1');
      await ui.wait(() => !!ui.window.document.querySelector('details.activity-card'));
      ui.open();
      await ui.wait(() => !!ui.lastLoad());
      const old = ui.lastLoad()!;
      ui.send({ type: 'unified-reset', sessionId: 's1' });
      ui.send({ type: 'unified-page', sessionId: 's1', requestId: old.requestId, page: page([row('private', 1000)]) });
      await ui.wait(() => !ui.window.document.body.textContent?.includes('Loading activity'));
      assert.ok(!ui.window.document.querySelector('details.activity-card')?.textContent?.includes('src/a.ts'));
      ui.click('Refresh activity');
      const fresh = ui.lastLoad()!;
      ui.send({ type: 'unified-page', sessionId: 's1', requestId: fresh.requestId, page: page([row('invalid', 8_640_000_000_000_001)]) });
      await ui.wait(() => ui.window.document.body.textContent?.includes('Activity response is invalid') === true);
      assert.strictEqual(ui.window.document.querySelectorAll('details.activity-card time').length, 0);
      ui.click('Refresh activity');
      const valid = ui.lastLoad()!;
      ui.send({ type: 'unified-page', sessionId: 's1', requestId: valid.requestId, page: page([row('visible', 1000)]) });
      await ui.wait(() => ui.window.document.querySelectorAll('details.activity-card time').length === 1);
      ui.send({ type: 'unified-reset', sessionId: 's1' });
      await ui.wait(() => ui.window.document.querySelectorAll('details.activity-card time').length === 0);
      const oldDetails = ui.window.document.querySelector('details.activity-card');
      ui.session('s2');
      await ui.wait(() => !!ui.window.document.querySelector('details.activity-card') && ui.window.document.querySelector('details.activity-card') !== oldDetails);
      ui.send({ type: 'unified-page', sessionId: 's1', requestId: fresh.requestId, page: page([row('stale', 1000)]) });
      ui.send({ type: 'regression-state', sessionId: 's1', investigation: { schemaVersion: 1, sessionId: 's1', changes: [] } });
      await new Promise(resolve => setTimeout(resolve, 30));
      assert.strictEqual(ui.window.document.querySelector('[aria-label="Regression investigation"]'), null);
      assert.strictEqual(ui.window.document.querySelectorAll('details.activity-card time').length, 0);
    } finally { ui.dom.window.close(); }
  });
});
