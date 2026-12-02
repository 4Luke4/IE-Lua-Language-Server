# CLAUDE.md — extension host (`src/client/`)

Scoped notes for code that runs inside VS Code. The root [`CLAUDE.md`](../../CLAUDE.md) still applies.

## Principles

1. **Lazy activation.** Rely on implicit activation from `contributes` (VS Code ≥ 1.74).
   Add explicit `activationEvents` only when needed (e.g. `onLanguage:<id>`, `workspaceContains:`).
   Never use `"*"`.
2. **Everything is disposable.** Every `register*`, event listener, watcher and client goes into
   `context.subscriptions`. `deactivate()` must return the `LanguageClient.stop()` promise.
3. **Thin commands.** Command handlers (one file per command in `commands/`) validate input, call a pure
   function, and report the result. Business logic lives in testable modules with no `vscode` dependency.
4. **Typed configuration.** Read settings only through `config.ts`. Never call
   `workspace.getConfiguration()` with string literals scattered across the codebase.
5. **Workspace-agnostic.** Support multi-root workspaces, untitled documents, and non-`file:` URIs
   (`vscode-remote:`, `vscode-vfs:`). Use `vscode.Uri` and `workspace.fs`, never raw `fs` paths.
6. **Respect the user.** No unsolicited notifications. Use the `LogOutputChannel` for logs, status bar or
   progress for long tasks, and `showErrorMessage` only for actionable errors.

## Conventions

- Command IDs: `ieLua.<verbCamelCase>`. Setting keys: `ieLua.<area>.<name>`. Renaming either is a
  **breaking change**: flag it to the user first.
- User-facing strings go through `vscode.l10n.t()`; contributed strings through `package.nls*.json`
  (`npm run check-l10n` verifies consistency).
- Transport to the server is IPC; the server module path is resolved with
  `context.asAbsolutePath('dist/server/server.js')`. Debug the server with `--inspect=6009`.
- New commands and settings need an integration test (see [`test/CLAUDE.md`](../../test/CLAUDE.md)) and the
  manifest rules in the root file (section 7).
