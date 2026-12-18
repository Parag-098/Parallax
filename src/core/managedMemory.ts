import * as fs from 'fs/promises';
import * as path from 'path';
import { hashContent } from './content';
import { DevelopmentMemoryStore, MemoryEvidence, validateMemoryDraft } from './developmentMemory';
import { createMemoryActivityResolver, createMemoryCausalResolver, createMemoryTaskResolver, memoryEventKey, visibleMemoryEventKeys } from './developmentMemoryEvidence';
import type { InspectionConfig } from './localInspection';
import { HistoryStore } from './store';
import { VerificationStore } from './verification';

/** Preview and explicitly confirm local memory changes. History is never modified. */
export async function manageMemory(config: InspectionConfig, action: 'add'|'remove', input: unknown, confirmation?: string,
  ensurePolicy?: () => Promise<void>) {
  if (confirmation !== undefined && !/^[a-f0-9]{64}$/.test(confirmation)) throw new Error('Invalid memory confirmation');
  const memory = new DevelopmentMemoryStore(config.directory, config.workspaceId);
  const history = new HistoryStore(config.directory, config.workspaceId, true);
  const resolveEvidence = async (evidence: MemoryEvidence): Promise<boolean> => {
    if (evidence.kind === 'task') return createMemoryTaskResolver(history)(evidence);
    if (evidence.kind === 'terminal' || evidence.kind === 'debug') return createMemoryActivityResolver(history)(evidence);
    if (evidence.kind === 'causal') return createMemoryCausalResolver(history,config.patterns,config.rootPrefixes,false,config.singleRoot===true)(evidence);
    if (evidence.kind === 'event') {
      const keys = await visibleMemoryEventKeys(history, [evidence], config.patterns, config.rootPrefixes,undefined,config.singleRoot===true);
      return keys.has(memoryEventKey(evidence));
    }
    const directory = path.join(config.directory, 'verification');
    try {
      const dir = await fs.lstat(directory), file = await fs.lstat(path.join(directory, 'verification-v1.jsonl'));
      if (!dir.isDirectory() || dir.isSymbolicLink() || !file.isFile() || file.isSymbolicLink() ||
        file.nlink !== 1 || file.size > 16 * 1024 * 1024) return false;
      return (await new VerificationStore(directory, config.workspaceId).runs()).some(run => run.runId === evidence.runId);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw error;
    }
  };
  const resolve = async (evidence: MemoryEvidence): Promise<boolean> => {
    await ensurePolicy?.();
    const visible = await resolveEvidence(evidence);
    await ensurePolicy?.();
    return visible;
  };
  const digest = (value: unknown) => hashContent(JSON.stringify([
    'managed-memory-v1', config.directory, config.workspaceId, config.patterns, config.rootPrefixes, action, value,
    ...(config.singleRoot===true?['single-root']:[]),
  ]));
  if (action === 'add') {
    const draft = validateMemoryDraft(config.workspaceId, input);
    if (!await resolve(draft.evidence)) throw new Error('Memory evidence is unavailable or excluded');
    const expected = digest(draft);
    if (confirmation === undefined) return { action, draft, confirmation: expected };
    if (confirmation !== expected) throw new Error('Memory draft changed since preview');
    const note = await memory.add(draft.text, draft.evidence, resolve, draft.category, draft.decision);
    return { action, id: note.id, changed: true };
  }
  if (action !== 'remove' || typeof input !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(input))
    throw new Error('Invalid memory request');
  const note = (await memory.list()).notes.find(item => item.id === input);
  if (!note) throw new Error('Memory note is unavailable');
  const expected = digest(note);
  if (confirmation === undefined) return { action, id: input, confirmation: expected };
  if (confirmation !== expected) throw new Error('Memory note changed since preview');
  await memory.remove(input, async current => {
    await ensurePolicy?.();
    if (digest(current) !== expected) throw new Error('Memory note changed since preview');
  });
  return { action, id: input, changed: true };
}
