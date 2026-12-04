import assert from 'node:assert/strict';
import { analyzeDocFixes, applyChecked, type DocFix } from '../../../../src/server/codeActions/docFixes.ts';
import { applyChanges } from '../../../../src/server/codeActions/textChanges.ts';
import { checkDocComments } from '../../../../src/server/docComments/check.ts';
import { createMessages } from '../../../../src/server/l10n.ts';
import { parseDocument } from '../../../../src/server/syntax/document.ts';

const messages = createMessages(undefined);
const analyze = (text: string) => {
  const document = parseDocument(text, 'lua');
  return { document, analysis: analyzeDocFixes(document, messages) };
};

/** `text` with the fixes selected by `which` applied (safety-checked), or `undefined` when refused. */
function fixed(text: string, which: (fix: DocFix) => boolean = () => true): string | undefined {
  const { document, analysis } = analyze(text);
  const changes = applyChecked(document, analysis, analysis.fixes.filter(which), messages);
  return changes && applyChanges(text, changes);
}

const CODES = (text: string) => analyze(text).analysis.fixes.map((fix) => `${fix.problem.code}:${String(fix.preferred)}:${String(fix.inFixAll)}`);

describe('server/codeActions/docFixes', () => {
  it('removes the line of a duplicate @param, preferred and in fix-all when it repeats the first', () => {
    const text = '---@param a number the a\n---@param a number the a\nfunction f(a) end\n';
    assert.deepEqual(CODES(text), ['doc-param-duplicate:true:true']);
    assert.equal(fixed(text), '---@param a number the a\nfunction f(a) end\n');
  });

  it('does not prefer, nor include in fix-all, a duplicate that differs from the first', () => {
    for (const second of ['---@param a string', '---@param a? number', '---@param a number other text']) {
      const text = `---@param a number\n${second}\nfunction f(a) end\n`;
      assert.deepEqual(CODES(text), ['doc-param-duplicate:false:false'], second);
      assert.equal(fixed(text), '---@param a number\nfunction f(a) end\n', second);
    }
  });

  it('does not prefer a duplicate that has `---|` lines of its own, which would be lost', () => {
    const text = '---@param mode string\n---|"a"\n---@param mode string\n---|"b"\nfunction f(mode) end\n';
    assert.deepEqual(CODES(text), ['doc-param-duplicate:false:false']);
    assert.equal(fixed(text), '---@param mode string\n---|"a"\nfunction f(mode) end\n');
  });

  it('offers the removal of an unknown @param on request only: never preferred, never in fix-all', () => {
    const text = '---@param b number\nfunction f(a) end\n';
    assert.deepEqual(CODES(text), ['doc-param-unknown:false:false']);
    assert.equal(fixed(text), 'function f(a) end\n');
  });

  it('keeps the description and the other tags of the block', () => {
    const text = '--- Adds.\n---\n---@param x number\n---@param y number\n---@return number\nlocal function add(x) end\n';
    assert.equal(fixed(text), '--- Adds.\n---\n---@param x number\n---@return number\nlocal function add(x) end\n');
  });

  it('removes the `---|` lines that continue the removed tag, not the description lines after it', () => {
    const text = '---@param m "a"\n---|"a"\n---| "b"\n--- Text.\nfunction f() end\n';
    assert.equal(fixed(text), '--- Text.\nfunction f() end\n');
  });

  it('keeps indentation and CRLF line breaks of the lines that stay', () => {
    const text = 'do\r\n  ---@param z number\r\n  ---@param a number\r\n  function f(a) end\r\nend\r\n';
    assert.equal(fixed(text), 'do\r\n  ---@param a number\r\n  function f(a) end\r\nend\r\n');
  });

  it('empties a tag on the last line of the file, which has no line break', () => {
    const text = 'local t = {}\n---@param a number\n---@param a number';
    assert.equal(fixed(text), 'local t = {}\n---@param a number\n');
  });

  it('removes a block of only the removed tag, and several tags of one block together', () => {
    assert.equal(fixed('---@param z number\nfunction f() end\n'), 'function f() end\n');
    assert.equal(fixed('---@param y number\n---@param z number\nfunction f() end\n'), 'function f() end\n');
    assert.equal(fixed('---@param a number\n---@param a number\n---@param a number\nfunction f(a) end\n'), '---@param a number\nfunction f(a) end\n');
  });

  it('knows the method self, the vararg, the optional marker and the closure form', () => {
    assert.deepEqual(CODES('---@param self table\n---@param n number\nfunction M:m(n) end\n'), []);
    assert.deepEqual(CODES('---@param ... any\nfunction f(...) end\n'), []);
    assert.deepEqual(CODES('---@param n? number\nM.f = function(n) end\n'), []);
    assert.deepEqual(CODES('---@param ... any\nfunction f() end\n'), ['doc-param-unknown:false:false']);
  });

  it('offers nothing for a block that documents no function, or for malformed tags', () => {
    assert.deepEqual(CODES('---@param z number\nlocal x = f()\n'), []);
    assert.deepEqual(CODES('---@param z\nfunction f() end\n'), []);
    assert.deepEqual(CODES('---@param\nfunction f() end\n'), []);
  });

  it('offers no unknown-parameter fix while the name occurs again: the copy would become unknown', () => {
    const text = '---@param z number\n---@param z number\nfunction f() end\n';
    assert.deepEqual(CODES(text), ['doc-param-duplicate:true:true']);
    // After the duplicate is gone, the unknown one can be removed.
    assert.deepEqual(CODES(fixed(text) ?? ''), ['doc-param-unknown:false:false']);
  });

  it('leaves no fixable problem after every fix, and a second pass changes nothing', () => {
    const text = '---@param a number\n---@param a string\n---@param q number\n---@param a number\nfunction f(a) end\n';
    const once = fixed(text);
    assert.equal(once, 'function f(a) end\n'.replace('function', '---@param a number\nfunction'));
    assert.deepEqual(checkDocComments(parseDocument(once, 'lua'), messages), []);
    assert.equal(fixed(once), undefined);
  });

  it('fixes the doc comments of the Lua in a .menu file', () => {
    const text = 'menu\n{\n  name "m"\n  onOpen `\n---@param z number\nfunction f() end\n`\n}\n';
    const document = parseDocument(text, 'menu');
    const analysis = analyzeDocFixes(document, messages);
    assert.deepEqual(analysis.fixes.map((fix) => fix.problem.code), ['doc-param-unknown']);
  });

  it('refuses a set of edits whose result does not match (a tampered change)', () => {
    const { document, analysis } = analyze('---@param z number\nfunction f() end\n');
    const [fix] = analysis.fixes;
    assert.ok(fix);
    // Removing the statement line too would change the documented function.
    const tampered: DocFix = { ...fix, change: { ...fix.change, end: fix.change.end + 5 } };
    assert.equal(applyChecked(document, analysis, [tampered], messages), undefined);
    // A change that is not whole doc lines is refused, even if the doc blocks look the same.
    const partial: DocFix = { ...fix, change: { ...fix.change, start: fix.change.start + 3 } };
    assert.equal(applyChecked(document, analysis, [partial], messages), undefined);
    assert.equal(applyChecked(document, analysis, [], messages), undefined);
  });

  it('reports the same problems the diagnostics publish, at the offsets the fixes use', () => {
    const text = '---@param a number\n---@param a number\nfunction f(a) end\n';
    const { analysis } = analyze(text);
    assert.deepEqual(analysis.problems, checkDocComments(parseDocument(text, 'lua'), messages));
    const [fix] = analysis.fixes;
    const name = text.lastIndexOf('---@param') + '---@param '.length;
    assert.deepEqual([fix?.problem.start, fix?.problem.end], [name, name + 1]);
  });
});
