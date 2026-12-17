import * as path from 'path';
import * as ts from 'typescript';
import { hashContent } from './content';

const MAX_BYTES = 128 * 1024;
const MAX_DECLARATIONS = 2000;
const SUPPORTED = /\.(?:ts|tsx|js|jsx)$/i;
interface Declaration { key: string; label: string; start: number; end: number }
export interface RecoverableSymbol { id: string; label: string }
export interface SymbolRecoveryPlan {
  currentHash: string;
  historicalHash: string;
  symbols: RecoverableSymbol[];
}

function validSyntax(filePath: string, text: string): boolean {
  if (Buffer.byteLength(text) > MAX_BYTES) return false;
  const source = ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest, true);
  if ((source as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics?.length) return false;
  // JavaScript grammar errors such as type annotations can be absent from
  // SourceFile.parseDiagnostics. The transpiler also reports these errors.
  if (/\.(?:js|jsx)$/i.test(filePath)) {
    const result = ts.transpileModule(text, {
      fileName: filePath, reportDiagnostics: true,
      compilerOptions: { allowJs: true, jsx: ts.JsxEmit.Preserve },
    });
    if (result.diagnostics?.length) return false;
  }
  return true;
}

function declarations(filePath: string, text: string): Map<string, Declaration> | undefined {
  if (!validSyntax(filePath, text)) return undefined;
  const source = ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest, true);
  const found = new Map<string, Declaration | null>();
  const scopes = new Map<string, number>();
  for (const statement of source.statements) {
    if ((ts.isClassDeclaration(statement) || ts.isInterfaceDeclaration(statement)) && statement.name) {
      const scope = (ts.isClassDeclaration(statement) ? 'class ' : 'interface ') + statement.name.text;
      scopes.set(scope, (scopes.get(scope) ?? 0) + 1);
    }
  }
  let count = 0;
  const add = (node: ts.Node, name: ts.DeclarationName | undefined, kind: string, scope = ''): void => {
    if (!name || !ts.isIdentifier(name) || !/^[A-Za-z_$][\w$]{0,99}$/.test(name.text)) return;
    if (++count > MAX_DECLARATIONS) return;
    const key = [kind, scope, name.text].join(':');
    const label = kind.replace(/-/g, ' ') + ' ' + (scope ? scope + '.' : '') + name.text;
    if (found.has(key)) { found.set(key, null); return; }
    found.set(key, { key, label, start: node.getStart(source), end: node.end });
  };
  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement)) add(statement, statement.name, 'function');
    else if (ts.isTypeAliasDeclaration(statement)) add(statement, statement.name, 'type');
    else if (ts.isEnumDeclaration(statement)) add(statement, statement.name, 'enum');
    else if (ts.isVariableStatement(statement)) {
      if (statement.declarationList.declarations.length === 1) {
        const declaration = statement.declarationList.declarations[0]!;
        add(statement, declaration.name, 'variable');
      }
    } else if (ts.isClassDeclaration(statement) || ts.isInterfaceDeclaration(statement)) {
      if (!statement.name || !ts.isIdentifier(statement.name)) continue;
      const scope = (ts.isClassDeclaration(statement) ? 'class ' : 'interface ') + statement.name.text;
      if (scopes.get(scope) !== 1) continue;
      for (const member of statement.members) {
        const isStatic = ts.canHaveModifiers(member) && ts.getModifiers(member)?.some(m => m.kind === ts.SyntaxKind.StaticKeyword);
        const prefix = isStatic ? 'static-' : '';
        if (ts.isMethodDeclaration(member) || ts.isMethodSignature(member)) add(member, member.name, prefix + 'method', scope);
        else if (ts.isPropertyDeclaration(member) || ts.isPropertySignature(member)) add(member, member.name, prefix + 'property', scope);
        else if (ts.isGetAccessorDeclaration(member)) add(member, member.name, prefix + 'getter', scope);
        else if (ts.isSetAccessorDeclaration(member)) add(member, member.name, prefix + 'setter', scope);
      }
    }
    if (count > MAX_DECLARATIONS) return undefined;
  }
  return new Map([...found].filter((entry): entry is [string, Declaration] => entry[1] !== null));
}

function matched(filePath: string, current: string, historical: string): Array<[Declaration, Declaration]> {
  if (!SUPPORTED.test(path.extname(filePath)) || Buffer.byteLength(current) > MAX_BYTES ||
    Buffer.byteLength(historical) > MAX_BYTES || current === historical) return [];
  try {
    const before = declarations(filePath, current), after = declarations(filePath, historical);
    if (!before || !after) return [];
    const pairs: Array<[Declaration, Declaration]> = [];
    for (const [key, left] of before) {
      const right = after.get(key);
      if (right && current.slice(left.start, left.end) !== historical.slice(right.start, right.end)) pairs.push([left, right]);
    }
    return pairs;
  } catch { return []; }
}

/** Offer unique syntactic declarations present in both versions. */
export function createSymbolRecoveryPlan(filePath: string, current: string, historical: string): SymbolRecoveryPlan {
  return {
    currentHash: hashContent(current),
    historicalHash: hashContent(historical),
    symbols: matched(filePath, current, historical).slice(0, 256).map(([left]) => ({ id: left.key, label: left.label })),
  };
}

/** Reparse trusted text and replace selected nonoverlapping declaration ranges. */
export function applySymbolRecovery(
  filePath: string, current: string, historical: string, plan: SymbolRecoveryPlan, ids: readonly string[],
): string {
  if (!plan || plan.currentHash !== hashContent(current) || plan.historicalHash !== hashContent(historical) ||
    !Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length)
    throw new Error('Symbol recovery selection changed; refresh the preview.');
  const pairs = new Map(matched(filePath, current, historical).map(pair => [pair[0].key, pair]));
  const selected = ids.map(id => {
    const pair = pairs.get(id);
    if (!pair || !plan.symbols.some(symbol => symbol.id === id)) throw new Error('Invalid symbol recovery selection.');
    return pair;
  }).sort((a, b) => a[0].start - b[0].start);
  for (let i = 1; i < selected.length; i++)
    if (selected[i - 1]![0].end > selected[i]![0].start) throw new Error('Overlapping symbol recovery selections.');
  let result = current;
  for (const [left, right] of selected.reverse())
    result = result.slice(0, left.start) + historical.slice(right.start, right.end) + result.slice(left.end);
  if (!validSyntax(filePath, result))
    throw new Error('Selected declarations do not form valid source. Choose textual changes instead.');
  return result;
}
