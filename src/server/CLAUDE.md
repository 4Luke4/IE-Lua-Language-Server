# CLAUDE.md — language server (`src/server/`)

Scoped notes for the server process. The root [`CLAUDE.md`](../../CLAUDE.md) still applies.

## Boundaries

- **Never import `vscode`** (here or in `src/shared/`): the server runs in a separate process where the
  module does not exist. ESLint enforces it.
- `server.ts`, `features/` and `settingsStore.ts` are the LSP-aware code (they import `vscode-languageserver`). Everything else (`syntax/`, `validation/`,
  `hover/`, `completion/`, `signatureHelp/`, `semanticTokens/`, `codeActions/`, `docComments/`, `formatting/`, `workspace/`)
  is pure, takes plain data (and an injected `fs` in `workspace/`) and is unit-tested directly.
- Parsing, indexing and diagnostics run here, never in the client. Honor `CancellationToken`s.

## LSP

- Packages: `vscode-languageserver` + `vscode-languageserver-textdocument`; keep the major version in
  sync with `vscode-languageclient`.
- **Only advertise capabilities that are actually implemented.**
- Server messages go through `l10n.ts` (tables in `l10n/server/`).
- A new feature is a handler in `features/` that delegates to a pure module, plus unit tests for that module.
- **Quick fixes** (`codeActions/`): offer one only when its remedy is stated by the format or the annotation
  reference, never as a guess. A fix that deletes text the user wrote is never `isPreferred` and never part of
  `source.fixAll.ieLua` (which runs on save) unless the text is provably redundant (`docFixes.ts`). Every set of
  edits needs its module's safety check (`applyChecked`) before it is offered.

## Engine facts

**Engine facts come from IESDP** (checked against the 2.6.6.0 and 2.7.3.0 executables), never from guesses:
[MENU format](https://gibberlings3.github.io/iesdp/file_formats/ie_formats/menu_v1.htm) (lexer, grammar,
which properties are Lua and the exact text compiled for them: see `validation/menu*.ts`) and
[Engine Lua globals](https://gibberlings3.github.io/iesdp/file_formats/ie_formats/lua_globals.htm). The engine's
Lua state opens only `_G`, `table`, `string`, `bit32`, `math` and `debug` and replaces `print`; `io`, `os` and
`package` (hence `require`) exist only as test-automation stubs. Hover/completion must not offer them.
