import { HistoryStore } from '../src/core/store';

/** Create a real session for tests that isolate causal report storage. */
export async function createCausalFixtureSession(root:string,workspaceId:string):Promise<string>{
 const history=new HistoryStore(root,workspaceId);
 await history.acquireWriterLease();
 try{
  const session=await history.startSession();
  await history.endSession(session);
  return session.id;
 }finally{await history.releaseWriterLease();}
}
