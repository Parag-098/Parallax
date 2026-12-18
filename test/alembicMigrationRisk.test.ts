import * as assert from 'assert';
import { createHash } from 'crypto';
import { alembicDestructiveCalls, isAlembicMigrationCandidate } from '../src/core/alembicMigrationRisk';
import { reviewIntroducedMigrations } from '../src/core/migrationChangeReview';
import { analyzeSessionRiskSignals } from '../src/core/riskAnalysis';
import type { HistoryEvent } from '../src/core/model';

const digest=(text:string)=>createHash('sha256').update(text).digest('hex');
const revision=(body:string,down='    pass')=>
 'from alembic import op\nrevision = "abc"\ndef upgrade():\n'+body+'\ndef downgrade():\n'+down+'\n';
const row=(text:string,previous?:string):HistoryEvent=>({
 schemaVersion:1,id:'event',workspaceId:'a'.repeat(64),sessionId:'session',sequence:3,timestamp:1,
 kind:previous===undefined?'create':'modify',path:'db/alembic/versions/001.py',contentHash:digest(text),
 ...(previous===undefined?{}:{previousHash:digest(previous)}),
});

describe('bounded Alembic migration review',()=>{
 it('recognizes direct upgrade drops, ignoring comments and downgrade code',()=>{
  const a=alembicDestructiveCalls(revision("    # op.drop_table('fake')\n    op.drop_table('users')\n    op.drop_column('accounts', 'old')",
   "    op.drop_index('idx')"));
  const b=alembicDestructiveCalls(revision('    op.drop_table("users")\n    op.drop_column("accounts", "old")'));
  assert.equal(a.complete,true);assert.equal(a.calls.size,2);assert.deepEqual(a,b);
  assert.equal(alembicDestructiveCalls(revision("    pass","    op.drop_table('users')")).calls.size,0);
  assert.equal(alembicDestructiveCalls(revision("    op.drop_constraint('fk', 'users')\n    op.drop_index('idx')")).calls.size,2);
 });
 it('marks dynamic, shadowed, conditional, unsupported and malformed code incomplete',()=>{
  for(const source of [
   revision('    op.drop_table(name)'),revision('    op.execute(sql)'),
   revision("    if flag:\n        op.drop_table('users')"),
   revision("    op = other\n    op.drop_table('users')"),
   revision("    return\n    op.drop_table('users')"),
   revision('    op.drop_table(f"{name}")'),revision("    op.drop_table('users', schema='x')"),
   "from alembic import op as other\ndef upgrade():\n    other.drop_table('x')",
   "from alembic import op\ndef upgrade():\n    op.drop_table('x')\nupgrade = other",
   "from alembic import op\nasync def upgrade():\n    op.drop_table('x')",
   "from alembic import op\ndef upgrade(:\n    pass",
   revision('    op.create_table(*columns)'),
  ])assert.equal(alembicDestructiveCalls(source).complete,false,source);
  assert.equal(alembicDestructiveCalls('x'.repeat(2*1024*1024+1)).complete,false);
 });
 it('compares verified versions without exposing source or reading excluded files',async()=>{
  const before=revision("    op.drop_table('users')"),after=revision("    op.drop_table('users')\n    op.drop_column('accounts', 'private_name')");
  const event=row(after,before),blobs=new Map([[digest(before),before],[digest(after),after]]);
  let reads=0;
  const options={visible:()=>true,verifiedPrevious:new Map([[event.id,digest(before)]]),read:async(hash:string)=>{
   reads++;const text=blobs.get(hash)!;return{text,byteLength:Buffer.byteLength(text)};
  }};
  assert.equal(isAlembicMigrationCandidate(event),true);
  assert.equal(isAlembicMigrationCandidate({...event,path:'src/001.py'}),false);
  assert.equal(isAlembicMigrationCandidate({...event,kind:'delete'}),false);
  const result=await reviewIntroducedMigrations([event],options);
  assert.equal(result.incomplete,false);assert.deepEqual([...result.eventIds],['event']);
  assert.ok(!JSON.stringify([...result.eventIds]).includes('private_name'));
  const signals=analyzeSessionRiskSignals([event],event.workspaceId,event.sessionId,undefined,new Set(),()=>true,result.eventIds);
  assert.ok(signals.some(signal=>signal.ruleId==='migration-destructive-sql'));
  reads=0;assert.equal((await reviewIntroducedMigrations([event],{...options,visible:()=>false})).eventIds.size,0);
  assert.equal(reads,0);
  const unchanged=revision('    op.drop_table("users")');
  blobs.set(digest(unchanged),unchanged);
  assert.equal((await reviewIntroducedMigrations([row(unchanged,before)],options)).eventIds.size,0);
 });
 it('does not infer new drops from an incomplete predecessor',async()=>{
  const before=revision('    op.execute(sql)'),after=revision("    op.drop_table('users')");
  const event=row(after,before),blobs=new Map([[digest(before),before],[digest(after),after]]);
  const result=await reviewIntroducedMigrations([event],{visible:()=>true,verifiedPrevious:new Map([[event.id,digest(before)]]),
   read:async hash=>{const text=blobs.get(hash)!;return{text,byteLength:Buffer.byteLength(text)};}});
  assert.equal(result.incomplete,true);assert.equal(result.eventIds.size,0);
 });
});
