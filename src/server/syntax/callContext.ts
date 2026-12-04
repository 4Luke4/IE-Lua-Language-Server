// The call whose arguments the cursor is in, for signature help. Pure: no LSP
// or `vscode` imports.
//
// Like completion (completionContext.ts), the call comes from the tokens before
// the cursor, not from the syntax tree: while an argument is being typed
// (`f(a, `, or `f(a, )` with the editor's auto-closed bracket) the parser
// abandons the statement and the tree has no call.
//
// The tokens are read backwards from the cursor to the `(` that nothing closes:
// - Brackets and blocks (`function … end`, `do … end`, `if … end`, `repeat …
//   until`) that are already closed are skipped, so a callback's commas
//   (`F(function() local a, b = 1, 2 end, |`) are not arguments.
// - The commas at the level of that `(` count the argument the cursor is in.
// - A `{` or `[` that nothing closes is a table constructor or an index the
//   cursor is in: it is an argument of the call around it, so the commas
//   counted so far (the table's) are dropped.
// - A block that nothing closes (`F(function() x = 1, |`): the cursor is in
//   a function body, not in an argument: no call.
//
// The callee is the name chain before the `(`: `f(`, `a.b.f(`, `a.b:m(` or
// `("…"):m(`, with the same context as completion has for the name. Calls whose
// callee is anything else (`f()(`, `t[1](`) have none, nor have declarations
// (`function f(`), and the argument forms without brackets (`f"x"`, `f{…}`)
// have no commas to count.

import type { ParsedChunk, ParsedDocument } from './document.ts';
import { inComment, isKeyword, isSymbol, lexStart, memberContext, type CompletionContext } from './completionContext.ts';
import { lex, type Token } from './lexer.ts';

export interface CallSite {
  /** Index in `ParsedDocument.chunks` of the chunk the cursor is in. */
  readonly chunkIndex: number;
  /** What the callee is a name of, as for completion at its name. */
  readonly context: CompletionContext;
  /** The callee's name: `f`, `format` for `string.format(`, `m` for `a:m(`. */
  readonly name: string;
  /** Offset of the callee's name. */
  readonly nameStart: number;
  /** Offset of the `(`. */
  readonly open: number;
  /** Number of arguments before the one the cursor is in. */
  readonly argument: number;
  /** The chunk is an expression (a .menu value such as `enabled "…"`), not statements. */
  readonly expression: boolean;
}

const BLOCK_OPENERS: ReadonlySet<string> = new Set(['function', 'do', 'if', 'repeat']);
const BLOCK_CLOSERS: ReadonlySet<string> = new Set(['end', 'until']);

/** What a pending closer, read from the right, has to meet on its left. */
type Pending = ')' | ']' | '}' | 'block';

/**
 * The index of the `(` that nothing before the cursor closes, and the number of
 * commas at its level; `undefined` when the cursor is in no call's brackets.
 */
function enclosingOpen(tokens: readonly Token[]): { readonly index: number; readonly commas: number } | undefined {
  const pending: Pending[] = [];
  let commas = 0;
  for (let i = tokens.length - 1; i >= 0; i--) {
    const token = tokens[i];
    if (!token) continue;
    if (token.type === 'keyword') {
      if (BLOCK_CLOSERS.has(token.value)) {
        pending.push('block');
      } else if (BLOCK_OPENERS.has(token.value)) {
        if (pending.pop() !== 'block') return undefined;
      }
      continue;
    }
    if (token.type !== 'symbol') continue;
    switch (token.value) {
      case ')':
      case ']':
      case '}':
        pending.push(token.value);
        break;
      case ',':
        if (pending.length === 0) commas++;
        break;
      case '(':
      case '[':
      case '{': {
        if (pending.length > 0) {
          const closer = { '(': ')', '[': ']', '{': '}' }[token.value];
          if (pending.pop() !== closer) return undefined;
        } else if (token.value === '(') {
          return { index: i, commas };
        } else {
          // The table or index the cursor is in: its commas are not the call's.
          commas = 0;
        }
        break;
      }
      default:
        break;
    }
  }
  return undefined;
}

/** The callee before the `(` at `tokens[open]`, or `undefined` when it is not a name chain or the `(` opens a declaration's parameters. */
function calleeBefore(tokens: readonly Token[], open: number): { readonly context: CompletionContext; readonly name: Token } | undefined {
  const name = tokens[open - 1];
  if (name?.type !== 'name') return undefined;
  const before = tokens[open - 2];
  if (isSymbol(before, '.') || isSymbol(before, ':')) {
    const context = memberContext(tokens, open - 2);
    return context && { context, name };
  }
  // `function f(` and `local function f(` declare the function.
  if (isKeyword(before, 'function')) return undefined;
  return { context: { kind: 'variable' }, name };
}

/** The call the cursor at `offset` is in the arguments of, or `undefined`. `text` is the text `document` was parsed from. */
export function callSiteAt(document: ParsedDocument, text: string, offset: number): CallSite | undefined {
  const chunkIndex = document.chunks.findIndex(({ chunk }) => chunk.offset <= offset && offset <= chunk.offset + chunk.text.length);
  const parsed = document.chunks[chunkIndex];
  return parsed && siteFrom(parsed, chunkIndex, text, offset, lexStart(parsed, offset));
}

/** `callSiteAt` for the chunk `parsed`, lexing from `from` (exported for tests: from the chunk start, the result must be the same). */
export function siteFrom(parsed: ParsedChunk, chunkIndex: number, text: string, offset: number, from: number): CallSite | undefined {
  const { tokens, comments, errors } = lex(text, from, offset, parsed.tree.runtime);
  if (inComment(comments, errors, offset)) return undefined;
  tokens.pop(); // eof
  const found = enclosingOpen(tokens);
  if (!found) return undefined;
  const callee = calleeBefore(tokens, found.index);
  const open = tokens[found.index];
  if (!callee || !open) return undefined;
  return {
    chunkIndex,
    context: callee.context,
    name: callee.name.value,
    nameStart: callee.name.start,
    open: open.start,
    argument: found.commas,
    expression: parsed.chunk.kind === 'expression',
  };
}
