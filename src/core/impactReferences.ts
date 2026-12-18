import * as path from 'path';
import * as ts from 'typescript';
import { ImpactReferences, ImpactSymbolChange } from './changeImpactTypes';
import { HISTORICAL_TS_CONFIG_FILE } from './historicalTsResolution';
import { historicalProjectTsResolver } from './historicalTsProject';

const ROOT = '/parallax-history';
const SOURCE = /\.(?:ts|tsx|js|jsx)$/i;
const MAX_FILES = 150;
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_NODES = 200_000;
const MAX_REFERENCES = 200;

/** Resolve references solely against the supplied historical files, inside the impact worker. */
export function historicalImpactReferences(files: Record<string, string>, target: string, changes: ImpactSymbolChange[]): ImpactReferences {
  const unavailable: ImpactReferences = { status: 'unavailable', entries: [] };
  if (!SOURCE.test(target) || !Object.hasOwn(files, target)) return unavailable;
  if (!changes.length) return { status: 'bounded', entries: [] };
  const entries = Object.entries(files).filter(([name]) => SOURCE.test(name) || HISTORICAL_TS_CONFIG_FILE.test(name));
  if (entries.length > MAX_FILES || entries.reduce((n, [, text]) => n + Buffer.byteLength(text), 0) > MAX_BYTES) return unavailable;
  if (entries.some(([name]) => name.includes('\\') || name.includes('\0') || path.posix.isAbsolute(name) ||
    path.posix.normalize(name) !== name || name === '..' || name.startsWith('../'))) return unavailable;
  const resolver = historicalProjectTsResolver(files);
  const sources = new Map(entries.filter(([name]) => SOURCE.test(name)).map(([name, text]) => [ROOT + '/' + name, text]));
  const directories = new Set<string>([ROOT, '/']);
  for (const name of sources.keys()) {
    let dir = path.posix.dirname(name);
    while (!directories.has(dir)) { directories.add(dir); dir = path.posix.dirname(dir); }
  }
  const options: ts.CompilerOptions = {
    noLib: true, noEmit: true, allowJs: true, checkJs: false, skipLibCheck: true,
    target: ts.ScriptTarget.Latest, module: ts.ModuleKind.CommonJS, moduleResolution: ts.ModuleResolutionKind.Node10,
    jsx: ts.JsxEmit.Preserve,
  };
  const normalize = (name: string) => path.posix.normalize(name);
  const host: ts.CompilerHost = {
    getSourceFile: (name, languageVersion) => {
      const text = sources.get(normalize(name));
      return text === undefined ? undefined : ts.createSourceFile(name, text, languageVersion, true);
    },
    getDefaultLibFileName: () => ROOT + '/__no_lib__.d.ts',
    writeFile: () => { throw new Error('Historical analysis is read only'); },
    getCurrentDirectory: () => ROOT,
    getDirectories: () => [],
    directoryExists: name => directories.has(normalize(name)),
    fileExists: name => sources.has(normalize(name)),
    readFile: name => sources.get(normalize(name)),
    getCanonicalFileName: normalize,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
    realpath: normalize,
    resolveModuleNames: (names, containingFile) => names.map(name => {
      const from = containingFile.slice(ROOT.length + 1);
      const resolved = resolver.resolve(from, name);
      return resolved.path ? ts.resolveModuleName(name, containingFile, resolver.optionsFor(from), resolver.host).resolvedModule : undefined;
    }),
  };
  try {
    const program = ts.createProgram([...sources.keys()], options, host);
    const checker = program.getTypeChecker();
    const targetSource = program.getSourceFile(ROOT + '/' + target);
    const moduleSymbol = targetSource && checker.getSymbolAtLocation(targetSource);
    if (!targetSource || !moduleSymbol) return unavailable;
    const canonical = (symbol: ts.Symbol): ts.Symbol => {
      const resolved = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
      return checker.getExportSymbolOfSymbol(resolved);
    };
    const wanted = new Set(changes.filter(change => change.change !== 'removed').map(change => change.name));
    const symbols = new Map<ts.Symbol, string>();
    for (const symbol of checker.getExportsOfModule(moduleSymbol)) {
      if (!wanted.has(symbol.name)) continue;
      const resolved = canonical(symbol);
      if (resolved.declarations?.some(declaration => declaration.getSourceFile() === targetSource)) symbols.set(resolved, symbol.name);
    }
    let incomplete = symbols.size !== changes.length || resolver.incomplete;
    let visited = 0;
    const result: ImpactReferences = { status: 'bounded', entries: [] };
    for (const source of program.getSourceFiles()) {
      if (!sources.has(normalize(source.fileName))) continue;
      if (program.getSyntacticDiagnostics(source).length) incomplete = true;
      const visit = (node: ts.Node): void => {
        if (++visited > MAX_NODES || result.entries.length >= MAX_REFERENCES) { incomplete = true; return; }
        if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
        if (ts.isIdentifier(node)) {
          const parent = node.parent;
          const shorthand = ts.isShorthandPropertyAssignment(parent) && parent.name === node;
          const isDeclaration = !shorthand && 'name' in parent && (parent as ts.NamedDeclaration).name === node &&
            !ts.isPropertyAccessExpression(parent) && !ts.isQualifiedName(parent);
          if (!isDeclaration) {
            const symbol = shorthand ? checker.getShorthandAssignmentValueSymbol(parent as ts.ShorthandPropertyAssignment) :
              checker.getSymbolAtLocation(node);
            const name = symbol && symbols.get(canonical(symbol));
            if (name) {
              const position = source.getLineAndCharacterOfPosition(node.getStart(source));
              result.entries.push({ symbol: name, path: source.fileName.slice(ROOT.length + 1), line: position.line + 1, column: position.character + 1 });
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
      if (visited > MAX_NODES || result.entries.length >= MAX_REFERENCES) break;
    }
    result.status = incomplete ? 'incomplete' : 'bounded';
    return result;
  } catch { return unavailable; }
}
