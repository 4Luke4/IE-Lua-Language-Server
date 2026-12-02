# CLAUDE.md — repository tooling (`scripts/`)

Scoped notes for build and maintenance scripts. The root [`CLAUDE.md`](../CLAUDE.md) still applies.

- Scripts are TypeScript `.mts` files run by Node's type stripping: no `vscode` imports, erasable syntax only.
- Generators (`lua-manual/`, `luajit-manual/`, `eeex-docs/`) write committed data under `data/`. Never edit
  that data by hand; rerun the generator. CI runs `lua-manual` and `luajit-manual` with `--check` and fails
  on drift; `eeex-docs/` is refreshed by the weekly sync workflows, which open pull requests.
- `release/` computes the version and keeps `VERSION`, `package.json`, `CHANGELOG.md` and
  `docs/CHANGELOG.vsix.md` in sync (see CONTRIBUTING.md › Releases).
- Failures must say what failed and how to fix it. Under CI print `::error title=…::<message>` (with
  `file=` when known) instead of a bare non-zero exit.
