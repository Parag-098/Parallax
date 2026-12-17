import * as fs from 'fs/promises';
import * as path from 'path';
import * as os from 'os';
import { WindowsMaintenanceSession } from '../src/core/windowsMaintenanceNative';
/** Windows Temp may grant other principals Modify access. */
export const maintenanceFixtureParent=()=>process.platform==='win32'?os.homedir():os.tmpdir();

/** Create a private root for tests that exercise guarded maintenance. */
export async function createMaintenanceFixtureDirectory(directory:string):Promise<void>{
 if(process.platform!=='win32'){await fs.mkdir(directory,{mode:0o700});return;}
 const parent=path.dirname(directory),info=await fs.lstat(parent,{bigint:true});
 const native=new WindowsMaintenanceSession();
 try{await native.mkdir(parent,{dev:info.dev.toString(),ino:info.ino.toString()},path.basename(directory));}
 finally{native.dispose();}
}
