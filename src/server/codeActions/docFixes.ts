// Quick fixes for the `---@param` problems of LuaCATS doc comments. Pure: no LSP
// or `vscode` imports.
//
// The annotation reference (https://luals.github.io/wiki/annotations/) gives no
// remedy for a mistaken tag, so each fix is the plain removal of the tag, and
// only where that loses nothing that is not stated elsewhere:
//
// | Code                  | Fix                                | Preferred, and in fix-all             |
// | --------------------- | ---------------------------------- | ------------------------------------- |
// | `doc-param-duplicate` | remove the second and later tag    | only if it repeats the first exactly, with no `---|` lines of its own |
// | `doc-param-unknown`   | remove the tag naming no parameter | never                                 |
//
// - A repeated tag is ignored by hover and completion (the first one is used), so removing a
//   copy of it changes no documentation. A copy that differs (another type or description)
//   is user text that would be lost: it is offered, but not preferred and not in
//   `source.fixAll.ieLua`, so that `editor.codeActionsOnSave` never deletes it.
// - An unknown parameter is usually a typo or a parameter not yet added to the signature, so
//   the right repair (rename the tag, or add the parameter) is a guess. Removal is offered
//   on request only, never preferred and never in fix-all. Renaming to a similar name is not
//   offered for the same reason. When the name occurs more than once, removing one tag
//   would only make the next one unknown, so no fix is offered until the copies are removed.
// - Malformed tags (`doc-tag-malformed`) have no fix: a type or a name would have to be invented.
//
// A tag is one line. Removing it removes that line, with the `---|` lines that continue its
// values (parse.ts); other `---` lines are the block's description, not the tag's, and stay.
// Every set of edits is checked before it is offered (`applyChecked`): the edited text is
// parsed again, its doc problems must be exactly those the edits do not touch, and every doc
// block must be the same minus the removed tags.

import { documentDocs, type DocBlock } from '../docComments/attach.ts';
import { checkDocComments } from '../docComments/check.ts';
import type { DocParam } from '../docComments/parse.ts';
import type { Messages } from '../l10n.ts';
import { parseDocument, type ParsedDocument } from '../syntax/document.ts';
import { DiagnosticCode, type Problem } from '../validation/types.ts';
import { applyChanges, combineChanges, overlaps, shifted, type TextChange } from './textChanges.ts';

/** The diagnostic codes of this module's fixes. */
export const DOC_FIXABLE_CODES = [DiagnosticCode.DocParamDuplicate, DiagnosticCode.DocParamUnknown] as const;
export type DocFixableCode = (typeof DOC_FIXABLE_CODES)[number];

/** What a fix does, for its title. */
export type DocFixAction = 'removeDuplicateParam' | 'removeUnknownParam';

export interface DocFix {
  /** The problem it fixes, with the range its diagnostic has. */
  readonly problem: Problem & { readonly code: DocFixableCode };
  readonly action: DocFixAction;
  readonly change: TextChange;
  /** Offered as the preferred fix of its diagnostic. */
  readonly preferred: boolean;
  /** Part of `source.fixAll.ieLua`. */
  readonly inFixAll: boolean;
  /** The removed tag, and how many lines the change removes. */
  readonly tag: DocParam;
  readonly block: DocBlock;
  readonly lines: number;
}

export interface DocFixAnalysis {
  /** The doc-comment problems of the document, as the diagnostics publish them. */
  readonly problems: readonly Problem[];
  readonly fixes: readonly DocFix[];
}

const isBreak = (c: string | undefined): boolean => c === '\n' || c === '\r';

/** The end of the line break at `i` (`\r\n`, `\n`, `\r`), or `i` when there is none. */
function afterBreak(text: string, i: number): number {
  if (text[i] === '\r' && text[i + 1] === '\n') return i + 2;
  return isBreak(text[i]) ? i + 1 : i;
}

/** The end of the line's text that contains `i`. */
function contentEnd(text: string, i: number): number {
  while (i < text.length && !isBreak(text[i])) i++;
  return i;
}

/**
 * The change that removes the `---@param` line containing offset `at`, and the `---|` lines
 * right after it, all within `block`; `undefined` when the text is not that. A last line without a line break
 * is emptied.
 */
function removeTag(text: string, block: DocBlock, at: number): { readonly change: TextChange; readonly lines: number } | undefined {
  let lineStart = at;
  while (lineStart > 0 && !isBreak(text[lineStart - 1])) lineStart--;
  let indent = lineStart;
  while (/[ \t\v\f]/.test(text[indent] ?? '')) indent++;
  if (!text.startsWith('---@param', indent) || indent < block.start) return undefined;
  let end: number;
  let lines = 0;
  for (let next = lineStart; ; ) {
    const content = contentEnd(text, next);
    if (content > block.end) return undefined;
    lines++;
    end = afterBreak(text, content);
    // The last line of the file has no line break to remove: it is emptied.
    if (end === content) break;
    let continuation = end;
    while (/[ \t\v\f]/.test(text[continuation] ?? '')) continuation++;
    if (!text.startsWith('---|', continuation) || continuation >= block.end) break;
    next = end;
  }
  return { change: { start: lineStart, end, newText: '' }, lines };
}

/**
 * The doc problems of `document` and the fix of each `doc-param-duplicate` and
 * `doc-param-unknown` that has one (see the table above).
 */
export function analyzeDocFixes(document: ParsedDocument, messages: Messages): DocFixAnalysis {
  const problems = checkDocComments(document, messages);
  const { blocks } = documentDocs(document);
  const fixes: DocFix[] = [];
  for (const problem of problems) {
    if (problem.code !== DiagnosticCode.DocParamDuplicate && problem.code !== DiagnosticCode.DocParamUnknown) continue;
    const block = blocks.find((candidate) => candidate.start <= problem.start && problem.end <= candidate.end);
    const tag = block?.doc.params.find((param) => param.nameSpan.start === problem.start && param.nameSpan.end === problem.end);
    if (!block || !tag) continue;
    const sameName = block.doc.params.filter((param) => param.name === tag.name);
    if (problem.code === DiagnosticCode.DocParamUnknown && sameName.length > 1) continue;
    const removal = removeTag(document.text, block, problem.start);
    if (!removal) continue;
    const first = sameName[0];
    // The `---|` lines that go with the tag are text too: a copy that has some is never provably redundant.
    const identical = first !== undefined && first.type === tag.type && first.optional === tag.optional && first.description === tag.description && removal.lines === 1;
    const duplicate = problem.code === DiagnosticCode.DocParamDuplicate;
    fixes.push({
      problem: { ...problem, code: problem.code },
      action: duplicate ? 'removeDuplicateParam' : 'removeUnknownParam',
      change: removal.change,
      preferred: duplicate && identical,
      inFixAll: duplicate && identical,
      tag,
      block,
      lines: removal.lines,
    });
  }
  return { problems, fixes };
}

function sameProblem(a: Problem, b: Problem): boolean {
  return a.start === b.start && a.end === b.end && a.code === b.code && a.message === b.message && a.severity === b.severity;
}

function lineCount(text: string, block: Pick<DocBlock, 'start' | 'end'>): number {
  return text.slice(block.start, block.end).split(/\r\n|\n|\r/).length;
}

/** What a doc block says and documents, without offsets, with the tags in `dropped` and `lines` removed. */
function shape(document: ParsedDocument, block: DocBlock, dropped: ReadonlySet<DocParam>, removedLines: number): string | undefined {
  const lines = lineCount(document.text, block) - removedLines;
  if (lines <= 0) return undefined;
  const { doc } = block;
  return JSON.stringify({
    lines,
    description: doc.description,
    className: doc.className,
    tags: doc.tags
      .filter((tag) => tag.tag !== 'param' || !dropped.has(tag.param))
      .map((tag) => (tag.tag === 'param' ? { ...tag, param: { ...tag.param, nameSpan: undefined } } : tag)),
    malformed: doc.malformed.map(({ tag, reason }) => ({ tag, reason })),
    statement: block.statement?.kind,
    func: block.func ? { parameters: block.func.parameters.map((parameter) => parameter.name), vararg: block.func.isVararg } : undefined,
    method: block.method,
  });
}

/**
 * The changes of `fixes` (`combineChanges`), when they are safe, as `applyChecked` of the
 * .menu fixes: after the edits, the document has exactly the doc problems of the original that
 * no fix touches (at their shifted offsets), and every doc block is what it was, minus the
 * removed tags and the lines that went with them. `undefined` otherwise, or when there is nothing to change.
 */
export function applyChecked(document: ParsedDocument, analysis: DocFixAnalysis, fixes: readonly DocFix[], messages: Messages): TextChange[] | undefined {
  const changes = combineChanges(fixes);
  if (changes.length === 0 || changes.length !== new Set(fixes.map((fix) => fix.change)).size) return undefined;
  // Only whole `---@param` and `---|` lines go: never code, nor part of a line.
  const wholeLines = changes.every(({ start, end, newText }) => {
    const removed = document.text.slice(start, end).split(/\r\n|\n|\r/);
    if (removed.at(-1) === '') removed.pop();
    return newText === '' && removed.length > 0 && removed.every((line, index) => (index === 0 ? /^[ \t\v\f]*---@param[ \t]/ : /^[ \t\v\f]*---\|/).test(line));
  });
  if (!wholeLines) return undefined;
  const edited = parseDocument(applyChanges(document.text, changes), document.kind, document.runtime);
  const touched = changes.map((change) => ({ start: change.start, end: Math.max(change.end, change.start + 1) }));
  const expected = analysis.problems
    .filter((problem) => !touched.some((range) => overlaps(range, { start: problem.start, end: Math.max(problem.end, problem.start + 1) })))
    .map((problem) => ({ ...problem, start: shifted(problem.start, changes), end: shifted(problem.end, changes) }));
  const actual = checkDocComments(edited, messages);
  const sameProblems =
    actual.length === expected.length &&
    actual.every((problem, index) => {
      const wanted = expected[index];
      return wanted !== undefined && sameProblem(problem, wanted);
    });
  if (!sameProblems) return undefined;

  const dropped = new Set(fixes.map((fix) => fix.tag));
  const before = documentDocs(document).blocks.flatMap((block) => {
    const removedLines = fixes.filter((fix) => fix.block === block).reduce((sum, fix) => sum + fix.lines, 0);
    const described = shape(document, block, dropped, removedLines);
    return described === undefined ? [] : [described];
  });
  const after = documentDocs(edited).blocks.map((block) => shape(edited, block, new Set(), 0));
  return before.length === after.length && before.every((described, index) => described === after[index]) ? changes : undefined;
}
