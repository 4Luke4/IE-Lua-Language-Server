#!/usr/bin/env bash
# Dev container: slow, cacheable setup. Runs once when the container is created (and in Codespaces
# prebuilds). Everything project-specific comes from flake.nix / flake.lock and package-lock.json.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

echo "::group::System packages"
# direnv loads the Nix dev shell into terminals and the editor (tasks, F5, extension host).
# The libraries are the NEEDED entries (readelf -d) of the VS Code 1.91.0 and 1.149.0 `code` binaries that
# `npm test` downloads; the Nix shell provides xvfb-run but no GUI libraries. Ubuntu 24.04 package names.
sudo apt-get update
sudo apt-get install -y --no-install-recommends \
  direnv libasound2t64 libatk1.0-0t64 libatk-bridge2.0-0t64 libatspi2.0-0t64 libcairo2 libdbus-1-3 \
  libdrm2 libgbm1 libglib2.0-0t64 libgtk-3-0t64 libnspr4 libnss3 libpango-1.0-0 libx11-6 libxcb1 \
  libxcomposite1 libxdamage1 libxext6 libxfixes3 libxkbcommon0 libxrandr2
sudo rm -rf /var/lib/apt/lists/*
echo "::endgroup::"

echo "::group::Nix dev shell"
# Build the shell once so that it is in the store (and in a prebuild). `nix develop` also installs the
# git hooks through the shellHook of flake.nix.
nix develop --command bash -euo pipefail -c 'node --version && hk --version'
echo "::endgroup::"

echo "::group::npm ci"
nix develop --command npm ci
echo "::endgroup::"
