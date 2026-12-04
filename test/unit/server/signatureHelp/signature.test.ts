import assert from 'node:assert/strict';
import { library } from '../../../../src/server/hover/knowledge.ts';
import { createMessages } from '../../../../src/server/l10n.ts';
import { parseDocument } from '../../../../src/server/syntax/document.ts';
import { activeParameterIndex, signatureAt } from '../../../../src/server/signatureHelp/signature.ts';
import type { Runtime } from '../../../../src/shared/settings.ts';

const messages = createMessages('en');

/** The signature at the `|` in `marked`, as `label` with the active parameter in `«»` (none: no marks), or `undefined`. */
function help(marked: string, runtime: Runtime = 'lua52', kind: 'lua' | 'menu' = 'lua'): string | undefined {
  const offset = marked.indexOf('|');
  const text = marked.slice(0, offset) + marked.slice(offset + 1);
  const signature = signatureAt(parseDocument(text, kind, runtime), offset, library(runtime), 'plaintext', messages);
  if (!signature) return undefined;
  const { label, parameters, activeParameter } = signature;
  const active = activeParameter === undefined ? undefined : parameters[activeParameter];
  return active ? `${label.slice(0, active.start)}«${label.slice(active.start, active.end)}»${label.slice(active.end)}` : label;
}

describe('server/signatureHelp/signature', () => {
  describe('activeParameterIndex', () => {
    const plain = [{ vararg: false }, { vararg: false }];
    const rest = [{ vararg: false }, { vararg: true }];
    it('is the argument, shifted for `self`', () => {
      assert.equal(activeParameterIndex(1, 0, plain), 1);
      assert.equal(activeParameterIndex(0, 1, plain), 1);
      assert.equal(activeParameterIndex(1, -1, plain), 0);
      assert.equal(activeParameterIndex(0, -1, plain), undefined);
    });
    it('is the last parameter for more arguments only when it is a vararg', () => {
      assert.equal(activeParameterIndex(5, 0, rest), 1);
      assert.equal(activeParameterIndex(5, 0, plain), undefined);
      assert.equal(activeParameterIndex(0, 0, []), undefined);
    });
  });

  describe('library functions', () => {
    it('highlights the parameter of the manual heading', () => {
      assert.equal(help('string.format(|'), 'string.format («formatstring», ···)');
      assert.equal(help('string.format("x", |'), 'string.format (formatstring, «···»)');
      assert.equal(help('string.format("x", 1, 2, |'), 'string.format (formatstring, «···»)');
      assert.equal(help('string.rep("x", 2, |'), 'string.rep (s, n [, «sep»])');
      assert.equal(help('string.rep("x", 2, "-", |'), 'string.rep (s, n [, sep])');
      assert.equal(help('print(|'), 'print («···»)');
    });

    it('shifts for a string receiver: `s:rep(n)` is `string.rep(s, n)`', () => {
      assert.equal(help('("x"):rep(|'), 'string.rep (s, «n» [, sep])');
      assert.equal(help('local s = "x"\ns:rep(1, |'), 'string.rep (s, n [, «sep»])');
    });

    it('describes LuaJIT methods and functions with the LuaJIT documentation', () => {
      assert.equal(help('local ffi = require("ffi")\nffi.copy(a, |', 'luajit'), 'ffi.copy(dst, src, len)\nffi.copy(dst, str)');
      assert.equal(help('local ffi = require("ffi")\nffi.fill(a, |', 'luajit'), 'ffi.fill(dst, «len» [,c])');
    });

    it('has no signature for what the manual does not document as a function', () => {
      assert.equal(help('math.pi(|'), undefined);
      assert.equal(help('string(|'), undefined);
      assert.equal(help('io(|'), undefined);
      assert.equal(help('require(|'), undefined);
      assert.equal(help('unknown(|'), undefined);
    });
  });

  describe('functions the document defines', () => {
    it('shows the definition as hover writes it', () => {
      assert.equal(help('local function f(a, b) end\nf(1, |'), 'local function f(a, «b»)');
      assert.equal(help('function g(a, ...) end\ng(1, 2, 3, |'), '(global) function g(a, «...»)');
      assert.equal(help('local h = function(x) end\nh(|'), 'local h = function(«x»)');
      assert.equal(help('function g(a) end\ng(1, 2, |'), '(global) function g(a)');
    });

    it('has no signature for variables that are not functions', () => {
      assert.equal(help('local x = 1\nx(|'), undefined);
      assert.equal(help('y = 1\ny(|'), undefined);
      assert.equal(help('local function f(cb) cb(|'), undefined);
    });

    it('works while the call is unfinished or closed by the editor', () => {
      assert.equal(help('local function f(a, b) end\nlocal x = f(1, |)'), 'local function f(a, «b»)');
      assert.equal(help('local function f(a, b) end\nf(1, |\nx = 2'), 'local function f(a, «b»)');
      assert.equal(help('local function f(a, b) end\nf(function() local p, q = 1, 2 end, |'), 'local function f(a, «b»)');
    });

    it('includes the @param entry of the highlighted parameter and the function documentation', () => {
      const text = '---Adds.\n---@param a number First\n---@param b number Second\nlocal function add(a, b) end\nadd(1, ';
      const signature = signatureAt(parseDocument(text, 'lua'), text.length, library('lua52'), 'markdown', messages);
      assert.ok(signature);
      assert.match(signature.documentation ?? '', /Adds\./);
      assert.match(signature.parameters[0]?.documentation ?? '', /First/);
      assert.match(signature.parameters[1]?.documentation ?? '', /Second/);
      assert.equal(signature.activeParameter, 1);
    });
  });

  describe('calls inside a function body being edited', () => {
    // The parser abandons the whole top-level statement while a call in it is unfinished.
    for (const [name, close] of [['unclosed', ''], ['closed by the editor', ')']] as const) {
      it(`finds a local of the body (${name})`, () => {
        assert.equal(help(`function M.run()\n  local function helper(a, b) end\n  helper(1, |${close}\nend`), 'local function helper(a, «b»)');
      });
      it(`finds a method through self (${name})`, () => {
        assert.equal(help(`local Obj = {}\nfunction Obj:m(a, b) end\nfunction Obj:run()\n  self:m(1, |${close}\nend`), '(method) function Obj:m(a, «b»)');
      });
      it(`never shows a global for a local that shadows it (${name})`, () => {
        const shown = help(`function helper(x) end\nfunction M.run()\n  local function helper(a, b) end\n  helper(1, |${close}\nend`);
        assert.equal(shown, 'local function helper(a, «b»)');
      });
    }
  });

  describe('.menu files', () => {
    it('describes calls in the Lua of a .menu file', () => {
      const menu = "menu\n{\n\tname 'M'\n\tonOpen \"string.rep(x, |\"\n}\n";
      assert.equal(help(menu, 'lua52', 'menu'), 'string.rep (s, «n» [, sep])');
    });
  });

  describe('`self`', () => {
    const defined = 'local Obj = {}\nfunction Obj:m(a, b) end\nfunction Obj.f(self, a) end\n';
    it('is implicit in a method called with `:`', () => {
      assert.equal(help(`${defined}Obj:m(1, |`), '(method) function Obj:m(a, «b»)');
    });
    it('is the first argument of a method called with `.`', () => {
      assert.equal(help(`${defined}Obj.m(Obj, 1, |`), '(method) function Obj:m(a, «b»)');
      assert.equal(help(`${defined}Obj.m(|`), '(method) function Obj:m(a, b)');
    });
    it('is skipped for a field function called with `:`', () => {
      assert.equal(help(`${defined}Obj:f(|`), '(field) function Obj.f(self, «a»)');
      assert.equal(help(`${defined}Obj.f(Obj, |`), '(field) function Obj.f(self, «a»)');
    });
  });

  describe('EEex functions', () => {
    it('shows the name and the link, without parameters', () => {
      const text = 'EEex_AIBase_GetScriptLevel(';
      const signature = signatureAt(parseDocument(text, 'lua'), text.length, library('lua52'), 'plaintext', messages);
      assert.ok(signature);
      assert.equal(signature.label, 'EEex_AIBase_GetScriptLevel');
      assert.deepEqual(signature.parameters, []);
      assert.equal(signature.activeParameter, undefined);
      assert.match(signature.documentation ?? '', /https:\/\//);
    });
  });
});
