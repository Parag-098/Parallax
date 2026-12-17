import * as assert from 'assert';
import { HistoryEvent } from '../src/core/model';
import { containsDestructiveMigrationSql, isMigrationSqlCandidate } from '../src/core/migrationRisk';
import { analyzeSessionRiskSignals, normalizeRiskAnalysisPolicy } from '../src/core/riskAnalysis';
import { scanRiskEventContent } from '../src/core/riskContent';

const workspaceId='a'.repeat(64),sessionId='session';
function event(path:string,kind:HistoryEvent['kind']='modify'):HistoryEvent{
 return {schemaVersion:1,id:'event-1',workspaceId,sessionId,sequence:3,timestamp:10,kind,path,contentHash:'b'.repeat(64)};
}
describe('migration SQL risk review',()=>{
 it('recognizes destructive statement forms outside comments and quoted text',()=>{
  for(const sql of ['DROP TABLE IF EXISTS users;', 'ALTER TABLE "users" DROP COLUMN name;',
   'TRUNCATE users;', 'DELETE FROM users WHERE id = 1;', 'DELETE TOP (10) FROM dbo.Users;',
   'DELETE u FROM dbo.Users u JOIN dbo.Inactive i ON i.id=u.id;', 'DELETE LOW_PRIORITY FROM users;', 'DROP SCHEMA old;', 'SELECT 1\nGO\nDROP TABLE users\nGO\n'])
   assert.equal(containsDestructiveMigrationSql(sql),true,sql);
  for(const sql of ["-- DROP TABLE users;\nCREATE TABLE users(id int);",
   "/* outer /* DROP TABLE x */ comment */ SELECT 'DELETE FROM x;';",
   "SELECT $$DROP TABLE x;$$;", 'ALTER TABLE users ADD COLUMN name text;',
   'SELECT "DROP TABLE";', '# explanation; DROP TABLE users\nSELECT 1;'])
   assert.equal(containsDestructiveMigrationSql(sql),false,sql);
  assert.equal(containsDestructiveMigrationSql('SELECT 1\nGO --'+' '.repeat(300)+'DROP TABLE users\n'),false);
  assert.equal(containsDestructiveMigrationSql("SELECT 'unterminated"),undefined);
  assert.equal(containsDestructiveMigrationSql('/* unterminated'),undefined);
  assert.equal(containsDestructiveMigrationSql('x'.repeat(2*1024*1024+1)),undefined);
 });
 it('flags updates without an outer predicate while respecting nested and quoted SQL',()=>{
  for(const sql of [
   'UPDATE users SET active = 0;',
   'UPDATE users SET value = (SELECT value FROM defaults WHERE id = 1);',
   "UPDATE users SET note = 'WHERE';",
   'UPDATE [users] SET [active] = 0\nGO\n'
  ])assert.equal(containsDestructiveMigrationSql(sql),true,sql);
  for(const sql of [
   'UPDATE users SET active = 0 WHERE id = 1;',
   'UPDATE users SET value = (SELECT value FROM defaults WHERE id = 1) WHERE id = 2;',
   "SELECT 'UPDATE users SET active = 0;';",
   '-- UPDATE users SET active = 0;\nSELECT 1;',

  ])assert.equal(containsDestructiveMigrationSql(sql),false,sql);
  assert.equal(containsDestructiveMigrationSql('UPDATE users SET value = ('),undefined);
  assert.equal(containsDestructiveMigrationSql('UPDATE users SET '+ 'x '.repeat(4100)+'WHERE id = 1'),undefined);
 });
 it('recognizes CTE writes and transaction batches without scanning CTE bodies as writes',()=>{
  for(const sql of [
   'WITH ids AS (SELECT id FROM users) DELETE FROM users WHERE id IN (SELECT id FROM ids);',
   'WITH RECURSIVE ids(id) AS (SELECT id FROM users), x AS (SELECT id FROM ids) UPDATE users SET active=0;',
   'BEGIN TRANSACTION\nDROP TABLE users;',
   'BEGIN TRANSACTION\nSET XACT_ABORT ON\nDELETE FROM users\nCOMMIT TRANSACTION',
   'BEGIN TRANSACTION\nUPDATE users SET active=0 WHERE id=1\nDELETE FROM users\nCOMMIT TRANSACTION',
   'COMMIT TRANSACTION\nDROP TABLE users',
   'WITH a AS (SELECT 1) SELECT * FROM a\nDELETE FROM users',
   'WITH deleted AS (DELETE FROM users RETURNING *) SELECT * FROM deleted;',
   'WITH changed AS (UPDATE users SET active=0 RETURNING *) SELECT * FROM changed;'
  ])assert.equal(containsDestructiveMigrationSql(sql),true,sql);
  for(const sql of [
   'WITH ids AS (SELECT id FROM users) UPDATE users SET active=0 WHERE id IN (SELECT id FROM ids);',
   "WITH ids AS (SELECT 'DELETE FROM users' AS value) SELECT value FROM ids;",
   'BEGIN TRANSACTION\nSELECT 1;',
   "WITH rows AS (SELECT 'DELETE FROM users' AS text) SELECT * FROM rows;"
  ])assert.equal(containsDestructiveMigrationSql(sql),false,sql);
  assert.equal(containsDestructiveMigrationSql('WITH ids AS ('),undefined);
 });
 it('keeps later query predicates from limiting an earlier update',()=>{
  for(const sql of [
   'UPDATE users SET active=0\nSELECT id FROM audit WHERE id=1;',
   'UPDATE users SET active=0\nINSERT INTO audit SELECT id FROM users WHERE id=1;',
   'WITH ids AS (SELECT id FROM users) UPDATE users SET active=0\nSELECT id FROM audit WHERE id=1;',
   'WITH ids AS (SELECT id FROM users) UPDATE users SET active=0\nINSERT INTO audit SELECT id FROM ids WHERE id=1;',
   'UPDATE users SET active=0 SELECT id FROM audit WHERE id=1;',
   'UPDATE users SET active=0\n/* audit */ SELECT id FROM audit WHERE id=1;',
   'WITH ids AS (SELECT id FROM users) UPDATE users SET active=0 INSERT INTO audit SELECT id FROM ids WHERE id=1;',
   'WITH ids AS (SELECT id FROM users) UPDATE users SET active=0\n/* audit */ INSERT INTO audit SELECT id FROM ids WHERE id=1;'
  ])assert.equal(containsDestructiveMigrationSql(sql),true,sql);
  for(const sql of [
   'UPDATE users SET active=0 WHERE id=1\nSELECT id FROM audit WHERE id=2;',
   'WITH ids AS (SELECT id FROM users) UPDATE users SET active=0 WHERE id IN (SELECT id FROM ids)\nSELECT 1;',
   'INSERT INTO audit\nSELECT id FROM users\nWHERE id=1;',
   'WITH ids AS (SELECT id FROM users) INSERT INTO audit\nSELECT id FROM ids\nWHERE id=1;',
   'UPDATE users SET active=(SELECT active FROM defaults WHERE id=1)\nWHERE id=2;',
   'UPDATE users SET active=0 WHERE id=1 SELECT id FROM audit WHERE id=2;',
   'WITH ids AS (SELECT id FROM users) UPDATE users SET active=0 WHERE id IN (SELECT id FROM ids) /* audit */ INSERT INTO audit SELECT id FROM ids WHERE id=1;',
   'INSERT INTO audit SELECT id FROM users WHERE id=1;'
  ])assert.equal(containsDestructiveMigrationSql(sql),false,sql);
 });
 it('recognizes inline statement boundaries while preserving write clauses',()=>{
  for(const sql of [
   'SELECT 1 DROP TABLE users;',
   'SELECT 1 /* audit */ DELETE FROM users;',
   'SELECT 1 UPDATE users SET active=0;',
   'SELECT 1\n/* audit */ UPDATE users SET active=0;',
   'WITH a AS (SELECT 1) SELECT * FROM a DELETE FROM users;',
   'ALTER TABLE users DROP COLUMN legacy;',
   'ALTER TABLE users ADD COLUMN x int, DROP COLUMN legacy;'
  ])assert.equal(containsDestructiveMigrationSql(sql),true,sql);
  for(const sql of [
   'INSERT INTO users (id) VALUES (1) ON CONFLICT (id) DO UPDATE SET active=1;',
   'INSERT INTO users (id) VALUES (1) ON DUPLICATE KEY UPDATE active=1;',
   'MERGE INTO users u USING changes c ON u.id=c.id WHEN MATCHED THEN UPDATE SET active=1 WHEN NOT MATCHED THEN INSERT (id) VALUES (c.id);',
   'MERGE INTO users u USING changes c ON u.id=c.id WHEN MATCHED THEN DELETE;',
   'SELECT id FROM users FOR UPDATE;',
   'SELECT id FROM users FOR NO KEY UPDATE;',
   'ALTER TABLE users DROP CONSTRAINT old_constraint;',
   'SELECT (SELECT id FROM users WHERE id=1);'
  ])assert.equal(containsDestructiveMigrationSql(sql),false,sql);
 });
 it('scans large WITH statements within the bounded review budget',function(){
  this.timeout(5000);
  const sql='WITH a AS (SELECT 1) SELECT '+ 'x,'.repeat(300000)+'x FROM a\nDELETE FROM users;';
  assert.equal(containsDestructiveMigrationSql(sql),true);
 });
 it('restricts scanning to recorded SQL versions at recognized migration paths',()=>{
  assert.ok(isMigrationSqlCandidate(event('db/migrations/001.sql')));
  assert.ok(!isMigrationSqlCandidate(event('src/query.sql')));
  assert.ok(!isMigrationSqlCandidate(event('db/migrations/001.py')));
  assert.ok(!isMigrationSqlCandidate(event('db/migrations/001.sql','delete')));
 });
 it('returns event evidence without SQL text and honors disabled severity',async()=>{
  const migration=event('db/migrations/001.sql'),sql='DROP TABLE sensitive_name;';
  const scan=await scanRiskEventContent([migration],{isPathExcluded:()=>false,
   readBlob:async()=>({text:sql,byteLength:Buffer.byteLength(sql)}),
   matchesContent:text=>containsDestructiveMigrationSql(text)===true});
  const policy=normalizeRiskAnalysisPolicy({});
  const signals=analyzeSessionRiskSignals([migration],workspaceId,sessionId,policy,new Set(),()=>true,scan.matchingEventIds);
  const signal=signals.find(item=>item.ruleId==='migration-destructive-sql')!;
  assert.equal(signal.evidence[0]?.eventId,migration.id);
  assert.ok(!JSON.stringify(signal).includes('sensitive_name'));
  policy.severities['migration-destructive-sql']='off';
  assert.ok(!analyzeSessionRiskSignals([migration],workspaceId,sessionId,policy,new Set(),()=>true,scan.matchingEventIds)
   .some(item=>item.ruleId==='migration-destructive-sql'));
 });
 it('preserves other evidence when one migration blob cannot be read',async()=>{
  const first=event('db/migrations/001.sql'),second={...event('db/migrations/002.sql'),id:'event-2',contentHash:'c'.repeat(64)};
  const scan=await scanRiskEventContent([first,second],{isPathExcluded:()=>false,onReadError:'incomplete',
   readBlob:async hash=>{if(hash===first.contentHash)throw new Error('missing');return{text:'DROP TABLE x;',byteLength:13};},
   matchesContent:text=>containsDestructiveMigrationSql(text)===true});
  assert.equal(scan.incomplete,true);assert.deepEqual([...scan.matchingEventIds],['event-2']);
  const deletion={...first,id:'deleted',kind:'delete' as const,path:'tests/a.ts',contentHash:undefined};
  const signals=analyzeSessionRiskSignals([deletion,first],workspaceId,sessionId,undefined,new Set(),()=>true,scan.matchingEventIds);
  assert.ok(signals.some(signal=>signal.ruleId==='test-removal'));
 });
 it('charges failed reads against the aggregate byte budget',async()=>{
  const rows=Array.from({length:3},(_,index)=>({...event('db/migrations/'+index+'.sql'),
   id:'event-'+index,contentHash:String(index+1).repeat(64)}));
  let reads=0;
  const result=await scanRiskEventContent(rows,{isPathExcluded:()=>false,onReadError:'incomplete',
   limits:{maxBytesPerBlob:4,maxTotalBytes:8},readBlob:async()=>{reads++;
    if(reads===1)throw new Error('corrupt');return {text:'safe',byteLength:4};},matchesContent:()=>false});
  assert.equal(reads,2);assert.equal(result.bytesRead,8);assert.equal(result.incomplete,true);
 });
});
