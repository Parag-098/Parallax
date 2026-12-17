import { strict as assert } from 'assert';
import { hashContent } from '../src/core/content';
import { TemporalSymbolParser } from '../src/core/temporalSymbolParser';
import { analyzeImpactSources } from '../src/core/changeImpact';
import { inspectPython } from '../src/core/pythonStructure';

describe('Python historical structure',()=>{
 it('extracts scoped declarations and fingerprints decorators without executing code',async()=>{
  const parser=new TemporalSymbolParser();
  const source='@decorate\nclass Box:\n    async def run(self):\n        def nested():\n            return 1\n        return nested()\n';
  try{
   const result=await parser.parse(source,'.py',()=>false,undefined,true);
   assert.equal(result.status,'ok');
   if(result.status!=='ok')return;
   assert.deepEqual(result.declarations.map(d=>[d.name,d.kind,d.container,d.line]),[
    ['Box','class',[],1],['run','method',['Box'],3],['nested','function',['Box','run'],4],
   ]);
   assert.equal(result.declarations[0]?.fingerprint,hashContent(source));
   const malformed=await parser.parse('def broken(:\n    pass\n','.py',()=>false);
   assert.equal(malformed.status,'incomplete');
   if(malformed.status==='incomplete')assert.equal(malformed.reason,'syntax-diagnostics');
  }finally{await parser.dispose();}
 });
 it('tracks imports and reverse impact for Python packages and handles unresolved relative imports',async()=>{
  const result=await analyzeImpactSources({target:'pkg/core.py',before:'def run():\n    return 1\n',files:{
   'pkg/__init__.py':'',
   'pkg/core.py':'def run():\n    return 2\n',
   'pkg/use.py':'from . import core\n',
   'pkg/outer.py':'from .use import something\n',
   'pkg/unrelated.py':'import os\n',
  }});
  assert.deepEqual(result.symbols,[{name:'run',kind:'function',change:'modified'}]);
  assert.deepEqual(result.dependents,[
   {path:'pkg/use.py',via:'pkg/core.py',distance:1},
   {path:'pkg/outer.py',via:'pkg/use.py',distance:2},
  ]);
  assert.equal(result.incomplete,false);
  const missing=await analyzeImpactSources({target:'pkg/core.py',before:'',files:{
   'pkg/core.py':'def run(): pass','pkg/use.py':'from .missing import foo',
  }});
  assert.equal(missing.incomplete,true);
 });
 it('resolves import syntax without interpreting strings or comments as imports',()=>{
  const result=inspectPython('import os.path as p, sys\nfrom ..pkg import foo as f, bar\nfrom . import core\ntext = "import fake"\n');
  assert.equal(result.outcome.status,'ok');
  assert.deepEqual(result.imports,[
   {module:'os.path',level:0},{module:'sys',level:0},
   {module:'pkg',level:2,members:['foo','bar']},{module:'',level:1,members:['core']},
  ]);
 });
 it('handles multiline imports and resolves src-layout packages conservatively',async()=>{
  const parsed=inspectPython('from pkg import (foo, # comment\n bar as b)\nimport base as b, other\n');
  assert.deepEqual(parsed.imports,[{module:'pkg',level:0,members:['foo','bar']},{module:'base',level:0},{module:'other',level:0}]);
  assert.deepEqual(inspectPython('import café\n').imports,[{module:'café',level:0}]);
  const files={'src/pkg/__init__.py':'','src/pkg/core.py':'def run(): pass','src/pkg/use.py':'from pkg.core import run\n'};
  const result=await analyzeImpactSources({target:'src/pkg/core.py',before:'def run(): return 1',files});
  assert.ok(result.dependents.some(d=>d.path==='src/pkg/use.py'));
  const ambiguous=await analyzeImpactSources({target:'src/pkg/core.py',before:'def run(): return 1',
   files:{...files,'pkg/core.py':'def run(): pass'}});
  assert.equal(ambiguous.incomplete,true);
 });
});
