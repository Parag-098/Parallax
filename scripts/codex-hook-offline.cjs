#!/usr/bin/env node
'use strict';

// Explicitly opt-in. Uses only a caller-selected local Codex binary and synthetic data.
// Build the extension first so the exact shipped hook generator and helper are tested.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const readline = require('node:readline');
const { createHash } = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');

const binary = process.argv[2];
const scenario = process.argv[4] || 'stop';
if (!['stop', 'interrupt', 'permission', 'tool'].includes(scenario)) throw new Error('Unknown offline scenario');
let onMockRequest, permissionRequested = false, permissionDeclined = false, commandStatus, mockFailure;
let toolResultSummary;
if (process.argv[3] !== '--run' || !binary || !path.isAbsolute(binary) || !fs.statSync(binary).isFile()) {
  throw new Error('Usage: node scripts/codex-hook-offline.cjs <absolute-codex-binary> --run');
}
const extension = path.resolve(__dirname, '..');
const helper = path.join(extension, 'out', 'agentHook.js');
if (!fs.existsSync(helper)) throw new Error('Build the extension first with npm run build:extension.');
const { codexHookSetupSnippet } = require('../out/core/codexHookSetup.js');
const digest = text => createHash('sha256').update(text, 'utf8').digest('hex');
const tempParent = fs.realpathSync(os.tmpdir());
const root = fs.mkdtempSync(path.join(tempParent, 'parallax-codex-offline-'));
const home = path.join(root, 'home', '.codex');
const workspace = path.join(root, 'workspace');
const sidecar = path.join(root, 'sidecar');
const userHome = path.dirname(home);
fs.mkdirSync(home, { recursive: true });
fs.mkdirSync(workspace);
fs.mkdirSync(sidecar);

// Do not inherit credentials, user configuration, proxy settings, or auth state.
const env = {
  PATH: process.env.PATH || '',
  ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
  ...(process.env.WINDIR ? { WINDIR: process.env.WINDIR } : {}),
  ...(process.platform === 'win32' && process.env.SystemRoot
    ? { COMSPEC: path.join(process.env.SystemRoot, 'System32', 'cmd.exe') } : {}),
  HOME: userHome, USERPROFILE: userHome, APPDATA: userHome, LOCALAPPDATA: userHome,
  CODEX_HOME: home, TMP: root, TEMP: root, TMPDIR: root,
};
const workspaceId = digest('parallax-offline-fixture');
const config = path.join(sidecar, 'codex-hook-config-v1.json');
const control = path.join(sidecar, 'agent-hook-control-v1.json');
const observations = path.join(sidecar, 'agent-observations-v1.jsonl');
const refresh = () => fs.writeFileSync(control, JSON.stringify({
  schemaVersion: 1, workspaceId, enabled: true, updatedAt: Date.now(),
}));

function responseEvents() {
  const item = { id: 'msg_offline', type: 'message', role: 'assistant', status: 'completed',
    content: [{ type: 'output_text', text: 'OFFLINE_OK', annotations: [] }] };
  const response = { id: 'resp_offline', object: 'response', created_at: 1700000000,
    status: 'completed', model: 'parallax-offline', output: [item],
    usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } };
  const part = item.content[0];
  return [
    { type: 'response.created', response: { ...response, status: 'in_progress', output: [] } },
    { type: 'response.output_item.added', output_index: 0, item: { ...item, status: 'in_progress', content: [] } },
    { type: 'response.content_part.added', item_id: item.id, output_index: 0, content_index: 0, part: { ...part, text: '' } },
    { type: 'response.output_text.delta', item_id: item.id, output_index: 0, content_index: 0, delta: 'OFFLINE_OK' },
    { type: 'response.output_text.done', item_id: item.id, output_index: 0, content_index: 0, text: 'OFFLINE_OK' },
    { type: 'response.content_part.done', item_id: item.id, output_index: 0, content_index: 0, part },
    { type: 'response.output_item.done', output_index: 0, item },
    { type: 'response.completed', response },
  ].map((event, sequence_number) => ({ ...event, sequence_number }));
}

// JSON-RPC over the local child process pipes. The child is stopped on completion.
function appServer(onMessage) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, ['app-server', '--stdio'], {
      cwd: workspace, env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    });
    const lines = readline.createInterface({ input: child.stdout });
    let finished = false;
    const timer = setTimeout(() => finish(new Error('Codex app-server timed out')), 40000);
    function finish(error, value) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      lines.close();
      child.once('close', () => error ? reject(error) : resolve(value));
      child.kill();
    }
    const send = value => child.stdin.write(JSON.stringify(value) + '\n');
    child.once('error', error => finish(error));
    child.once('exit', () => { if (!finished) finish(new Error('Codex app-server stopped early')); });
    lines.on('line', line => {
      let message;
      try { message = JSON.parse(line); } catch { return; }
      try {
        if (message.error) throw new Error('Codex app-server request failed');
        onMessage(message, send, finish);
      } catch (error) { finish(error); }
    });
    send({ id: 1, method: 'initialize', params: {
      clientInfo: { name: 'parallax-offline-test', version: '1.0' },
      capabilities: { experimentalApi: true },
    } });
  });
}
function listHooks() {
  return appServer((message, send, finish) => {
    if (message.id === 1) {
      send({ method: 'initialized' });
      send({ id: 2, method: 'hooks/list', params: { cwds: [workspace] } });
    } else if (message.id === 2) finish(undefined, message.result?.data?.[0]?.hooks || []);
  });
}
function functionCallEvents(name) {
  const args = JSON.stringify(scenario === 'tool' ? { [name === 'exec_command' ? 'cmd' : 'command']: 'echo PARALLAX_TOOL_TEST' } : { [name === 'exec_command' ? 'cmd' : 'command']: 'echo PARALLAX_PERMISSION_TEST', sandbox_permissions: 'require_escalated',
    justification: 'Synthetic permission verification; please decline.' });
  const item = { id: 'fc_offline', type: 'function_call', call_id: 'call_offline', name, arguments: args, status: 'completed' };
  const response = { id: 'resp_tool', object: 'response', created_at: 1700000000,
    status: 'completed', model: 'parallax-offline', output: [item], usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } };
  return [
    { type: 'response.created', response: { ...response, status: 'in_progress', output: [] } },
    { type: 'response.output_item.added', output_index: 0, item: { ...item, arguments: '', status: 'in_progress' } },
    { type: 'response.function_call_arguments.delta', item_id: item.id, output_index: 0, delta: args },
    { type: 'response.function_call_arguments.done', item_id: item.id, output_index: 0, arguments: args },
    { type: 'response.output_item.done', output_index: 0, item },
    { type: 'response.completed', response },
  ].map((event, sequence_number) => ({ ...event, sequence_number }));
}
function turn() {
  const hooks = [];
  let finalTextSeen = false, threadId, turnId, requestReceived = false, interruptSent = false;
  const maybeInterrupt = send => {
    if (scenario !== 'interrupt' || !threadId || !turnId || !requestReceived || interruptSent) return;
    interruptSent = true;
    send({ id: 4, method: 'turn/interrupt', params: { threadId, turnId } });
  };
  return appServer((message, send, finish) => {
    if (scenario === 'tool' && message.method === 'item/commandExecution/requestApproval') {
      // This fixture never approves a command requested by the app-server.
      send({ id: message.id, result: { decision: 'decline' } });
      permissionRequested = true; permissionDeclined = true;
    } else if (scenario === 'permission' && message.method === 'item/commandExecution/requestApproval') {
      permissionRequested = true;
      send({ id: message.id, result: { decision: 'decline' } });
      permissionDeclined = true;
    } else if (message.id === 1) {
      send({ method: 'initialized' });
      send({ id: 2, method: 'thread/start', params: { cwd: workspace, sandbox: 'read-only', approvalPolicy: scenario === 'tool' ? 'never' : 'on-request' } });
    } else if (message.id === 2) {
      threadId = message.result?.thread?.id;
      if (!threadId) throw new Error('Codex thread ID unavailable');
      send({ id: 3, method: 'turn/start', params: { threadId,
        input: [{ type: 'text', text: 'Reply exactly OFFLINE_OK. Do not use tools.', text_elements: [] }] } });
    } else if (message.id === 3) {
      turnId = message.result?.turn?.id;
      if (!turnId) throw new Error('Codex turn ID unavailable');
      onMockRequest = () => { requestReceived = true; maybeInterrupt(send); };
      maybeInterrupt(send);
    } else if (message.method === 'item/completed' && message.params?.item?.type === 'commandExecution') {
      commandStatus = message.params.item.status;
    } else if (message.method === 'hook/completed') {
      const run = message.params?.run;
      hooks.push({ event: run?.eventName, status: run?.status,
        errors: (run?.entries || []).filter(entry => entry.kind === 'error').map(entry =>
          String(entry.text || '').split(root).join('<temp>').slice(0, 160)) });
    } else if (typeof message.method === 'string') {
      if ((message.method === 'item/agentMessage/delta' && message.params?.delta?.includes('OFFLINE_OK')) ||
          (message.method === 'item/completed' && message.params?.item?.type === 'agentMessage' &&
            message.params.item.text?.includes('OFFLINE_OK'))) finalTextSeen = true;
      if (message.method === 'turn/completed') finish(undefined, { hooks, finalTextSeen, status: message.params?.turn?.status, interruptSent });
    }
  });
}
function readRecords() {
  return fs.existsSync(observations)
    ? fs.readFileSync(observations, 'utf8').split('\n').filter(Boolean).map(JSON.parse) : [];
}
function proxySelfTest(port, connect) {
  return new Promise((resolve, reject) => {
    // The target is a reserved name and is sent only to our loopback server.
    const req = http.request({ host: '127.0.0.1', port, method: connect ? 'CONNECT' : 'GET',
      path: connect ? 'example.invalid:443' : 'http://example.invalid/' });
    req.on('connect', (res, socket) => { socket.destroy(); resolve(res.statusCode); });
    req.on('response', res => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    req.on('error', reject);
    req.end();
  });
}

async function main() {
  fs.writeFileSync(config, JSON.stringify({ schemaVersion: 1, adapter: 'codex', workspaceId,
    rootPathHash: digest(fs.realpathSync(workspace)) }));
  refresh();
  // Prove the actual helper works independently before testing Codex delivery.
  const preflight = spawnSync(process.execPath, [helper, '--config', config], { cwd: workspace, env,
    encoding: 'utf8', timeout: 5000, input: JSON.stringify({ hook_event_name: 'UserPromptSubmit',
      session_id: 'synthetic-session', turn_id: 'synthetic-turn', cwd: fs.realpathSync(workspace) }) });
  if (preflight.status !== 0 || preflight.stdout.trim() !== '{}' || readRecords().length !== 1) {
    throw new Error('Local helper preflight failed');
  }
  fs.unlinkSync(observations);
  const snippet = JSON.parse(codexHookSetupSnippet(extension, config, scenario === 'tool'));
  fs.writeFileSync(path.join(home, 'hooks.json'), JSON.stringify(snippet));
  const toolFile = path.join(sidecar, 'codex-tool-observations-v1.jsonl');
  if (scenario === 'tool') fs.writeFileSync(path.join(sidecar, 'codex-tool-control-v1.json'),
    JSON.stringify({schemaVersion:1,workspaceId,enabled:true,updatedAt:Date.now()}));
  let requests = 0, denied = 0;
  const server = http.createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/v1/responses' || requests >= 3) {
      denied++;
      res.writeHead(403); res.end(); return;
    }
    requests++;
    let size = 0;
    const chunks = [];
    req.on('data', chunk => { size += chunk.length; if (size > 2 * 1024 * 1024) req.destroy(); else if (scenario === 'permission' || scenario === 'tool') chunks.push(chunk); });
    req.on('end', () => {
      if (scenario === 'interrupt') {
        // Keep the mock stream open until Codex receives the explicit interrupt.
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
        res.write('data: ' + JSON.stringify(responseEvents()[0]) + '\n\n');
        if (onMockRequest) onMockRequest();
        else { const pending = setInterval(() => { if (onMockRequest) { clearInterval(pending); onMockRequest(); } }, 10); pending.unref(); res.once('close', () => clearInterval(pending)); }
        return;
      }
      let events = responseEvents();
      if (scenario === 'tool' && requests === 2) {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          const outputs = (body.input || []).filter(item => item.type === 'function_call_output');
          const text = JSON.stringify(outputs);
          toolResultSummary = { outputs: outputs.length, containsEcho: text.includes('PARALLAX_TOOL_TEST'),
            policyBlocked: /blocked by policy/i.test(text), containsError: /error|failed|denied|not found|unrecognized/i.test(text) };
        } catch { toolResultSummary = { invalid: true }; }
      }
      if ((scenario === 'permission' || scenario === 'tool') && requests === 1) {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (!(body.tools || []).some(tool => tool.name === 'exec_command')) throw new Error('No supported synthetic command tool available');
          events = functionCallEvents('exec_command');
        } catch (error) {
          mockFailure = error;
          res.writeHead(400); res.end(); return;
        }
      }
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      for (const event of events) res.write('data: ' + JSON.stringify(event) + '\n\n');
      res.end();
    });
  });
  server.on('connect', (_req, socket) => { denied++; socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  let heartbeat;
  try {
    const port = server.address().port;
    const proxy = 'http://127.0.0.1:' + port;
    Object.assign(env, { HTTP_PROXY: proxy, HTTPS_PROXY: proxy, ALL_PROXY: proxy, NO_PROXY: '127.0.0.1,localhost',
      http_proxy: proxy, https_proxy: proxy, all_proxy: proxy, no_proxy: '127.0.0.1,localhost' });
    if (await proxySelfTest(port, false) !== 403 || await proxySelfTest(port, true) !== 403) {
      throw new Error('Loopback deny-proxy self-test failed');
    }
    denied = 0;
    const configToml = [
      'model = "parallax-offline"', 'model_provider = "local_mock"',
      'check_for_update_on_startup = false', 'web_search = "disabled"',
      '[model_providers.local_mock]', 'name = "Local synthetic mock"',
      'base_url = "http://127.0.0.1:' + port + '/v1"', 'wire_api = "responses"', 'requires_openai_auth = false',
      '[shell_environment_policy]', 'inherit = "all"', '[analytics]', 'enabled = false',
      '[features]', 'hooks = true', 'apps = false', 'plugins = false', 'remote_plugin = false',
      'system_proxy_fallback = false', 'respect_system_proxy = false', 'unbounded_connection_retries = false', '',
    ].join('\n');
    const configTomlPath = path.join(home, 'config.toml');
    fs.writeFileSync(configTomlPath, configToml);
    heartbeat = setInterval(refresh, 3000);
    const inventory = await listHooks();
    const expected = Object.values(snippet.hooks).map(entry => entry[0].hooks[0]);
    const expectedCount = scenario === 'tool' ? 4 : 3;
    if (inventory.length !== expectedCount || new Set(inventory.map(hook => hook.eventName)).size !== expectedCount ||
      inventory.some(hook => !['userPromptSubmit', 'stop', 'interrupt', ...(scenario === 'tool' ? ['postToolUse'] : [])].includes(hook.eventName) ||
        hook.handlerType !== 'command' || !hook.enabled ||
        path.resolve(hook.sourcePath) !== path.resolve(path.join(home, 'hooks.json')) ||
        !expected.some(entry => [entry.command, entry.commandWindows].includes(hook.command)) ||
        typeof hook.key !== 'string' || !/^sha256:[a-f0-9]{64}$/i.test(hook.currentHash))) {
      throw new Error('Refusing to trust unexpected hook inventory');
    }
    // Trust only the exact generated hooks in this disposable home.
    fs.appendFileSync(configTomlPath, inventory.map(hook =>
      '[hooks.state.' + JSON.stringify(hook.key) + ']\ntrusted_hash = ' + JSON.stringify(hook.currentHash) + '\n').join(''));
    const trusted = await listHooks();
    if (trusted.length !== expectedCount || trusted.some(hook => hook.trustStatus !== 'trusted')) {
      throw new Error('Synthetic hook trust could not be verified');
    }
    const result = await turn();
    if (mockFailure) throw mockFailure;
    const records = readRecords();
    const kinds = records.map(record => record.kind);
    const attributionVerified = records.length === 2 && records.every(record =>
      record.workspaceId === workspaceId && record.adapter === 'codex' && record.adapterVersion === 1 &&
      /^[a-f0-9]{64}$/.test(record.providerSessionKey) && /^[a-f0-9]{64}$/.test(record.turnKey)) &&
      records[0].providerSessionKey === records[1].providerSessionKey && records[0].turnKey === records[1].turnKey;
    const allowed = new Set(['schemaVersion','adapter','adapterVersion','kind','observationId','workspaceId',
      'providerSessionKey','turnKey','observedAt','endKind']);
    const privacyVerified = records.length > 0 && records.every(record => Object.keys(record).every(key => allowed.has(key))) &&
      ![workspace, 'OFFLINE_OK', 'PARALLAX_PERMISSION_TEST', 'transcript_path', 'last_assistant_message'].some(value => JSON.stringify(records).includes(value));
    const toolRecords = fs.existsSync(toolFile) ? fs.readFileSync(toolFile, 'utf8').split('\n').filter(Boolean).map(JSON.parse) : [];
    const toolVerified = scenario !== 'tool' || toolRecords.length === 1 && toolRecords[0].category === 'shell' &&
      !JSON.stringify(toolRecords).includes('PARALLAX_TOOL_TEST') &&
      result.hooks.some(hook => hook.event === 'postToolUse' && hook.status === 'completed');
    const passed = toolVerified && requests > 0 && (scenario === 'interrupt' ? result.interruptSent && result.status === 'interrupted' : result.finalTextSeen && (scenario !== 'permission' || permissionRequested && permissionDeclined && commandStatus === 'declined')) && denied === 0 &&
      result.hooks.some(hook => hook.event === 'userPromptSubmit' && hook.status === 'completed') &&
      result.hooks.some(hook => hook.event === (scenario === 'interrupt' ? 'interrupt' : 'stop') && hook.status === 'completed') &&
      kinds.includes('turn-started') && records[1]?.endKind === (scenario === 'interrupt' ? 'interrupted' : 'stopped') && attributionVerified && privacyVerified;
    console.log(JSON.stringify({ passed, scenario, status: result.status, interruptSent: result.interruptSent, permissionRequested, permissionDeclined, commandStatus, mockRequests: requests, deniedProxyRequests: denied,
      finalTextSeen: result.finalTextSeen, discoveredHooks: trusted.length, toolVerified, toolResultSummary,
      hookRuns: result.hooks, storedKinds: kinds, attributionVerified, privacyVerified }, null, 2));
    if (!passed) process.exitCode = 1;
  } finally {
    clearInterval(heartbeat);
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(resolve));
  }
}
(async () => {
  try { await main(); }
  finally {
    if (path.dirname(root) !== tempParent || !path.basename(root).startsWith('parallax-codex-offline-')) {
      throw new Error('Refusing to remove an unexpected temporary directory');
    }
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
  }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
