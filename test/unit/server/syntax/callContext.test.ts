import assert from 'node:assert/strict';
import { callSiteAt, siteFrom } from '../../../../src/server/syntax/callContext.ts';
import { parseDocument } from '../../../../src/server/syntax/document.ts';

/**
 * The call at the `|` in `marked` (the marker is removed first), as
 * `callee argument`, or `undefined` when the cursor is in no call.
 */
function call(marked: string, kind: 'lua' | 'menu' = 'lua'): string | undefined {
  const offset = marked.indexOf('|');
  assert.ok(offset >= 0 && marked.indexOf('|', offset + 1) < 0, 'exactly one marker');
  const text = marked.slice(0, offset) + marked.slice(offset + 1);
  const document = parseDocument(text, kind);
  const found = callSiteAt(document, text, offset);
  if (!found) return undefined;
  const { context } = found;
  const callee = context.kind === 'member' ? `${context.path.join('.')}${context.operator}${found.name}` : context.kind === 'stringMethod' ? `("…"):${found.name}` : found.name;
  // From the chunk start, the result must be the same.
  const parsed = document.chunks[found.chunkIndex];
  assert.ok(parsed);
  assert.deepEqual(siteFrom(parsed, found.chunkIndex, text, offset, parsed.chunk.offset), found);
  return `${callee} ${String(found.argument)}`;
}

describe('server/syntax/callContext', () => {
  it('finds the argument by counting the commas of the call', () => {
    assert.equal(call('print(|'), 'print 0');
    assert.equal(call('print(a|'), 'print 0');
    assert.equal(call('print(a, |'), 'print 1');
    assert.equal(call('print(a, b, |'), 'print 2');
    assert.equal(call('print(a, |)'), 'print 1');
    assert.equal(call('print(|a, b)'), 'print 0');
  });

  it('is in no call outside the brackets', () => {
    assert.equal(call('print|(a)'), undefined);
    assert.equal(call('print(a)|'), undefined);
    assert.equal(call('print(a) |'), undefined);
    assert.equal(call('x = 1, |'), undefined);
    assert.equal(call('|'), undefined);
  });

  it('chooses the innermost open call, and the outer one after the inner is closed', () => {
    assert.equal(call('f(a, g(b, |'), 'g 1');
    assert.equal(call('f(a, g(b), |'), 'f 2');
    assert.equal(call('f(g(a, b), |)'), 'f 1');
    assert.equal(call('f((a, b), |)'), 'f 1');
  });

  it('does not count the commas of tables and indexes, and is in the call around them', () => {
    assert.equal(call('f({1, 2}, |'), 'f 1');
    assert.equal(call('f({1, 2, |'), 'f 0');
    assert.equal(call('f(a, {x = 1, |'), 'f 1');
    assert.equal(call('f(t[1], |'), 'f 1');
  });

  it('does not count the commas of a callback body', () => {
    assert.equal(call('F(function() local x, y = 1, 2 end, |'), 'F 1');
    assert.equal(call('F(function(a, b) return a, b end, |'), 'F 1');
    assert.equal(call('F(if_ok, do_it, |'), 'F 2');
    assert.equal(call('F(function() if a then x() end while b do y() end end, |'), 'F 1');
    assert.equal(call('F(function() repeat x() until y end, |'), 'F 1');
  });

  it('is in no call inside a function body that nothing closes yet', () => {
    assert.equal(call('F(function() x = 1, |'), undefined);
    assert.equal(call('F(function() if a then x, |'), undefined);
    // The call inside the body is the one the cursor is in.
    assert.equal(call('F(function() g(1, |'), 'g 1');
  });

  it('finds the call inside a complete function', () => {
    assert.equal(call('function f()\n  print(a, |)\nend'), 'print 1');
    assert.equal(call('local function f(a, b)\n  return g(a, |)\nend'), 'g 1');
  });

  it('names the callee as completion names a name', () => {
    assert.equal(call('string.format(|'), 'string.format 0');
    assert.equal(call('a.b.f(x, |'), 'a.b.f 1');
    assert.equal(call('obj:m(x, |'), 'obj:m 1');
    assert.equal(call('_G.string.rep(|'), '_G.string.rep 0');
    assert.equal(call('("x"):rep(|'), '("…"):rep 0');
  });

  it('has no callee for anything but a name chain', () => {
    assert.equal(call('f()(|'), undefined);
    assert.equal(call('t[1](|'), undefined);
    assert.equal(call('f().g(|'), undefined);
    assert.equal(call('(f or g)(|'), undefined);
  });

  it('is not in a call for a declaration', () => {
    assert.equal(call('function f(a, |'), undefined);
    assert.equal(call('local function f(|'), undefined);
    assert.equal(call('function a.b:m(x, |'), undefined);
    assert.equal(call('local f = function(a, |'), undefined);
  });

  it('is in no call inside a comment, but is inside a string argument', () => {
    assert.equal(call('f(a, -- b, |'), undefined);
    assert.equal(call('f(a, --[[ b, |'), undefined);
    assert.equal(call('f("a, |'), 'f 0');
    assert.equal(call('f("a, b", |'), 'f 1');
    assert.equal(call('f([[a,\nb]], |'), 'f 1');
  });

  it('works while later statements are broken or earlier ones are complete', () => {
    assert.equal(call('x = 1\nprint(a, |\ny = 2'), 'print 1');
    assert.equal(call('local t = { a = 1 }\nlocal s = f(t.a, g(|'), 'g 0');
  });

  it('finds the call in the Lua of a .menu file', () => {
    const menu = (code: string): string => `menu\n{\n\tname 'M'\n\t${code}\n}\n`;
    assert.equal(call(menu('onOpen "f(a, |"'), 'menu'), 'f 1');
    assert.equal(call(menu('enabled "x and g(|"'), 'menu'), 'g 0');
    assert.equal(call(menu('ena|bled "x"'), 'menu'), undefined);
    assert.equal(call(`\`\nstring.format(a, | \`\n${menu('')}`, 'menu'), 'string.format 1');
  });
});
