import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as ts from 'typescript';

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx']);
const SYNTHETIC_SIZES = [512, 1024, 2048];
const SYNTHETIC_RUNS = 3;
const sourceRoots = ['src', 'test'];
const forceGc = (globalThis as typeof globalThis & { gc?: () => void }).gc;

interface SourceInput {
 filePath: string;
 text: string;
}

interface ParseResult {
 declarations: number;
 sourceFile: ts.SourceFile;
}

function listSourceFiles(directory: string, output: string[]): void {
 for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
  const filePath = path.join(directory, entry.name);
  if (entry.isDirectory()) {
   listSourceFiles(filePath, output);
  } else if (entry.isFile() && SOURCE_EXTENSIONS.has(path.extname(entry.name).toLowerCase()) && entry.name !== 'temporalParser.bench.ts') {
   output.push(filePath);
  }
 }
}

function scriptKind(filePath: string): ts.ScriptKind {
 switch (path.extname(filePath).toLowerCase()) {
  case '.tsx': return ts.ScriptKind.TSX;
  case '.jsx': return ts.ScriptKind.JSX;
  case '.js': return ts.ScriptKind.JS;
  default: return ts.ScriptKind.TS;
 }
}

function parseAndCount(text: string, filePath: string): ParseResult {
 const sourceFile = ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest, false, scriptKind(filePath));
 let declarations = 0;
 const visit = (node: ts.Node): void => {
  if (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node) || ts.isMethodDeclaration(node) || ts.isMethodSignature(node) || ts.isPropertyDeclaration(node)) {
   declarations++;
  }
  ts.forEachChild(node, visit);
 };
 visit(sourceFile);
 return { declarations, sourceFile };
}

function readCorpus(): SourceInput[] {
 const files: string[] = [];
 for (const root of sourceRoots) {
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Error(`Benchmark source directory is missing: ${root}`);
  listSourceFiles(root, files);
 }
 return files.sort().map(filePath => ({ filePath, text: fs.readFileSync(filePath, 'utf8') }));
}

function parseCorpus(corpus: SourceInput[]): { declarations: number } {
 let declarations = 0;
 for (const item of corpus) {
  const result = parseAndCount(item.text, item.filePath);
  declarations += result.declarations;
 }
 return { declarations };
}

function median(values: number[]): number {
 const sorted = [...values].sort((left, right) => left - right);
 return sorted[Math.floor(sorted.length / 2)]!;
}

function syntheticSource(targetBytes: number): string {
 const lines: string[] = [];
 let byteLength = 0;
 let index = 0;
 while (byteLength < targetBytes) {
  const line = `export function symbol${index}(){return ${index++};}\n`;
  lines.push(line);
  byteLength += Buffer.byteLength(line);
 }
 return lines.join('');
}

const corpus = readCorpus();
const corpusBytes = corpus.reduce((total, item) => total + Buffer.byteLength(item.text), 0);
const corpusTimings: number[] = [];
let corpusDeclarations = 0;
for (let run = 0; run < 4; run++) {
 forceGc?.();
 const started = process.hrtime.bigint();
 const result = parseCorpus(corpus);
 const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
 corpusDeclarations = result.declarations;
 if (run > 0) corpusTimings.push(elapsedMs);
}

const warmup = parseAndCount('export function warmup(){return 1;}', 'warmup.ts');
if (warmup.sourceFile.statements.length !== 1) throw new Error('TypeScript parser warmup failed');
const syntheticResults = SYNTHETIC_SIZES.map(sizeKiB => {
 const text = syntheticSource(sizeKiB * 1024);
 const runs: { parseAndWalkMs: number; retainedHeapDeltaBytes: number }[] = [];
 let declarations = 0;
 for (let run = 0; run < SYNTHETIC_RUNS; run++) {
  forceGc?.();
  const beforeHeap = process.memoryUsage().heapUsed;
  const started = process.hrtime.bigint();
  const result = parseAndCount(text, `synthetic-${sizeKiB}KiB.ts`);
  const parseAndWalkMs = Number(process.hrtime.bigint() - started) / 1e6;
  const retainedSource = result.sourceFile;
  // Keep the AST reachable through collection so the heap sample includes it.
  forceGc?.();
  const heapAfterCollection = process.memoryUsage().heapUsed;
  declarations = result.declarations;
  runs.push({ parseAndWalkMs, retainedHeapDeltaBytes: Math.max(0, heapAfterCollection - beforeHeap) });
  if (retainedSource.statements.length !== declarations) throw new Error('Synthetic declaration count mismatch');
 }
 return {
  targetKiB: sizeKiB,
  sourceBytes: Buffer.byteLength(text),
  declarations,
  parseAndWalkMs: runs.map(run => run.parseAndWalkMs),
  medianParseAndWalkMs: median(runs.map(run => run.parseAndWalkMs)),
  firstRunRetainedHeapDeltaBytes: runs[0]!.retainedHeapDeltaBytes
 };
});

console.log(JSON.stringify({
 node: process.version,
 typescript: ts.version,
 platform: process.platform,
 architecture: process.arch,
 cpu: os.cpus()[0]?.model,
 corpusRoots: sourceRoots,
 corpusFiles: corpus.length,
 corpusBytes,
 corpusDeclarations: corpusDeclarations,
 corpusWarmParseAndWalkMs: corpusTimings,
 corpusWarmMedianMs: median(corpusTimings),
 syntheticResults
}));
