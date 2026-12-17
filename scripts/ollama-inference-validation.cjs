// Exercise the production provider against a separately started local Ollama server.
const assert = require('node:assert/strict');
const { OllamaEvidenceProvider } = require('../out/core/localAi.js');

const [model, portText, mode] = process.argv.slice(2);
if (!model || !portText) throw new Error('Usage: node scripts/ollama-inference-validation.cjs <model> <port> [offline]');
const provider = new OllamaEvidenceProvider({ model, port: Number(portText) });

(async () => {
  if (mode === 'offline') {
    await assert.rejects(() => provider.searchTerms('Where is the parser?'), /unavailable/);
    console.log('Unavailable service rejected safely.');
    return;
  }
  await assert.rejects(() => provider.searchTerms('invalid\nquestion'), /credentials or control/);
  await assert.rejects(() => provider.searchTerms('Where is the parser?', () => true), /cancelled/);
  const terms = await provider.searchTerms('Where is the parser?');
  assert.ok(terms.length && terms.length <= 6);
  console.log('Search terms accepted:', JSON.stringify(terms));
  for (const [label, observation] of [
    ['failed verification', 'The verification command failed with exit code 1.'],
    ['successful build', 'The build completed successfully.'],
  ]) {
    const rows = await provider.explain([{ id: 'E1', observation }]);
    assert.ok(rows.length && rows.every(row => row.evidenceIds.includes('E1')));
    console.log(label, 'accepted:', JSON.stringify(rows));
  }
  await assert.rejects(() => provider.explain([{ id: 'bad', observation: 'Synthetic observation.' }]), /Invalid selected evidence/);
  console.log('Invalid input and cancellation checks passed.');
})().catch(error => { console.error(error.message); process.exitCode = 1; });
