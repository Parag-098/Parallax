import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { hashContent } from '../src/core/content';
import { CausalResultStore } from '../src/core/causalResults';
import { createFileCausalChangePlan } from '../src/core/causalChangePlan';
import { createMemoryCausalResolver } from '../src/core/developmentMemoryEvidence';
import { HistoryStore } from '../src/core/store';
import { manageMemory } from '../src/core/managedMemory';
import { LocalInspection, loadInspectionConfig } from '../src/core/localInspection';
import type { RegressionInvestigation } from '../src/core/regressionInvestigation';
import { createCausalFixtureSession } from './causalSessionFixture';

describe('causal-linked development notes', () => {
  it('validates reports for confirmed management and read-only inspection', async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-memory-causal-'));
    const workspaceId = hashContent('causal memory workspace');
    const config = { directory, workspaceId, patterns: [], rootPrefixes: [] };
    try {
      const reports = new CausalResultStore(directory, workspaceId);
      const investigation = { fingerprint: hashContent('investigation'), sessionId: await createCausalFixtureSession(directory,workspaceId),
        passingRunId: randomUUID(), failingRunId: randomUUID(),
        changes: [{id:hashContent('change'),path:'private/hidden.ts',kind:'modified'}] } as unknown as RegressionInvestigation;
      await reports.add(investigation, { status: 'inconclusive', units: [], observations: [], cleanup: 'complete' },
        createFileCausalChangePlan(investigation));
      const report = (await reports.list()).reports[0]!;
      const evidence = { kind: 'causal' as const, reportId: report.id };
      const history = new HistoryStore(directory, workspaceId);
      const resolve = createMemoryCausalResolver(history, [], []);
      assert.equal(await resolve(evidence), true);
      assert.equal(await resolve({ kind: 'causal', reportId: '../outside' }), false);
      assert.equal(await createMemoryCausalResolver(new HistoryStore(directory, hashContent('foreign')), [], [])(evidence), false);
      assert.equal(await createMemoryCausalResolver(history, ['private/**'], [])(evidence), false);
      const cached = createMemoryCausalResolver(history, [], [], true);
      for(let i=0;i<33;i++)assert.equal(await cached({kind:'causal',reportId:randomUUID()}),false);
      assert.equal(await cached(evidence),true,'stale references do not hide a valid report');
      const draft = { text: 'Review the experiment', category: 'decision', evidence,
        decision:{rationale:'Bound the search',alternatives:'Manual review',consequences:'Results remain advisory'} };
      const preview = await manageMemory(config, 'add', draft);
      assert.ok('confirmation' in preview);
      const added = await manageMemory(config, 'add', draft, preview.confirmation);
      assert.ok('id' in added);
      const policyFile=path.join(directory,'policy.json'),requestFile=path.join(directory,'request.json');
      await fs.writeFile(policyFile,JSON.stringify({excludePatterns:[],rootPrefixes:[]}));
      await fs.writeFile(requestFile,JSON.stringify(draft));
      const run=promisify(execFile),args=['--store',directory,'--workspace',workspaceId,'--policy',policyFile,'--request',requestFile];
      const normalized=await loadInspectionConfig(directory,workspaceId,policyFile);
      const normalizedPreview=await manageMemory(normalized,'add',draft);
      assert.ok('confirmation' in normalizedPreview);
      const cli=JSON.parse((await run(process.execPath,[path.join(__dirname,'../src/manage.js'),'memory-add-preview',...args])).stdout) as {confirmation:string};
      assert.equal(cli.confirmation,normalizedPreview.confirmation);
      const confirmed=JSON.parse((await run(process.execPath,[path.join(__dirname,'../src/manage.js'),'memory-add',...args,'--confirm',cli.confirmation])).stdout) as {id:string};
      assert.ok(confirmed.id);
      const inspection = new LocalInspection(config);
      const live = await inspection.execute('memory');
      assert.equal((live.data as { items: { id: string; schemaVersion: number }[] }).items[0]?.schemaVersion, 6);
      const hidden = await new LocalInspection({...config,patterns:['private/**']}).execute('memory');
      assert.equal((hidden.data as {items:unknown[]}).items.length,0);
      await assert.rejects(manageMemory({...config,patterns:['private/**']},'add',draft),/unavailable/);
      const file=path.join(directory,'causal-results-v1',report.id+'.json'),bytes=await fs.readFile(file);
      await fs.writeFile(file,'{broken');
      assert.equal(await resolve(evidence),false);
      await fs.writeFile(file,bytes);
      await assert.rejects(reports.remove(report.id),/referenced/);
      // Simulate external loss to verify read-only inspection filters stale evidence.
      await fs.unlink(file);
      assert.equal(await resolve(evidence), false);
      await assert.rejects(manageMemory(config, 'add', draft, preview.confirmation), /unavailable/);
      const stale = await inspection.execute('memory');
      assert.equal((stale.data as { items: unknown[] }).items.length, 0);
    } finally {
      await fs.rm(directory, { recursive: true, force: true });
    }
  });
});
