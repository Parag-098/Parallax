import { LocalInspection } from './core/localInspection';
import { inspectionArguments } from './core/localInspectionArgs';

async function main():Promise<void>{
  const {config,operation,input}=await inspectionArguments(process.argv.slice(2),'cli');
  const inspection=new LocalInspection(config);
  try{
    const result=await inspection.execute(operation!,input);
    process.stdout.write(JSON.stringify(result)+'\n');
  }finally{inspection.dispose();}
}
if(require.main===module)void main().catch(()=>{
  process.stderr.write('Parallax inspection failed. Check arguments, policy and local evidence.\n');
  process.exitCode=1;
});
