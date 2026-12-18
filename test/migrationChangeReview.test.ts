import * as assert from 'assert';
import { createHash } from 'crypto';
import { destructiveBatchFingerprints, reviewIntroducedMigrationSql } from '../src/core/migrationChangeReview';
import type { HistoryEvent } from '../src/core/model';

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const row = (text: string, previous?: string): HistoryEvent => ({
  schemaVersion: 1, id: 'event', workspaceId: 'a'.repeat(64), sessionId: 'session', sequence: 3,
  timestamp: 1, kind: previous === undefined ? 'create' : 'modify', path: 'db/migrations/001.sql',
  contentHash: digest(text), ...(previous === undefined ? {} : { previousHash: digest(previous) }),
});

describe('introduced migration SQL review', () => {
  it('compares bounded batches while ignoring comments, whitespace and keyword case', () => {
    const first = destructiveBatchFingerprints('DROP TABLE users;\nUPDATE users SET active=0;');
    const second = destructiveBatchFingerprints('-- note\ndrop  table users;\n /* note */ update users set active = 0;');
    assert.deepEqual(first, second);
    assert.notDeepEqual(first, destructiveBatchFingerprints('DROP TABLE Users; UPDATE users SET active=0;'));
    assert.notDeepEqual(destructiveBatchFingerprints('DROP TABLE 𐐀;'), destructiveBatchFingerprints('DROP TABLE 𐐁;'));
    assert.deepEqual(destructiveBatchFingerprints('DROP TABLE users\nSELECT 1'), destructiveBatchFingerprints('DROP TABLE users\nSELECT 2'));
    assert.equal(destructiveBatchFingerprints('DROP TABLE users\nGO 2\n'), undefined);
    assert.equal(destructiveBatchFingerprints("SELECT ';'; SELECT $$;$$; DROP TABLE x; ")?.size, 1);
    assert.equal(destructiveBatchFingerprints('SELECT (1;'), undefined);
    assert.equal(destructiveBatchFingerprints("SELECT 'unterminated"), undefined);
    assert.equal(destructiveBatchFingerprints('DROP TABLE x\n  GO\nDROP TABLE y\nGO\n')?.size, 2);
  });

  it('reports newly introduced or repeated destructive batches only, without returning SQL', async () => {
    const before = 'DROP TABLE users;';
    const after = 'DROP TABLE users; DROP TABLE accounts;';
    const event = row(after, before);
    const blobs = new Map([[digest(before), before], [digest(after), after]]);
    const read = async (hash: string) => { const text = blobs.get(hash)!; return { text, byteLength: Buffer.byteLength(text) }; };
    const options = { visible: () => true, verifiedPrevious: new Map([[event.id, digest(before)]]), read };
    const result = await reviewIntroducedMigrationSql([event], options);
    assert.deepEqual([...result.eventIds], ['event']);
    assert.equal(result.incomplete, false);
    assert.ok(!JSON.stringify([...result.eventIds]).includes('accounts'));
    const unchanged = row(' /* note */ drop table users;', before);
    const same = await reviewIntroducedMigrationSql([unchanged], { ...options, read: async hash => {
      const text = hash === unchanged.contentHash ? ' /* note */ drop table users;' : before;
      return { text, byteLength: Buffer.byteLength(text) };
    }});
    assert.equal(same.eventIds.size, 0);
    const repeat = row('DROP TABLE users; DROP TABLE users;', before);
    const repeated = await reviewIntroducedMigrationSql([repeat], { ...options, read: async hash => {
      const text = hash === repeat.contentHash ? 'DROP TABLE users; DROP TABLE users;' : before;
      return { text, byteLength: Buffer.byteLength(text) };
    }});
    assert.equal(repeated.eventIds.size, 1);
  });

  it('refuses unverified prior hashes, excluded paths and corrupt reads', async () => {
    const event = row('DROP TABLE users;', 'SELECT 1;');
    let reads = 0;
    const read = async () => { reads++; return { text: 'wrong', byteLength: 5 }; };
    assert.deepEqual(await reviewIntroducedMigrationSql([event], { visible: () => true, verifiedPrevious: new Map(), read }),
      { eventIds: new Set(), incomplete: true });
    assert.equal(reads, 0);
    const selfReference = { ...event, previousHash: event.contentHash };
    assert.equal((await reviewIntroducedMigrationSql([selfReference], { visible: () => true, verifiedPrevious: new Map(), read })).incomplete, true);
    assert.equal(reads, 0);
    const missing = await reviewIntroducedMigrationSql([{ ...event, contentHash: undefined, previousHash: undefined }],
      { visible: () => true, verifiedPrevious: new Map(), read });
    assert.equal(missing.incomplete, true);
    assert.equal(reads, 0);
    await reviewIntroducedMigrationSql([event], { visible: () => false, verifiedPrevious: new Map(), read });
    assert.equal(reads, 0);
    const corrupt = await reviewIntroducedMigrationSql([event], { visible: () => true, verifiedPrevious: new Map([[event.id, event.previousHash!]]), read });
    assert.equal(corrupt.incomplete, true);
    assert.equal(corrupt.eventIds.size, 0);
    await assert.rejects(reviewIntroducedMigrationSql([event], { visible: () => true, verifiedPrevious: new Map(), read, cancelled: () => true }), /cancelled/);
  });
  it('marks a first-observed creation incomplete when prior absence is unknown', async()=>{
    const sql='DROP TABLE users;',event=row(sql);
    const result=await reviewIntroducedMigrationSql([event],{visible:()=>true,verifiedPrevious:new Map(),observedCreates:new Set([event.id]),
      read:async()=>({text:sql,byteLength:Buffer.byteLength(sql)})});
    assert.equal(result.incomplete,true);assert.deepEqual([...result.eventIds],[event.id]);
  });
});
