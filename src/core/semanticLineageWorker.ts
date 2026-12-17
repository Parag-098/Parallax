import { parentPort, workerData } from 'node:worker_threads';
import { historicalSemanticLineages, SemanticHistoryEndpoint } from './semanticBindingHistory';

// No filesystem or network access is used by the historical compiler host.
try {
 const result=historicalSemanticLineages(workerData as SemanticHistoryEndpoint[]);
 parentPort?.postMessage({ok:true,result});
} catch {
 parentPort?.postMessage({ok:false});
}
