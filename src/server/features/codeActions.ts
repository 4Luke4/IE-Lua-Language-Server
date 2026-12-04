import type { CodeAction, CodeActionClientCapabilities, CodeActionParams, Connection, Diagnostic, Range, TextDocuments } from 'vscode-languageserver/node';
import { CodeActionKind } from 'vscode-languageserver/node';
import type { TextDocument } from 'vscode-languageserver-textdocument';
import { DIAGNOSTIC_SOURCE, FIX_ALL_KIND } from '../../shared/protocol.ts';
import { analyzeDocFixes, applyChecked as applyDocChecked, type DocFix, type DocFixAction } from '../codeActions/docFixes.ts';
import { analyzeMenu, applyChecked, type FixAction, type MenuFix, type MenuFixAnalysis } from '../codeActions/quickFixes.ts';
import { combineChanges, type TextChange } from '../codeActions/textChanges.ts';
import type { Messages, MessageKey } from '../l10n.ts';
import type { ParsedDocument } from '../syntax/document.ts';
import { documentKind } from '../validation/validateText.ts';
import { toWorkspaceEdit } from './rename.ts';

export interface CodeActionDeps {
  readonly messages: Messages;
  /** `workspace.workspaceEdit.documentChanges` of the client: send versioned edits. */
  readonly documentChanges: boolean;
  /** The parse of the document, for the doc-comment fixes (for the runtime `ieLua.runtime.lua` of its resource). */
  readonly parsed: (document: TextDocument) => Promise<ParsedDocument>;
}

/** The kinds this server returns, as advertised in `codeActionProvider.codeActionKinds`. */
export const CODE_ACTION_KINDS = [CodeActionKind.QuickFix, FIX_ALL_KIND] as const;

/**
 * Whether the client accepts `CodeAction` literals. Without them a server can
 * only return `Command`s, which this server does not implement, so the
 * capability is not advertised.
 */
export function supportsCodeActionLiterals(literalSupport: CodeActionClientCapabilities['codeActionLiteralSupport']): boolean {
  return literalSupport !== undefined;
}

/**
 * Whether actions of `kind` are wanted. LSP: `only` filters by kind, and a
 * requested kind includes its sub-kinds (`source` includes `source.fixAll.ieLua`).
 * Without `only`, quick fixes are returned and source actions are not: clients
 * ask for source actions by kind (`editor.codeActionsOnSave`, *Source Action…*).
 */
export function wanted(kind: string, only: readonly string[] | undefined): boolean {
  if (only === undefined) return kind === CodeActionKind.QuickFix;
  return only.some((requested) => kind === requested || kind.startsWith(`${requested}.`));
}

const TITLE_KEYS = {
  quote: 'codeAction.quote',
  insertSpace: 'codeAction.insertSpace',
  removeDuplicateParam: 'codeAction.removeDuplicateParam',
  removeUnknownParam: 'codeAction.removeUnknownParam',
} as const satisfies Readonly<Record<FixAction | DocFixAction, MessageKey>>;

/** A fix of either kind, as the request handling sees it. */
interface Candidate {
  readonly code: string;
  readonly start: number;
  readonly end: number;
  readonly title: MessageKey;
  readonly preferred: boolean;
  readonly inFixAll: boolean;
  readonly change: TextChange;
  readonly family: Family;
  /** The fix in its module's terms, for that module's safety check. */
  readonly fix: MenuFix | DocFix;
}

/** The fixes of one module, and its safety check for a set of them. */
interface Family {
  check(fixes: readonly Candidate[]): TextChange[] | undefined;
}

/**
 * Resolves `true` when the request should stop. Called between the diagnostics
 * of a request, each of which lexes the document again for its safety check.
 */
export type Pause = () => Promise<boolean>;

/**
 * The code actions for a document, or a reason they were refused, for the log.
 *
 * - A quick fix for each diagnostic of `context.diagnostics` from this server
 *   whose code has a fix and whose problem is still in the current text, at
 *   exactly that range: a diagnostic of an older version (published on save,
 *   before later edits) gets none rather than an edit at the wrong place. The
 *   fix is the preferred one unless it deletes text the user wrote that is not
 *   redundant (docFixes.ts).
 * - With it, when the current text has more than one problem of that code, a
 *   quick fix for all of them.
 * - `source.fixAll.ieLua`: every problem of the current text whose fix is
 *   marked for it, whether or not its diagnostics were published
 *   (`ieLua.validate.mode` `manual`).
 *
 * The fixes are the .menu fixes (quickFixes.ts, for .menu files) and the doc-comment
 * fixes (docFixes.ts, for every file). Every set of changes passes the safety check of
 * its module first, which parses the edited document: `pause` is awaited before each
 * further diagnostic, so that a request for a selection with many diagnostics can be
 * cancelled. `undefined` when `pause` stopped the request.
 */
export async function codeActions(
  document: TextDocument,
  params: Pick<CodeActionParams, 'context'>,
  deps: CodeActionDeps,
  pause: Pause = () => Promise.resolve(false),
): Promise<{ actions: CodeAction[]; refused: string[] } | undefined> {
  const actions: CodeAction[] = [];
  const refused: string[] = [];
  const { only } = params.context;
  const quickFixes = wanted(CodeActionKind.QuickFix, only);
  const fixAll = wanted(FIX_ALL_KIND, only);
  if (!quickFixes && !fixAll) return { actions, refused };

  const text = document.getText();
  const candidates: Candidate[] = [];
  if (documentKind(document.uri, document.languageId) === 'menu') {
    const analysis: MenuFixAnalysis = analyzeMenu(text, deps.messages);
    const family: Family = {
      check: (selected) =>
        applyChecked(
          text,
          analysis,
          selected.map(({ fix }) => fix as MenuFix),
          deps.messages,
        ),
    };
    for (const fix of analysis.fixes) {
      candidates.push({ code: fix.problem.code, start: fix.problem.start, end: fix.problem.end, title: TITLE_KEYS[fix.action], preferred: true, inFixAll: true, change: fix.change, family, fix });
    }
  }
  const parsed = await deps.parsed(document);
  if (parsed.text !== text) return { actions, refused }; // the document changed meanwhile
  const docAnalysis = analyzeDocFixes(parsed, deps.messages);
  const docFamily: Family = {
    check: (selected) =>
      applyDocChecked(
        parsed,
        docAnalysis,
        selected.map(({ fix }) => fix as DocFix),
        deps.messages,
      ),
  };
  for (const fix of docAnalysis.fixes) {
    candidates.push({ code: fix.problem.code, start: fix.problem.start, end: fix.problem.end, title: TITLE_KEYS[fix.action], preferred: fix.preferred, inFixAll: fix.inFixAll, change: fix.change, family: docFamily, fix });
  }
  if (candidates.length === 0) return { actions, refused };

  const rangeOf = (start: number, end: number): Range => ({ start: document.positionAt(start), end: document.positionAt(end) });
  const edit = (changes: TextChange[]) =>
    toWorkspaceEdit(
      document,
      changes.map(({ start, end, newText }) => ({ range: rangeOf(start, end), newText })),
      deps.documentChanges,
    );
  /** The changes of `selected`, each family's own checked, or `undefined` (and a reason logged) when one refuses. */
  const checked = (selected: readonly Candidate[], what: string): TextChange[] | undefined => {
    const merged: TextChange[] = [];
    for (const family of new Set(selected.map((candidate) => candidate.family))) {
      const changes = family.check(selected.filter((candidate) => candidate.family === family));
      if (!changes) {
        refused.push(what);
        return undefined;
      }
      merged.push(...changes);
    }
    const all = combineChanges(merged.map((change) => ({ change })));
    if (all.length !== merged.length) {
      refused.push(what);
      return undefined;
    }
    return all;
  };

  if (quickFixes) {
    /** The fixes by code and problem offsets, the identity of a diagnostic. */
    const byProblem = new Map(candidates.map((candidate) => [problemKey(candidate.code, candidate.start, candidate.end), candidate]));
    /** The fixes of each code, for its "fix all" action. */
    const byCode = new Map<string, Candidate[]>();
    for (const candidate of candidates) {
      const group = byCode.get(candidate.code);
      if (group) group.push(candidate);
      else byCode.set(candidate.code, [candidate]);
    }
    /** Codes whose "fix all" action was already added. */
    const allOffered = new Set<string>();
    let first = true;
    for (const diagnostic of params.context.diagnostics) {
      if (diagnostic.source !== DIAGNOSTIC_SOURCE || typeof diagnostic.code !== 'string') continue;
      const candidate = byProblem.get(problemKey(diagnostic.code, ...offsetsOf(document, diagnostic.range)));
      if (!candidate) continue;
      if (!first && (await pause())) return undefined;
      first = false;
      const changes = checked([candidate], `the ${candidate.code} fix at offset ${String(candidate.start)}`);
      if (changes) {
        actions.push({
          title: deps.messages.t(candidate.title),
          kind: CodeActionKind.QuickFix,
          diagnostics: [diagnostic],
          ...(candidate.preferred ? { isPreferred: true } : {}),
          edit: edit(changes),
        });
      }
      const sameCode = byCode.get(candidate.code) ?? [];
      if (sameCode.length > 1 && !allOffered.has(candidate.code)) {
        allOffered.add(candidate.code);
        const all = checked(sameCode, `the fixes of every ${candidate.code} problem`);
        if (all) {
          const diagnostics: Diagnostic[] = params.context.diagnostics.filter(
            (other) => other.source === DIAGNOSTIC_SOURCE && other.code === candidate.code,
          );
          actions.push({
            title: deps.messages.t('codeAction.fixAllOfCode', candidate.code),
            kind: CodeActionKind.QuickFix,
            diagnostics,
            edit: edit(all),
          });
        }
      }
    }
  }

  const safeForFixAll = candidates.filter((candidate) => candidate.inFixAll);
  if (fixAll && safeForFixAll.length > 0) {
    const changes = checked(safeForFixAll, 'the fixes of every fixable problem');
    if (changes) {
      actions.push({ title: deps.messages.t('codeAction.fixAll'), kind: FIX_ALL_KIND, edit: edit(changes) });
    }
  }
  return { actions, refused };
}

function problemKey(code: string, start: number, end: number): string {
  return `${code}:${String(start)}:${String(end)}`;
}

/**
 * The offsets of a diagnostic's range, or `[-1, -1]` (matching no problem) when
 * the range is not a range of the current text, such as positions past the end
 * of a line, which `offsetAt` would clamp.
 */
function offsetsOf(document: TextDocument, range: Range): [number, number] {
  const start = document.offsetAt(range.start);
  const end = document.offsetAt(range.end);
  const exact = (offset: number, position: Range['start']) => {
    const back = document.positionAt(offset);
    return back.line === position.line && back.character === position.character;
  };
  return exact(start, range.start) && exact(end, range.end) ? [start, end] : [-1, -1];
}

/** `textDocument/codeAction` (see `codeActions`). */
export function register(connection: Connection, documents: TextDocuments<TextDocument>, deps: CodeActionDeps): void {
  connection.onCodeAction(async (params, token): Promise<CodeAction[] | null> => {
    try {
      const document = documents.get(params.textDocument.uri);
      if (!document || token.isCancellationRequested) {
        return null;
      }
      // Between diagnostics, let the cancellation (and edits) arrive. `TextDocuments`
      // updates a document in place, so an edit meanwhile shows as a new version, and
      // the actions computed for the old text are dropped.
      const { version } = document;
      const stale = (): boolean => token.isCancellationRequested || documents.get(document.uri)?.version !== version;
      const pause: Pause = () =>
        new Promise((resolve) => {
          setImmediate(() => {
            resolve(stale());
          });
        });
      const result = await codeActions(document, params, deps, pause);
      if (!result || stale()) {
        return null;
      }
      const { actions, refused } = result;
      for (const what of refused) {
        connection.console.error(`Code actions for ${params.textDocument.uri}: ${what} would change problems it does not fix; not offered.`);
      }
      return actions;
    } catch (error) {
      connection.console.error(`Code actions for ${params.textDocument.uri} failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
      return null;
    }
  });
}
