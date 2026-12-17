import * as path from 'path';
import * as ts from 'typescript';
import { createHash } from 'crypto';
import { parentPort } from 'node:worker_threads';
import { inspectPython } from './pythonStructure';
import { MAX_TEMPORAL_SYMBOL_FILE_BYTES, TemporalDeclaration, TemporalDeclarationKind, TemporalParserOutcome } from './temporalSymbolParser';

const MAX_VISITED_NODES = 200_000;
const MAX_DECLARATIONS = 20_000;
// Bound repeated hashing of nested declarations in addition to the input size.
const MAX_FINGERPRINT_CODE_UNITS = 8 * 1024 * 1024;
const supportedExtensions = new Set(['.ts', '.tsx', '.js', '.jsx', '.py']);

interface ParseRequest { id: number; fileName: string; text: string; symbolName?: string; includeFingerprint?: boolean; includeNameIndependentFingerprint?: boolean; }
interface ParseResponse { id: number; outcome: TemporalParserOutcome; }

function isRequest(value: unknown): value is ParseRequest {
  if (!value || typeof value !== 'object') return false;
  const request = value as Partial<ParseRequest>;
  return Number.isSafeInteger(request.id) && typeof request.fileName === 'string' && request.fileName.length <= 64 && typeof request.text === 'string' && Buffer.byteLength(request.text, 'utf8') <= MAX_TEMPORAL_SYMBOL_FILE_BYTES && (request.symbolName === undefined || typeof request.symbolName === 'string' && request.symbolName.length <= 128) && (request.includeFingerprint === undefined || typeof request.includeFingerprint === 'boolean') && (request.includeNameIndependentFingerprint === undefined || typeof request.includeNameIndependentFingerprint === 'boolean');
}

function hasSyntaxErrors(source:ts.SourceFile):boolean {
  // Ask TypeScript for syntactic diagnostics on the same source tree used below.
  // The virtual host has no filesystem access and never resolves imports or libraries.
  const options:ts.CompilerOptions={allowJs:true,checkJs:false,jsx:ts.JsxEmit.Preserve,
    module:ts.ModuleKind.None,noEmit:true,noLib:true,noResolve:true,target:ts.ScriptTarget.ES2022};
  const host:ts.CompilerHost={
    getSourceFile:name=>name===source.fileName?source:undefined,
    getDefaultLibFileName:()=>'',writeFile:()=>{throw new Error('Read-only parser');},
    getCurrentDirectory:()=>'',getDirectories:()=>[],fileExists:name=>name===source.fileName,
    readFile:name=>name===source.fileName?source.text:undefined,
    getCanonicalFileName:name=>name,useCaseSensitiveFileNames:()=>true,getNewLine:()=> '\n',
  };
  const program=ts.createProgram([source.fileName],options,host);
  return program.getSyntacticDiagnostics(source).some(d=>d.category===ts.DiagnosticCategory.Error);
}

function scriptKind(fileName: string): ts.ScriptKind {
  switch (path.extname(fileName).toLowerCase()) {
    case '.tsx': return ts.ScriptKind.TSX;
    case '.jsx': return ts.ScriptKind.JSX;
    case '.js': return ts.ScriptKind.JS;
    default: return ts.ScriptKind.TS;
  }
}

function declaration(node: ts.Node): { kind: TemporalDeclarationKind; name: string | undefined } | undefined {
  if (ts.isFunctionDeclaration(node)) return { kind: 'function', name: propertyName(node.name) };
  if (ts.isClassDeclaration(node)) return { kind: 'class', name: propertyName(node.name) };
  if (ts.isInterfaceDeclaration(node)) return { kind: 'interface', name: propertyName(node.name) };
  if (ts.isTypeAliasDeclaration(node)) return { kind: 'type', name: propertyName(node.name) };
  if (ts.isEnumDeclaration(node)) return { kind: 'enum', name: propertyName(node.name) };
  if (ts.isMethodDeclaration(node)) return { kind: 'method', name: propertyName(node.name) };
  if (ts.isMethodSignature(node)) return { kind: 'method signature', name: propertyName(node.name) };
  if (ts.isPropertyDeclaration(node) || ts.isPropertySignature(node)) return { kind: 'property', name: propertyName(node.name) };
  if (ts.isGetAccessorDeclaration(node)) return { kind: 'getter', name: propertyName(node.name) };
  if (ts.isSetAccessorDeclaration(node)) return { kind: 'setter', name: propertyName(node.name) };
  return undefined;
}

function propertyName(name: ts.DeclarationName | undefined): string | undefined {
  if (name && (ts.isIdentifier(name) || ts.isPrivateIdentifier(name))) return name.text;
  return undefined;
}

function containerName(node: ts.Node): string | undefined {
  if (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isClassDeclaration(node) || ts.isClassExpression(node) || ts.isInterfaceDeclaration(node) || ts.isMethodDeclaration(node) || ts.isModuleDeclaration(node)) {
    return propertyName(node.name);
  }
  return undefined;
}

function parse(text: string, fileName: string, symbolName?: string, includeFingerprint = false, includeNameIndependentFingerprint = false): TemporalParserOutcome {
  const extension = path.extname(fileName).toLowerCase();
  if (!supportedExtensions.has(extension)) return { status: 'unsupported', reason: 'extension' };
  if (Buffer.byteLength(text, 'utf8') > MAX_TEMPORAL_SYMBOL_FILE_BYTES) return { status: 'unsupported', reason: 'too-large' };
  if (extension === '.py') return inspectPython(text, symbolName, includeFingerprint).outcome;
  const sourceFile = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, false, scriptKind(fileName));
  if (hasSyntaxErrors(sourceFile)) return { status: 'incomplete', reason: 'syntax-diagnostics', parserVersion: ts.version };
  const topLevel = new Set<ts.Node>(sourceFile.statements);
  const declarations: TemporalDeclaration[] = [];
  const occurrences = new Map<string, number>();
  let unsupportedDeclarationCount = 0;
  let namedDeclarationCount = 0;
  let visited = 0;
  let fingerprintUnits = 0;
  const stack: Array<{ node: ts.Node; container: string[]; unsupportedContainer: boolean }> = [{ node: sourceFile, container: [], unsupportedContainer: false }];

  while (stack.length) {
    const current = stack.pop()!;
    if (++visited > MAX_VISITED_NODES) return { status: 'incomplete', reason: 'node-limit', parserVersion: ts.version };
    const found = declaration(current.node);
    if (found) {
      if (!found.name || current.unsupportedContainer) unsupportedDeclarationCount++;
      else {
        if (++namedDeclarationCount > MAX_DECLARATIONS) return { status: 'incomplete', reason: 'declaration-limit', parserVersion: ts.version };
        const start = current.node.getStart(sourceFile);
        const position = sourceFile.getLineAndCharacterOfPosition(start);
        const key = JSON.stringify([current.container, found.kind, found.name]);
        const occurrence = (occurrences.get(key) ?? 0) + 1;
        occurrences.set(key, occurrence);
        if (symbolName === undefined || found.name === symbolName) {
          let fingerprint: string | undefined;
          let nameIndependentFingerprint: string | undefined;
          if (includeFingerprint) {
            fingerprintUnits += current.node.end - start;
            if (fingerprintUnits > MAX_FINGERPRINT_CODE_UNITS) return { status: 'incomplete', reason: 'fingerprint-limit', parserVersion: ts.version };
            fingerprint = createHash('sha256').update(text.slice(start, current.node.end), 'utf8').digest('hex');
          }
          if (includeNameIndependentFingerprint && topLevel.has(current.node)) {
            const name = (current.node as ts.NamedDeclaration).name;
            if (name && ts.isIdentifier(name)) {
              fingerprintUnits += current.node.end - start;
              if (fingerprintUnits > MAX_FINGERPRINT_CODE_UNITS) return { status: 'incomplete', reason: 'fingerprint-limit', parserVersion: ts.version };
              const parts = [text.slice(start, name.getStart(sourceFile)), text.slice(name.end, current.node.end)];
              nameIndependentFingerprint = createHash('sha256').update('parallax-declaration-name-v1\0').update(JSON.stringify(parts), 'utf8').digest('hex');
            }
          }
          declarations.push({ kind: found.kind, name: found.name, container: current.container, occurrence, line: position.line + 1, column: position.character + 1, ...(fingerprint ? { fingerprint } : {}), ...(nameIndependentFingerprint ? { nameIndependentFingerprint } : {}) });
        }
      }
    }
    if (ts.isArrowFunction(current.node) || ts.isFunctionExpression(current.node) && !propertyName(current.node.name) || ts.isClassExpression(current.node) && !propertyName(current.node.name)) unsupportedDeclarationCount++;

    const namedContainer = containerName(current.node);
    const childContainer = namedContainer ? [...current.container, namedContainer] : current.container;
    const unnamedScope = (ts.isFunctionDeclaration(current.node) || ts.isFunctionExpression(current.node) || ts.isClassDeclaration(current.node) || ts.isClassExpression(current.node) || ts.isInterfaceDeclaration(current.node) || ts.isMethodDeclaration(current.node) || ts.isMethodSignature(current.node) || ts.isGetAccessorDeclaration(current.node) || ts.isSetAccessorDeclaration(current.node) || ts.isModuleDeclaration(current.node)) && !propertyName(current.node.name);
    const unsupportedChildContainer = current.unsupportedContainer
      || ts.isObjectLiteralExpression(current.node)
      || unnamedScope
      || ts.isArrowFunction(current.node);
    const children: ts.Node[] = [];
    ts.forEachChild(current.node, child => { children.push(child); });
    for (let index = children.length - 1; index >= 0; index--) stack.push({ node: children[index]!, container: childContainer, unsupportedContainer: unsupportedChildContainer });
  }
  return { status: 'ok', parserVersion: ts.version, declarations, unsupportedDeclarationCount };
}

if (!parentPort) throw new Error('Temporal parser worker requires a worker thread');
parentPort.on('message', (request: unknown) => {
  if (!isRequest(request)) return;
  let outcome: TemporalParserOutcome;
  try { outcome = parse(request.text, request.fileName, request.symbolName, request.includeFingerprint, request.includeNameIndependentFingerprint); }
  catch { outcome = { status: 'incomplete', reason: 'parser-error', parserVersion: ts.version }; }
  const response: ParseResponse = { id: request.id, outcome };
  parentPort!.postMessage(response);
});
// Imports and the request listener are ready before the host starts the file deadline.
parentPort.postMessage({ type: 'ready' });
