# Contributing

Thanks for helping! This document covers the development setup, the checks every change must pass,
and how releases work. By contributing you agree to the terms in [LICENSE.md](LICENSE.md) §5.

## Setup

The supported toolchain is the [Nix](https://nixos.org/download/) dev shell in [`flake.nix`](flake.nix)
(pinned by `flake.lock`): Node.js 24, git, hk, pkl, actionlint, nixfmt and, on Linux, `xvfb-run`. CI runs
every job in the same shell, so a check that passes there passes in CI. You need Nix with the `nix-command`
and `flakes` experimental features enabled, git 2.54 or later is recommended, and VS Code 1.91 or later.

```sh
git clone https://github.com/4Luke4/IE-Lua-Language-Server.git
cd IE-Lua-Language-Server
nix develop            # enters the shell and installs the git hooks (see below)
npm ci
git config commit.template .gitmessage
```

Start VS Code from inside the shell too (`nix develop -c code .`), so that **Run Extension** (F5), the
`watch` task and the integration tests find `node` and `npm`.

Prefer not to type `nix develop` each time? With [direnv](https://direnv.net/), put `use flake` in a local
`.envrc` (it is git-ignored). Run `git commit` from inside the shell (or with direnv): the hooks call
the project's tools (`node`, `npx`, `nixfmt`) from the shell's `PATH`.

| Shell | Use |
| --- | --- |
| `nix develop` | Everything, including hk, pkl, actionlint and nixfmt |
| `nix develop .#native` | Same plus a C compiler, for `npm run luajit-differential` |
| `nix develop .#ci`, `.#ci-native` | What CI jobs without linters use |

Without Nix you need Node.js 24 (see `.nvmrc`), npm, git, GNU make, and the tools above on your `PATH`, and you
install the hooks yourself (`hk install`). Nix is what CI verifies.

### GitHub Codespaces

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/4Luke4/IE-Lua-Language-Server)

[`.devcontainer/`](.devcontainer/devcontainer.json) describes a ready-to-go cloud environment (it also works
with the Dev Containers extension and any other tool that implements the
[Dev Container specification](https://containers.dev/)). It contains the same toolchain as CI, because it
runs the Nix dev shell of `flake.nix` (pinned by `flake.lock`), and needs no setup of your own:

- Creating the container (`on-create.sh`) installs Nix, direnv and the system libraries Electron needs, builds
  the dev shell (which installs the git hooks) and runs `npm ci`. The first creation takes several minutes.
- `post-create.sh` writes the git-ignored `.envrc` (`use flake`), so terminals and the editor (through the
  direnv extension) run inside the dev shell: `npm run check-types`, **Run Extension** (F5), the `watch` task
  and `hk check --all` work as described above. Approve the direnv prompt once if the extension asks.
- Integration tests: `xvfb-run -a npm test` (or `npm test` in the Testing view). They download VS Code into
  `.vscode-test/` on first use.

The container asks for 4 CPUs, 8 GB of memory and 32 GB of storage. Codespaces prebuilds, which would
run `on-create.sh` ahead of time, are a repository setting (maintainers: *Settings > Codespaces*), not a file.
Bump the pinned base image in `devcontainer.json` by hand; the Nix feature comes with Dependabot's pull requests
(the `devcontainers` ecosystem updates Features only); the Nix packages move with `nix flake update`.

> [!NOTE]
> The dev container was written without access to a container runtime, so it is validated statically only:
> the pinned image tag and Nix feature version exist in their registries, and the Electron libraries were
> taken from the `readelf -d` output of the VS Code binaries. Creating a Codespace and running
> `xvfb-run -a npm test` in it has not been tried yet; report anything that does not work.

### Git hooks

[hk](https://hk.jdx.dev) runs the steps in [`hk.pkl`](hk.pkl). `nix develop` installs the hooks on entry
(never in CI):

| Hook | Steps |
| --- | --- |
| `pre-commit` | eslint, tsc, actionlint, nixfmt, `CLAUDE.md` index check |
| `commit-msg` | commitlint (Conventional Commits) |
| `pre-push` | `npm run test:unit` |

Run the read-only checks on the whole repository with `hk check --all`, and apply fixes with `hk fix --all`.
CI runs the same `hk check` (minus eslint and tsc, which have their own steps with annotations). To bypass the
hooks once, use `HK=0 git commit` (CI still checks everything).

After a change to `flake.nix`, run `nix flake check --all-systems`. Update the pinned toolchain with
`nix flake update`, and keep the hk version in the `hk.pkl` package URLs equal to the one in
`nix develop -c hk --version`.

npm may report that `esbuild` and `@vscode/vsce-sign` have install scripts that were not run. Neither
is needed: esbuild works from its platform package, and vsce-sign is only used for Marketplace
signing, which this project never does. Leave them unapproved.

`package.json` `overrides` forces three dev-tool dependencies, in the whole tree, whose dependents still ask for
vulnerable releases:

- `serialize-javascript` ^7.1.3, because the mocha 11 inside `@vscode/test-cli` still asks for the
  vulnerable 6.x (GHSA-5c6j-r48x-rmvq, GHSA-qj8w-gfj5-8c6v, GHSA-m5mm-p8h7-m29v).
- `minimatch` ^11.0.9 (GHSA-c859-jr93-m5j4, GHSA-g3hv-75wg-m249: every release from 7.4.0 to 11.0.7 is
  affected, so no 9.x or 10.x line is safe). `vscode-languageclient` 12 already requires it; `@vscode/vsce`,
  `mocha`, `test-exclude`, `eslint` and `glob` ask for older ones.
- `glob` ^14.0.6 (GHSA-qxr8-q827-836c: 13.0.5 to 14.0.5 are affected). It is forced everywhere, not only
  where 13.x was installed, because glob 10 does not work with minimatch 11 (`@vscode/l10n-dev export`
  then finds no files, which `npm run check-l10n` reports).

The overrides are flat on purpose: npm kept a stale nested `serialize-javascript` 6.x in the lockfile when
nested and flat overrides were mixed.

Remove an override once its dependents ask for a patched release on their own (for `serialize-javascript`:
once `@vscode/test-cli` depends on mocha 12 or later). After changing any
override, check that no vulnerable copy is left in `package-lock.json` (`npm audit`, plus
`npm ls minimatch glob`) and run `npm run test:unit`, `npm run check-l10n` and `npm test`.

Press <kbd>F5</kbd> in VS Code (**Run Extension**) to start an Extension Development Host with
`test/fixtures/workspace` open. **Extension + Language Server** also attaches the debugger to the
server (port 6009).

## Layout

| Path | Contents |
| --- | --- |
| `src/client/` | VS Code extension host code: activation, command, settings, language client |
| `src/server/` | Language server (separate Node process; no `vscode` import) |
| `src/server/validation/` | Pure validation logic, unit-tested without LSP or VS Code |
| `src/server/hover/` | What a hover describes and its text: library knowledge per runtime, what a method call's receiver provably is (`receiver.ts`), rendering (pure; library data from `data/lua52/`, `data/luajit/` and `data/eeex/`) |
| `src/server/completion/` | What completion offers at the cursor (pure; reuses the hover's knowledge and text) |
| `src/server/signatureHelp/` | The signature of the function a call names and the active parameter (pure; found like completion finds a name, so it is what hover describes) |
| `src/server/semanticTokens/` | What each name is, for semantic highlighting (pure; follows the hover's rules) |
| `src/server/docComments/` | LuaCATS doc comments: parsing, what each block documents, rendering and problems (pure) |
| `src/server/codeActions/` | Quick fixes for `.menu` and doc-comment diagnostics (pure; every set of edits re-parsed and checked) |
| `src/server/formatting/` | Layout-preserving formatting edits for Lua (pure; every result re-lexed and checked) |
| `src/server/syntax/` | Error-tolerant Lua 5.2 parser, scope analysis, document symbols and folding (pure; checked against the official compiler by `test/unit/server/syntax/differential.test.ts`) |
| `src/server/workspace/` | Index of the workspace's Lua and `.menu` files, and `files.exclude` matching as VS Code applies it (file system injected, unit-tested with an in-memory one) |
| `src/shared/` | Types and constants used by both sides |
| `third_party/lua52/` | Reproducible build of the official Lua 5.2.4 compiler to WebAssembly |
| `data/eeex/` | Generated EEex documentation index (names and links) |
| `data/lua52/` | Lua 5.2 library reference generated from the official manual (see below) |
| `data/luajit/` | LuaJIT library reference generated from LuaJIT's documentation and the sources EEex builds (see below) |
| `l10n/server/` | The language server's own messages, per locale |
| `scripts/` | Repository tooling (TypeScript run directly by Node.js) |
| `test/unit/`, `test/integration/` | Mocha unit tests; VS Code integration tests |
| `docs/editors/` | Setup guides for other editors |

See [`CLAUDE.md`](CLAUDE.md) for the architecture rules.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run compile` / `npm run watch` | Development build of both bundles |
| `npm run check-types` | TypeScript type-check (esbuild does **not** type-check) |
| `npm run lint` | ESLint, zero warnings allowed |
| `npm run test:unit` | Unit tests (plain Node.js) |
| `npm test` | Integration tests in VS Code 1.91.0 and current stable (on Linux without a display: `xvfb-run -a npm test`) |
| `npm run check-l10n` | Localization consistency check |
| `npm run check-claude-index` | Every `CLAUDE.md` is linked from the index in the root `CLAUDE.md` |
| `npm run package` | Production bundle |
| `npm run notices` | Regenerate `THIRD_PARTY_NOTICES.md` (after `npm run package`) |
| `npm run build:wasm` | Rebuild the Lua 5.2 WebAssembly module (needs Emscripten, see below) |
| `npm run build:wasm:luajit` | Rebuild the LuaJIT WebAssembly module (needs Emscripten and git, see below) |
| `npm run luajit-differential` | Compare the LuaJIT module with a native x64 LuaJIT (needs git, make and a C compiler) |
| `npm run lua-manual` | Regenerate `data/lua52/manual.json` from the official Lua 5.2 manual (see below) |
| `npm run luajit-manual` | Regenerate `data/luajit/manual.json` from the LuaJIT documentation (see below) |

**Definition of done:** `check-types`, `lint` and `test:unit` pass. Run `npm test` too when you
touch activation, commands, settings or the language client/server wiring.

## Commit messages

Commits and pull request titles follow [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/)
(template: [`.gitmessage`](.gitmessage); rules: [`commitlint.config.mjs`](commitlint.config.mjs)).
CI rejects anything else, except Dependabot pull requests. Pull requests are squash-merged, so the
**title** becomes the commit on `main`, and its type decides the next version:

| Type | Version bump |
| --- | --- |
| `feat` | minor |
| `fix`, `perf`, `revert` | patch |
| `!` after the type, or a `BREAKING CHANGE:` footer | major (minor while the major is 0) |
| `docs`, `style`, `refactor`, `test`, `build`, `ci`, `chore` | none on their own |

## Changelogs

Add user-visible changes under `## [Unreleased]` in **both** files, following
[Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/):

- [`CHANGELOG.md`](CHANGELOG.md): detailed, for developers (shown on GitHub).
- [`docs/CHANGELOG.vsix.md`](docs/CHANGELOG.vsix.md): short and plain-language, shipped inside the
  VSIX and shown on the extension's *Changelog* tab in VS Code.

The VSIX changelog is English only: VS Code shows a single changelog file per extension and has no
mechanism for localized changelogs.

## Localization

The extension is translated into the 14 display languages VS Code offers
([list](https://code.visualstudio.com/docs/configure/locales#_available-locales)).

- Manifest strings: `package.nls.json` (English) and `package.nls.<locale>.json`.
- Runtime strings: `vscode.l10n.t('…')` in `src/client/`. After adding or changing one, run
  `npx @vscode/l10n-dev export --outDir l10n src/client` and update every `l10n/bundle.l10n.<locale>.json`.
- Language server strings: `messages.t('key', …)` in `src/server/` (`src/server/l10n.ts`), with the
  English text in `l10n/server/messages.json` and one `l10n/server/messages.<locale>.json` per
  locale. The server picks the table from the client's `locale`, so they work in every editor.
- Keep code spans, setting links (`` `#ieLua.validate.mode#` ``) and `{0}` placeholders unchanged, and
  refer to commands by the locale's translated title. `npm run check-l10n` enforces all of this.

The current translations were machine-produced; corrections from native speakers are very welcome.

## The Lua 5.2 WebAssembly module

`third_party/lua52/dist/` is generated and committed, so normal development does not need
Emscripten. To rebuild it:

```sh
git clone --depth 1 --branch 6.0.13 https://github.com/emscripten-core/emsdk.git .cache/emsdk
.cache/emsdk/emsdk install 6.0.13 && .cache/emsdk/emsdk activate 6.0.13
source .cache/emsdk/emsdk_env.sh
npm run build:wasm            # rebuild
npm run build:wasm -- --check # verify the committed files are reproducible
```

The Emscripten version is pinned in `third_party/emscripten.mts` (`EMSCRIPTEN_VERSION`), for both
WebAssembly modules; CI reads it from there. The Lua tarball is verified against the SHA-256 published on <https://www.lua.org/ftp/>.

## The LuaJIT WebAssembly module

With `ieLua.runtime.lua` set to `luajit`, syntax is checked by LuaJIT's own lexer and parser from
`third_party/luajit/dist/`, generated and committed like the Lua 5.2 module. With the same
Emscripten as above:

```sh
npm run build:wasm:luajit             # rebuild
npm run build:wasm:luajit -- --check  # verify the committed files are reproducible (CI does this)
npm run luajit-differential           # compare with a native x64 LuaJIT (CI does this)
```

- **Sources** (`third_party/luajit/source.mts`): the `LuaJIT/` directory of
  [Bubb13/InfinityLoader](https://github.com/Bubb13/InfinityLoader) at `INFINITY_LOADER_COMMIT`
  (from `scripts/luajit-manual/generate.mts`, so the manual data and the parser describe one
  build), fetched with git into `.cache/luajit-src` and verified by the tree hash `LUAJIT_TREE`.
- **Build** (`third_party/luajit/build.mts`, explained in its header): LuaJIT's own steps
  (`src/Makefile`, `src/msvcbuild.bat`); minilua, DynASM and buildvm are compiled by emcc and run
  by Node. Every `lj_*.c` and `lib_*.c` is compiled unchanged, with `msvcbuild.bat`'s defines.
- **`validate.c`** replaces only the interpreter, which buildvm generates as machine code and
  cannot generate for WebAssembly: protected calls and error unwinding are written in C after
  `vm_x86.dasc`; whatever would run Lua code stops the module with a message. Its header lists
  every symbol and why. It loads with mode `"tX"` so that the parser lays out frames in two slots,
  like EEex's x64 build (the register limits depend on it).
- **Differential** (`third_party/luajit/differential.mts`): builds a native LuaJIT from the same
  tree and loads every chunk of `test/fixtures/luajit-syntax/`, plus generated cases at each
  limit, with both; any different answer fails. Add a fixture there when you find a construct
  worth pinning down.

To move to a newer InfinityLoader, update the commit as described for the LuaJIT manual data
below, then `LUAJIT_TREE` (`git rev-parse <commit>:LuaJIT`), and rebuild. The build stops with a
message whenever `msvcbuild.bat` or `lj_arch.h` use something it does not carry over.

## The Lua 5.2 manual data

Hovers and completion items quote the library reference of the Lua 5.2 manual from
`data/lua52/manual.json`, which is generated and committed. `npm run lua-manual` rebuilds it from
`doc/manual.html` in the same checksum-verified Lua 5.2.4 tarball as the WebAssembly module
(downloaded once into `.cache/lua`):

```sh
npm run lua-manual                      # regenerate
npm run lua-manual -- --check           # verify the committed file (CI does this)
npm run lua-manual -- --compare-online  # audit: compare with https://www.lua.org/manual/5.2/
```

Only the libraries the game engine opens are included (see src/server/CLAUDE.md, engine facts). The converter
in `scripts/lua-manual/convert.mts` accepts exactly the HTML the manual uses and fails on anything
else; its header lists the three places where Markdown cannot show the manual's formatting.

## The LuaJIT manual data

With `ieLua.runtime` set to `luajit` (EEex's experimental "Use LuaJIT" component), hovers and
completion use `data/luajit/manual.json`, generated and committed like the Lua 5.2 data:

```sh
npm run luajit-manual             # regenerate
npm run luajit-manual -- --check  # verify the committed file (CI does this)
```

`scripts/luajit-manual/generate.mts` explains the sources in its header. In short:

- The LuaJIT is the one EEex installs. `LuaJIT/VERSION.TXT` of
  [Bubb13/InfinityLoader](https://github.com/Bubb13/InfinityLoader) names the upstream commit,
  and `LuaJIT/src/msvcbuild.bat` builds it with `LUAJIT_ENABLE_LUA52COMPAT`.
- The text comes from the documentation pages of [LuaJIT](https://luajit.org/) at that commit,
  and from [Lua BitOp](https://bitop.luajit.org/) for `bit.*`.
- Which names exist comes from the build's own C sources (`lib_init.c` and `lib_*.c`), with
  its feature flags.

Every file is pinned by commit and SHA-256 and cached in `.cache/luajit`. To move to a newer
InfinityLoader, update `INFINITY_LOADER_COMMIT`, `LUAJIT_COMMIT` and the hashes, then run the
generator. It stops with a message that names the file and the line whenever the sources use
something it does not model.

## The extension icon

`images/icon.png` (128×128, transparent) is rendered by `scripts/assets/icon.py` with
[Blender](https://www.blender.org/) (checked with Blender 5.2.3 LTS) using Cycles on the GPU:

```sh
blender --background --factory-startup --python scripts/assets/icon.py
```

The script renders at 512×512 and downscales. It stops with an error when Blender finds no OptiX,
CUDA, HIP, oneAPI or Metal device, instead of rendering slowly on the CPU. The artwork is
original: a twenty-sided die with gold edges and a glowing "20", set in the Inter font that
Blender bundles (SIL Open Font License 1.1, which places no restriction on rendered images).
Commit the PNG together with any change to the script.

## Dependabot pull requests

[`dependabot.yml`](.github/dependabot.yml) opens the pull requests; [`dependabot-automerge.yml`](.github/workflows/dependabot-automerge.yml)
auto-merges the low-risk ones once every required check is green. Everything else needs a maintainer, and so
does any pull request whose head commit is not verified (the workflow then ends with a notice saying so).

A runtime dependency update changes what esbuild bundles, so **`THIRD_PARTY_NOTICES.md` must be regenerated**,
which Dependabot cannot do. The `Third-party notices are current` step fails until it is. The check stays strict
on purpose, so that no release ships with outdated license texts. To fix such a pull request:

```sh
gh pr checkout <number>
nix develop -c bash -c 'npm ci && npm run package && node scripts/third-party-notices.mts'
git add THIRD_PARTY_NOTICES.md && git commit -m "docs: regenerate third-party notices"
git push
```

Pushing to a Dependabot branch makes Dependabot stop rebasing it, and the auto-merge workflow only accepts
pull requests whose commits are all verified Dependabot commits, so a maintainer merges it. When the update must also
carry other changes, it is often simpler to apply it in your own pull request (commit the dependency bump and the
notices together, as in `build(deps): bump the language-server group`); Dependabot then closes its own pull request.

## Releases

Releases are private: VSIX files are attached to [GitHub Releases](https://github.com/4Luke4/IE-Lua-Language-Server/releases).
Nothing is ever published to a marketplace (`"private": true`; `vsce publish` is not used).

1. Make sure both changelogs describe the changes under `## [Unreleased]`.
2. Run the **Release** workflow (*Actions › Release › Run workflow*) and choose **pre-release** or
   **stable**. It computes the next version (odd minor for pre-releases, even minor for stable,
   always higher than every earlier release; the very first stable release is the committed
   `VERSION`, 1.0.0, and a pre-release before it would be 1.1.0), updates `VERSION`, `package.json`, `package-lock.json`
   and both changelogs, records the size VS Code will show for the installed VSIX in
   `.github/badges/install-size.json` (the README's install-size badge), and opens a
   `chore(release): vX.Y.Z` pull request. CI checks that size on every `release/v*` branch: if `main` moves
   and you update the branch, re-run `node scripts/release/cli.mts install-size --vsix <file> --write` on
   a VSIX packaged as the error message describes, and commit the file.
3. Review and merge that pull request. The workflow then verifies the version, runs the checks,
   packages the VSIX and creates the tag and the GitHub release (environment `release`). The VSIX
   is the release's only asset; its SHA-256 and exact installed size are at the end of the release
   notes. Publishing fails if the committed install-size badge does not match the VSIX.

## Repository settings (maintainers)

These settings live on GitHub, not in the repository. Create them once:

```sh
# Environment used by the publish job of release.yml.
gh api --method PUT repos/4Luke4/IE-Lua-Language-Server/environments/release

# Ruleset for main: pull requests only, required checks, no force pushes or deletion.
gh api --method POST repos/4Luke4/IE-Lua-Language-Server/rulesets --input - <<'JSON'
{
  "name": "main",
  "target": "branch",
  "enforcement": "active",
  "conditions": { "ref_name": { "include": ["~DEFAULT_BRANCH"], "exclude": [] } },
  "rules": [
    { "type": "deletion" },
    { "type": "non_fast_forward" },
    { "type": "pull_request", "parameters": {
        "required_approving_review_count": 0,
        "dismiss_stale_reviews_on_push": false,
        "require_code_owner_review": false,
        "require_last_push_approval": false,
        "required_review_thread_resolution": false,
        "allowed_merge_methods": ["squash"] } },
    { "type": "required_status_checks", "parameters": {
        "strict_required_status_checks_policy": false,
        "required_status_checks": [
          { "context": "Detect changes" },
          { "context": "Type-check, lint, unit tests, package" },
          { "context": "Integration tests (VS Code minimum)" },
          { "context": "Integration tests (VS Code stable)" },
          { "context": "Conventional Commits" }
        ] } }
  ]
}
JSON
```
