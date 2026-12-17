import * as path from 'path';
import * as ts from 'typescript';
import { applySelectiveRecoveryHunks, SelectiveRecoveryPlan } from './selectiveRecovery';

export interface SelectiveRecoverySymbolGroup {
  label: string;
  indices: number[];
  /** A syntax-based label, present only when both versions identify the same declaration. */
  symbol?: string;
}

const MAX_SOURCE_BYTES = 128 * 1024;
const MAX_LINES = 10_000;
const MAX_DECLARATIONS = 10_000;
const SUPPORTED = /\.(?:ts|tsx|js|jsx)$/i;

interface Declaration {
  key: string;
  label: string;
  start: number;
  end: number;
  firstLine: number;
  lastLine: number;
}

/** Build a conservative line-to-declaration map without resolving or reading files. */
function declarationLines(filePath: string, text: string): Array<Declaration | null | undefined> | undefined {
  const source = ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest, true);
  const diagnostics = (source as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics;
  if (diagnostics?.length || source.getLineStarts().length > MAX_LINES) return undefined;
  const declarations: Declaration[] = [];
  let overflow = false;
  const add = (node: ts.Node, name: ts.DeclarationName | undefined, kind: string, scope = ''): void => {
    if (!name || !ts.isIdentifier(name) || !/^[A-Za-z_$][\w$]{0,99}$/.test(name.text)) return;
    if (declarations.length >= MAX_DECLARATIONS) { overflow = true; return; }
    const start = node.getStart(source), end = node.end;
    if (end <= start) return;
    const symbol = scope ? scope + '.' + name.text : name.text;
    declarations.push({
      key: kind + ':' + symbol, label: kind + ' ' + symbol, start, end,
      firstLine: source.getLineAndCharacterOfPosition(start).line + 1,
      lastLine: source.getLineAndCharacterOfPosition(end - 1).line + 1,
    });
  };
  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement)) add(statement, statement.name, 'function');
    else if (ts.isClassDeclaration(statement) || ts.isInterfaceDeclaration(statement)) {
      const kind = ts.isClassDeclaration(statement) ? 'class' : 'interface';
      add(statement, statement.name, kind);
      if (!statement.name || !ts.isIdentifier(statement.name)) continue;
      for (const member of statement.members) {
        if (ts.isMethodDeclaration(member) || ts.isMethodSignature(member)) add(member, member.name, 'method', statement.name.text);
        else if (ts.isPropertyDeclaration(member) || ts.isPropertySignature(member)) add(member, member.name, 'property', statement.name.text);
        else if (ts.isGetAccessorDeclaration(member)) add(member, member.name, 'getter', statement.name.text);
        else if (ts.isSetAccessorDeclaration(member)) add(member, member.name, 'setter', statement.name.text);
      }
    } else if (ts.isTypeAliasDeclaration(statement)) add(statement, statement.name, 'type');
    else if (ts.isEnumDeclaration(statement)) add(statement, statement.name, 'enum');
    else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) add(declaration, declaration.name, 'variable');
    }
  }
  if (overflow) return undefined;
  const counts = new Map<string, number>();
  for (const declaration of declarations) counts.set(declaration.key, (counts.get(declaration.key) ?? 0) + 1);
  const lines: Array<Declaration | null | undefined> = [];
  for (const declaration of declarations) {
    for (let line = declaration.firstLine; line <= declaration.lastLine; line++) {
      const existing = lines[line];
      if (existing === null || counts.get(declaration.key)! > 1) { lines[line] = null; continue; }
      if (!existing) { lines[line] = declaration; continue; }
      // A member may replace its enclosing class or interface. Siblings sharing a line are ambiguous.
      if (declaration.start >= existing.start && declaration.end <= existing.end) lines[line] = declaration;
      else if (!(existing.start >= declaration.start && existing.end <= declaration.end)) lines[line] = null;
    }
  }
  return lines;
}

/**
 * Group existing patch indices by syntactic declaration for display only.
 * Ambiguous or unsupported hunks remain individually selectable. The patch is unchanged.
 */
export function groupSelectiveRecoveryHunksBySymbol(
  filePath: string, current: string, historical: string, plan: SelectiveRecoveryPlan,
): SelectiveRecoverySymbolGroup[] {
  const generic = (): SelectiveRecoverySymbolGroup[] => plan.hunks.map(hunk => ({
    label: `Lines ${hunk.oldStart}–${hunk.oldStart + Math.max(hunk.oldLines - 1, 0)}`,
    indices: [hunk.index],
  }));
  if (!SUPPORTED.test(path.extname(filePath)) || plan.hunks.length > 256 ||
    Buffer.byteLength(current) > MAX_SOURCE_BYTES || Buffer.byteLength(historical) > MAX_SOURCE_BYTES ||
    /\r(?!\n)|[\u2028\u2029]/.test(current) || /\r(?!\n)|[\u2028\u2029]/.test(historical)) return generic();
  try {
    if (plan.hunks.length !== plan.patch.hunks.length || plan.hunks.some((hunk, index) => hunk.index !== index) ||
      applySelectiveRecoveryHunks(current, plan, plan.hunks.map(hunk => hunk.index)) !== historical) return generic();
    const oldLines = declarationLines(filePath, current), newLines = declarationLines(filePath, historical);
    if (!oldLines || !newLines) return generic();
    const groups: SelectiveRecoverySymbolGroup[] = [];
    const bySymbol = new Map<string, SelectiveRecoverySymbolGroup>();
    const fallback = generic();
    for (let index = 0; index < plan.patch.hunks.length; index++) {
      const hunk = plan.patch.hunks[index]!;
      let oldLine = hunk.oldStart, newLine = hunk.newStart;
      let match: Declaration | undefined, ambiguous = false, changed = false;
      const consider = (declaration: Declaration | null | undefined): void => {
        changed = true;
        if (!declaration || match && match.key !== declaration.key) ambiguous = true;
        else if (declaration) match = declaration;
      };
      for (const line of hunk.lines) {
        if (line.startsWith('-')) { consider(oldLines[oldLine]); oldLine++; }
        else if (line.startsWith('+')) { consider(newLines[newLine]); newLine++; }
        else if (line.startsWith(' ')) { oldLine++; newLine++; }
        else if (!line.startsWith('\\')) ambiguous = true;
      }
      if (!changed || ambiguous || !match) { groups.push(fallback[index]!); continue; }
      const declaration = match as Declaration;
      let group = bySymbol.get(declaration.key);
      if (!group) {
        group = { label: declaration.label, symbol: declaration.label, indices: [] };
        bySymbol.set(declaration.key, group);
        groups.push(group);
      }
      group.indices.push(index);
    }
    return groups;
  } catch {
    return generic();
  }
}
