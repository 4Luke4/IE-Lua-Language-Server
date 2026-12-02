# CLAUDE.md — vendored WebAssembly builds (`third_party/`)

Scoped notes for the embedded parsers. The root [`CLAUDE.md`](../CLAUDE.md) still applies.

- `lua52/` (official Lua 5.2.4) and `luajit/` (EEex's LuaJIT lexer/parser) are compiled to WebAssembly so
  end users install nothing. The generated `dist/` directories are committed and must be reproducible:
  never edit them by hand; rebuild with `npm run build:wasm` / `npm run build:wasm:luajit`
  (`-- --check` verifies, and CI does).
- The Emscripten version is pinned once, in `emscripten.mts` (`EMSCRIPTEN_VERSION`), for both modules.
  CI reads it from there; never hardcode it elsewhere.
- Sources are verified against published checksums or pinned commits. Changing a pin is a deliberate,
  separately reviewed change; update `THIRD_PARTY_NOTICES.md` with `npm run notices`.
