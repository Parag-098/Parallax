// Compare search strategies on a synthetic linear history in a disposable Git repository.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');
const { minimizeCausalChanges } = require(path.resolve(process.env.PARALLAX_BENCHMARK_BUILD || 'out', 'core/causalMinimizer.js'));

async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-causal-benchmark-'));
  const identity = await fs.lstat(root, { bigint: true });
  const repo = path.join(root, 'repo'), hooks = path.join(root, 'empty-hooks');
  const units = Array.from({ length: 16 }, (_, i) => 'change-' + (i + 1)), culprit = units[10];
  try {
    await fs.mkdir(repo); await fs.mkdir(hooks);
    const config = path.join(root, 'empty-config'); await fs.writeFile(config, '');
    const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: root, USERPROFILE: root,
      GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: config, GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: 'Synthetic benchmark', GIT_AUTHOR_EMAIL: 'benchmark@example.invalid',
      GIT_COMMITTER_NAME: 'Synthetic benchmark', GIT_COMMITTER_EMAIL: 'benchmark@example.invalid' };
    function git(args) {
      const result = spawnSync('git', ['-c', 'core.hooksPath=' + hooks, '-c', 'commit.gpgsign=false', ...args],
        { cwd: repo, env, encoding: 'utf8', timeout: 30000, maxBuffer: 1024 * 1024, windowsHide: true });
      if (result.error || result.status !== 0) throw new Error('Git benchmark failed: ' + (result.error?.message || result.stderr));
      return result.stdout.trim();
    }
    git(['init', '--initial-branch=main']);
    const state = path.join(repo, 'state.json'), commits = [];
    for (let i = 0; i <= units.length; i++) {
      await fs.writeFile(state, JSON.stringify(units.slice(0, i)));
      git(['add', '--', 'state.json']); git(['commit', '-m', 'Synthetic revision ' + i]);
      commits.push(git(['rev-parse', 'HEAD']));
    }
    const oracle = selected => selected.includes(culprit) ? 'target-failure' : 'pass';
    let start = performance.now(), calls = 0, manual;
    for (let i = 1; i <= units.length; i++) { calls++; if (oracle(units.slice(0, i)) === 'target-failure') { manual = units[i - 1]; break; } }
    const manualResult = { calls, milliseconds: performance.now() - start, culprit: manual };
    start = performance.now();
    const minimized = await minimizeCausalChanges(units, async selected => oracle(selected), { maxCalls: 200, maxDurationMs: 30000 });
    const causal = { calls: minimized.observations.length, milliseconds: performance.now() - start, units: minimized.units };
    assert.equal(minimized.status, 'one-minimal'); assert.deepEqual(minimized.units, [culprit]); assert.equal(manual, culprit);
    const runner = path.join(root, 'oracle.cjs'), log = path.join(root, 'calls.txt');
    await fs.writeFile(runner, `const fs=require('node:fs');fs.appendFileSync(process.argv[2],'x');const units=JSON.parse(fs.readFileSync('state.json','utf8'));process.exit(units.includes(${JSON.stringify(culprit)})?1:0);`);
    git(['bisect', 'start', commits.at(-1), commits[0]]);
    start = performance.now();
    try {
      git(['bisect', 'run', process.execPath, runner, log]);
      const found = git(['rev-parse', 'refs/bisect/bad']);
      assert.equal(found, commits[11]);
      const bisect = { calls: (await fs.readFile(log, 'utf8')).length, milliseconds: performance.now() - start, revision: 11 };
      console.log(JSON.stringify({ workload: '16 linear synthetic changes, one culprit', manual: manualResult, causal, bisect }, null, 2));
    } finally { git(['bisect', 'reset']); }
  } finally {
    const current = await fs.lstat(root, { bigint: true });
    if (current.dev !== identity.dev || current.ino !== identity.ino || !current.isDirectory() || current.isSymbolicLink())
      throw new Error('Benchmark temporary directory identity changed; inspect it manually');
    await fs.rm(root, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
