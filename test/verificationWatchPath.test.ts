import { strict as assert } from 'assert';
import { isVerificationRootNotification, verificationWatchRelativePath } from '../src/core/verificationWatchPath';

describe('verification watcher paths',()=>{
 const uri=(fsPath:string,path:string,scheme='file',authority='')=>({fsPath,path,scheme,authority});
 it('distinguishes root directory notifications from file changes',()=>{
  const root=uri('C:\\Work\\Project','/C:/Work/Project');
  assert.equal(isVerificationRootNotification(root,uri('c:\\work\\project','/c:/work/project'),'win32'),true);
  assert.equal(isVerificationRootNotification(root,uri('C:\\Work\\Project\\file.ts','/C:/Work/Project/file.ts'),'win32'),false);
  assert.equal(isVerificationRootNotification(root,uri('C:\\Work\\Project','/C:/Work/Project','file','other'),'win32'),false);
 });
 it('accepts Windows workspace paths with different drive and directory casing',()=>{
  const root=uri('C:\\Work\\Project','/C:/Work/Project');
  const file=uri('c:\\work\\project\\src\\file.ts','/c:/work/project/src/file.ts');
  assert.equal(verificationWatchRelativePath(root,file,'win32'),'src/file.ts');
 });
 it('rejects sibling paths, different drives and URI authorities',()=>{
  const root=uri('C:\\Work\\Project','/C:/Work/Project');
  for(const file of [uri('C:\\Work\\Other\\x.ts','/C:/Work/Other/x.ts'),
   uri('D:\\Work\\Project\\x.ts','/D:/Work/Project/x.ts'),uri('C:\\Work\\Project\\x.ts','/C:/Work/Project/x.ts','file','other')])
   assert.throws(()=>verificationWatchRelativePath(root,file,'win32'));
 });
 it('uses URI paths for remote workspaces',()=>{
  const root=uri('/work','/work','vscode-remote','wsl+Ubuntu');
  assert.equal(verificationWatchRelativePath(root,uri('/work/src/x.ts','/work/src/x.ts','vscode-remote','wsl+Ubuntu'),'win32'),'src/x.ts');
  assert.throws(()=>verificationWatchRelativePath(root,uri('/outside/x.ts','/outside/x.ts','vscode-remote','wsl+Ubuntu'),'linux'));
 });
});
