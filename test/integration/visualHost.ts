import * as vscode from 'vscode';
import * as fs from 'fs/promises';

/** Isolated visual inspection fixture. The runner supplies a private stop marker. */
export async function run():Promise<void>{
 const extension=vscode.extensions.getExtension(process.env.PARALLAX_EXTENSION_ID!);
 if(!extension)throw new Error('Parallax extension unavailable');
 await extension.activate();
 await vscode.commands.executeCommand('parallax.startRecording');
 const root=vscode.workspace.workspaceFolders?.[0];if(!root)throw new Error('Visual fixture workspace unavailable');
 const file=vscode.Uri.joinPath(root.uri,'calculator.ts');
 await vscode.workspace.fs.writeFile(file,Buffer.from('export function total(values: number[]) { return values.reduce((a, b) => a + b, 0); }\n'));
 await new Promise(resolve=>setTimeout(resolve,1500));
 await vscode.commands.executeCommand('parallax.timeline.focus');
 const deadline=Date.now()+240000,stop=process.env.PARALLAX_VISUAL_STOP;
 if(!stop)throw new Error('Visual fixture stop marker missing');
 while(Date.now()<deadline){
  try{await fs.access(stop);return;}catch{/* Wait for the inspection to finish. */}
  await new Promise(resolve=>setTimeout(resolve,500));
 }
}
