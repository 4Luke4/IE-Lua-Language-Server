import assert from 'node:assert/strict';
import { allManualEntries, library } from '../../../../src/server/hover/knowledge.ts';
import { headingParameters } from '../../../../src/server/signatureHelp/headings.ts';

/** The parameters of `heading` as the text the heading has at their offsets, `...` marking varargs. */
function names(heading: string): string[] | undefined {
  return headingParameters(heading)?.map(({ start, end, vararg }) => `${heading.slice(start, end)}${vararg ? '*' : ''}`);
}

describe('server/signatureHelp/headings', () => {
  it('reads required, optional and nested optional parameters', () => {
    assert.deepEqual(names('string.rep (s, n [, sep])'), ['s', 'n', 'sep']);
    assert.deepEqual(names('table.concat (list [, sep [, i [, j]]])'), ['list', 'sep', 'i', 'j']);
    assert.deepEqual(names('table.insert (list, [pos,] value)'), ['list', 'pos', 'value']);
    assert.deepEqual(names('math.random ([m [, n]])'), ['m', 'n']);
    assert.deepEqual(names('debug.getinfo ([thread,] f [, what])'), ['thread', 'f', 'what']);
    assert.deepEqual(names('debug.debug ()'), []);
  });

  it('marks the parameters that take any number of arguments', () => {
    assert.deepEqual(names('print (···)'), ['···*']);
    assert.deepEqual(names('string.format (formatstring, ···)'), ['formatstring', '···*']);
    assert.deepEqual(names('pcall (f [, arg1, ···])'), ['f', 'arg1', '···*']);
    assert.deepEqual(names('y = bit.bor(x1 [,x2...])'), ['x1', 'x2...*']);
    assert.deepEqual(names('buf = buf:putf(format, …)'), ['format', '…*']);
  });

  it('reads alternatives as one parameter and ignores the results', () => {
    assert.deepEqual(names('buf = buf:put([str|num|obj] [,…])'), ['str|num|obj', '…*']);
    assert.deepEqual(names('ptr, len = buf:reserve(size)'), ['size']);
    assert.deepEqual(names('cdata = ffi.cast(ct, init)'), ['ct', 'init']);
    assert.deepEqual(names('table.new(narray, nhash)'), ['narray', 'nhash']);
  });

  it('reads nothing from a heading it cannot be sure of', () => {
    assert.equal(headingParameters('buf = buf:set(str)\nbuf = buf:set(cdata, len)'), undefined);
    assert.equal(headingParameters('ofs [,bpos,bsize] = ffi.offsetof(ct, field)'), undefined);
    assert.equal(headingParameters('string'), undefined);
    assert.equal(headingParameters('f (a b)'), undefined);
    assert.equal(headingParameters('f (a, 1)'), undefined);
    assert.equal(headingParameters('x = f (a) + 1)'), undefined);
  });

  describe('every function and method of the libraries', () => {
    const entries = [...new Set([...allManualEntries(), ...library('luajit').globals(), ...library('luajit').methods('string.buffer'), ...library('luajit').requiredMembers('ffi'), ...library('luajit').requiredMembers('string.buffer')])].filter(
      (entry) => entry.kind === 'function' || entry.kind === 'method',
    );

    it('has parameters that are exactly the text of the heading at their offsets, in order', () => {
      let read = 0;
      for (const { heading, name } of entries) {
        const parameters = headingParameters(heading);
        if (!parameters) continue;
        read++;
        let previous = 0;
        for (const { start, end } of parameters) {
          assert.ok(start >= previous && end > start, `${name}: offsets in order`);
          assert.match(heading.slice(start, end), /^[\w|.·…]+$/, `${name}: ${heading}`);
          previous = end;
        }
      }
      assert.ok(read > 100, `read ${String(read)} headings`);
    });

    it('reads every Lua 5.2 heading', () => {
      for (const { heading, name } of allManualEntries().filter((entry) => entry.kind === 'function')) {
        assert.ok(headingParameters(heading), `${name}: ${heading}`);
      }
    });
  });
});
