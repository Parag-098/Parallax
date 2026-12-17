// Optional local-only inference exercise. Build the extension first. The runtime
// and model must be installed separately in a disposable directory.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const [runtimePrefix, modelFile] = process.argv.slice(2);
if (!runtimePrefix || !modelFile) throw new Error('Usage: node scripts/local-ai-inference-validation.mjs <runtime-prefix> <gguf-file>');
process.env.NODE_LLAMA_CPP_SKIP_DOWNLOAD = 'true';
const require = createRequire(import.meta.url);
const runtime = require.resolve('node-llama-cpp', { paths: [path.resolve(runtimePrefix)] });
const { getLlama, LlamaChatSession, LlamaGrammar } = await import(pathToFileURL(runtime).href);
const { OllamaEvidenceProvider } = require('../out/core/localAi.js');
const llama = await getLlama({ gpu: false });
const model = await llama.loadModel({ modelPath: path.resolve(modelFile) });
const grammar = await LlamaGrammar.getFor(llama, 'json');
const server = createServer(async (req, res) => {
  try {
    const chunks = []; let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 128 * 1024) throw new Error('Request exceeds limit');
      chunks.push(chunk);
    }
    const body = JSON.parse(Buffer.concat(chunks));
    res.setHeader('content-type', 'application/json');
    if (req.method !== 'POST') { res.statusCode = 405; res.end('{}'); return; }
    // This compatibility adapter reports the loaded GGUF. It is not Ollama.
    if (req.url === '/api/show') { res.end(JSON.stringify({ details: { format: 'gguf' } })); return; }
    if (req.url !== '/api/generate') { res.statusCode = 404; res.end('{}'); return; }
    const context = await model.createContext({ contextSize: 2048 });
    try {
      const session = new LlamaChatSession({ contextSequence: context.getSequence() });
      try {
        const response = await session.prompt(body.prompt, { temperature: 0, maxTokens: body.options.num_predict, grammar });
        res.end(JSON.stringify({ response, done: true }));
      } finally { session.dispose(); }
    } finally { await context.dispose(); }
  } catch { res.statusCode = 500; res.end('{}'); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
try {
  const provider = new OllamaEvidenceProvider({ model: 'local-validation', port: server.address().port });
  for (const [name, operation] of [
    ['search', () => provider.searchTerms('Where is the parser?')],
    ['explain', () => provider.explain([{ id: 'E1', observation: 'Two files were edited.' }])],
    ['explain-multiple', async () => {
      const rows = await provider.explain([
        { id: 'E1', observation: 'The verification command failed with exit code 1.' },
        { id: 'E2', observation: 'The build completed successfully.' },
      ]);
      const ids = new Set(rows.flatMap(row => row.evidenceIds));
      if (!ids.has('E1') || !ids.has('E2') ||
          !rows.some(row => row.evidenceIds.includes('E1') && /fail|exit code 1/i.test(row.text)) ||
          !rows.some(row => row.evidenceIds.includes('E2') && /build|success/i.test(row.text)))
        throw new Error('Synthetic observations were omitted or misrepresented');
      return rows;
    }],
  ]) {
    try { console.log(name, 'accepted', JSON.stringify(await operation())); }
    catch (error) { console.log(name, 'rejected', error.message); process.exitCode = 1; }
  }
} finally {
  await new Promise(resolve => server.close(resolve));
  await model.dispose(); await llama.dispose();
}
