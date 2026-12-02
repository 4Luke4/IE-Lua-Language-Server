#!/usr/bin/env bash
# Dev container: cheap per-user setup, after on-create.sh.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

# Load the Nix dev shell automatically (.envrc is git-ignored, as CONTRIBUTING.md describes).
[ -f .envrc ] || echo 'use flake' > .envrc
direnv allow .

# Make direnv's hook available in interactive shells, once.
for rc in "$HOME/.bashrc" "$HOME/.zshrc"; do
  shell="$(basename "$rc" rc)"
  shell="${shell#.}"
  if [ -f "$rc" ] && ! grep -q 'direnv hook' "$rc"; then
    printf '\neval "$(direnv hook %s)"\n' "$shell" >> "$rc"
  fi
done

git config commit.template .gitmessage
