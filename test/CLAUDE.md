# CLAUDE.md — tests (`test/`)

Scoped notes for tests. The root [`CLAUDE.md`](../CLAUDE.md) still applies.

## Unit tests (`test/unit/`, `npm run test:unit`)

- Plain Node with Mocha; **never import `vscode`**.
- Target pure logic: parsers, analyzers, formatters, configuration normalization.
- Fast and deterministic: no network, no real timers, no reliance on test order.

## Integration tests (`test/integration/`, `npm test`)

- Run inside VS Code through `@vscode/test-cli` (configuration: `.vscode-test.mjs`), in the minimum
  supported version and current stable. On Linux without a display: `xvfb-run -a npm test`.
- Open fixtures from `test/fixtures/` and never depend on the developer's own workspace or settings.
- Await activation explicitly (`activateExtension()` in `test/integration/helpers.ts`).
- For LSP features wait for a concrete signal (diagnostics changed, provider returned), not a fixed sleep.
- Clean up: close editors and restore any settings changed during the test.

## Fixtures

`test/fixtures/workspace/` holds **original** files only. Never copy game files into the repository.
