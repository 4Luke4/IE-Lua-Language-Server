{
  description = "IE Lua Language Server: development and CI environment";

  # One toolchain for local work and CI. Enter it with `nix develop` (or direnv's `use flake`);
  # CI runs every job through the same shell. nixpkgs is pinned by flake.lock; update it with
  # `nix flake update`. Node.js 24 must match `.nvmrc` and `engines.node` in package.json.
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-26.11";

  outputs =
    { self, nixpkgs }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "aarch64-darwin"
      ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});

      nodeMajor = nixpkgs.lib.removeSuffix "\n" (builtins.readFile ./.nvmrc);

      assertNode =
        pkgs:
        pkgs.lib.assertMsg (
          pkgs.lib.versions.major pkgs.nodejs_24.version == nodeMajor
        ) ".nvmrc says Node.js ${nodeMajor} but this flake provides nodejs_24; change both together.";

      # What every npm script and CI job needs.
      baseTools =
        pkgs:
        assert assertNode pkgs;
        [
          pkgs.nodejs_24
          pkgs.git
          pkgs.gnumake
        ]
        # Integration tests need a display on Linux (`xvfb-run -a npm test`).
        ++ pkgs.lib.optionals pkgs.stdenv.hostPlatform.isLinux [ pkgs.xvfb-run ];

      # Linters and hook tooling. Kept out of the `ci*` shells: pkl pulls in a JDK, which the CI jobs
      # that only build, test or generate data should not download.
      lintTools = pkgs: [
        pkgs.hk # git hooks and the shared `hk check` / `hk fix` entry points (hk.pkl)
        pkgs.pkl # evaluates hk.pkl
        pkgs.actionlint # lints .github/workflows
        pkgs.nixfmt # formats *.nix
      ];

      hookInstall = ''
        # Install the git hooks for local work only: never in CI, never outside a checkout.
        if [ -z "''${CI:-}" ] && [ -f hk.pkl ] && command -v hk >/dev/null && git rev-parse --git-dir >/dev/null 2>&1; then
          hk install >/dev/null 2>&1 || echo "warning: 'hk install' failed; run it by hand to see why." >&2
        fi
      '';
    in
    {
      devShells = forAllSystems (
        pkgs:
        let
          # No C toolchain by default: the shell stays free of cc-wrapper environment variables so
          # that the Emscripten builds (third_party/) are not influenced by the host compiler setup.
          shell =
            { tools, native }:
            (if native then pkgs.mkShell else pkgs.mkShellNoCC) {
              packages = tools;
              shellHook = hookInstall;
            };
        in
        {
          # Local development: everything, hooks installed on entry.
          default = shell {
            tools = baseTools pkgs ++ lintTools pkgs;
            native = false;
          };
          # Adds a native C compiler, for `npm run luajit-differential` (builds a native LuaJIT).
          native = shell {
            tools = baseTools pkgs ++ lintTools pkgs;
            native = true;
          };
          # CI jobs that need no linters (smaller download), with and without a C compiler.
          ci = shell {
            tools = baseTools pkgs;
            native = false;
          };
          ci-native = shell {
            tools = baseTools pkgs;
            native = true;
          };
        }
      );

      formatter = forAllSystems (pkgs: pkgs.nixfmt);
    };
}
