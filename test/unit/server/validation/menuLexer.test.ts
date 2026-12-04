import assert from 'node:assert/strict';
import { menuKeyword, MENU_KEYWORDS } from '../../../../src/server/validation/menuKeywords.ts';
import { createMessages } from '../../../../src/server/l10n.ts';
import { LOCALES } from '../../../../src/shared/locales.ts';
import { lexMenu } from '../../../../src/server/validation/menuLexer.ts';
import type { Problem } from '../../../../src/server/validation/types.ts';

/** `type:value` per token, where value is the token's value text. */
function tokens(text: string): string[] {
  return lexMenu(text).tokens.map((t) => `${t.keyword === undefined ? t.type : `kw`}:${text.slice(t.valueStart, t.valueEnd)}`);
}

describe('server/validation/menuKeywords', () => {
  it('has the 122 distinct keywords of the engine table', () => {
    assert.equal(MENU_KEYWORDS.length, 122);
    assert.equal(new Set(MENU_KEYWORDS.map((k) => k.toLowerCase())).size, 122);
  });

  it('matches keywords case-insensitively and returns them in lower case', () => {
    assert.equal(menuKeyword('ActionUpdate'), 'actionupdate');
    assert.equal(menuKeyword('MENU'), 'menu');
    assert.equal(menuKeyword('characterDetails'), undefined);
  });
});

describe('server/validation/menuLexer', () => {
  it('reads keywords, words, numbers and braces', () => {
    assert.deepEqual(tokens('menu { name MAIN area 0 10 -5 }'), [
      'kw:menu', '{:{', 'kw:name', 'string:MAIN', 'kw:area', 'number:0', 'number:10', '-:-', 'number:5', '}:}',
    ]);
  });

  it('treats both quote characters alike, with no escapes, across lines', () => {
    assert.deepEqual(tokens(`"it's" 'say "hi"' "a\\" 'x\ny'`), [
      "string:it's", 'string:say "hi"', 'string:a\\', 'string:x\ny',
    ]);
    const [quoted, word] = lexMenu(`'q' w`).tokens;
    assert.equal(quoted?.quote, "'");
    assert.equal(word?.quote, undefined);
  });

  it('splits words at characters that are not ASCII letters or digits, such as "_"', () => {
    assert.deepEqual(tokens('My_Menu a.b 1x'), ['string:My', 'kw:Menu', 'string:a', 'string:b', 'number:1', 'string:x']);
  });

  it('skips punctuation, so commas between values are ignored', () => {
    assert.deepEqual(tokens('area 0, 0, 10, 10;'), ['kw:area', 'number:0', 'number:0', 'number:10', 'number:10']);
  });

  it('skips -- comments to the end of the line, but keeps a single minus', () => {
    assert.deepEqual(tokens('a -- "b\n- 1 --c\r\nd'), ['string:a', '-:-', 'number:1', 'string:d']);
  });

  it('records inline Lua without producing a token', () => {
    const text = 'action `x = 1\n` "f()"';
    const { tokens: found, inline } = lexMenu(text);
    assert.deepEqual(found.map((t) => t.keyword ?? text.slice(t.valueStart, t.valueEnd)), ['action', 'f()']);
    assert.deepEqual(inline, [{ start: 7, close: 14 }]);
  });

  it('does not start inline Lua inside strings or comments', () => {
    assert.deepEqual(lexMenu('"`" -- `\n\'`\'').inline, []);
  });

  it('runs an unterminated string to the end of the file and reports it', () => {
    const text = "a 'b\nc";
    const { tokens: found, problems } = lexMenu(text);
    assert.equal(found.at(-1)?.end, text.length);
    assert.deepEqual(problems.map((p) => [p.code, p.start, p.message]), [
      ['menu-unterminated-string', 2, 'Unterminated string: missing closing "\'".'],
    ]);
  });

  it('warns when the character before a closing backtick is not white space, since the engine drops it', () => {
    const text = '`a()`\n`b()\n`\n`c() `\n``';
    const { problems } = lexMenu(text);
    assert.deepEqual(problems.map((p) => [p.code, p.severity, text.slice(p.start, p.end)]), [
      ['menu-inline-lua-last-character', 'warning', ')'],
    ]);
    assert.match(problems[0]?.message ?? '', /drops the last character before the closing "`", so "\)" is not run/);
  });

  it('reports unquoted words of 64 or more characters, which abort the engine', () => {
    const text = `name ${'a'.repeat(63)} name ${'b'.repeat(64)} name "${'c'.repeat(100)}"`;
    const { problems } = lexMenu(text);
    assert.deepEqual(problems.map((p) => [p.code, p.severity, p.end - p.start]), [['menu-word-too-long', 'error', 64]]);
  });

  it('warns once per run about "_" joined to unquoted text, naming what the engine reads', () => {
    const text = 'name My_Menu_1 name "Quoted_Name" -- a_b\n`x_y = 1\n` _ __ v_';
    const { problems } = lexMenu(text);
    assert.deepEqual(problems.map((p) => [p.code, p.severity, text.slice(p.start, p.end)]), [
      ['menu-unquoted-underscore', 'warning', 'My_Menu_1'],
      ['menu-unquoted-underscore', 'warning', 'v_'],
    ]);
    assert.equal(problems[0]?.message, 'The engine skips "_" in unquoted text, so My_Menu_1 is read as My Menu 1. Quote it: "My_Menu_1".');
  });

  it('reports an unterminated inline Lua block and stops', () => {
    const { tokens: found, problems } = lexMenu('a `b c');
    assert.equal(found.length, 1);
    assert.deepEqual(problems.map((p) => [p.code, p.start, p.end]), [['menu-unterminated-block', 2, 3]]);
  });
});

describe('lexMenu problem messages', () => {
  /** One problem of each message: unterminated block and string cannot share a text, so two texts. */
  const WORD = 'a'.repeat(64);
  const TEXTS = [`name My_Menu \`x=1\` name ${WORD}`, "name 'unterminated", "name \"unterminated", 'name `unterminated'];

  it('says the same in English with or without explicit messages', () => {
    for (const text of TEXTS) {
      assert.deepEqual(lexMenu(text, createMessages(undefined)).problems, lexMenu(text).problems);
    }
  });

  it('uses the requested locale, keeping codes and offsets', () => {
    const english = lexMenu(TEXTS[0] ?? '');
    const german = lexMenu(TEXTS[0] ?? '', createMessages('de'));
    const shape = (problem: Problem): unknown[] => [problem.code, problem.severity, problem.start, problem.end];
    assert.deepEqual(german.problems.map(shape), english.problems.map(shape));
    assert.equal(
      german.problems[0]?.message,
      'Die Engine überspringt "_" in Text ohne Anführungszeichen, daher wird My_Menu als My Menu gelesen. Setzen Sie es in Anführungszeichen: "My_Menu".',
    );
  });

  it('translates every message in every locale, with no placeholder left over', () => {
    for (const locale of LOCALES) {
      const messages = createMessages(locale);
      for (const text of TEXTS) {
        const english = lexMenu(text).problems.map((problem) => problem.message);
        const localized = lexMenu(text, messages).problems.map((problem) => problem.message);
        assert.equal(localized.length, english.length);
        localized.forEach((message, index) => {
          assert.notEqual(message, english[index], `${locale}: ${message}`);
          assert.doesNotMatch(message, /\{\d+\}/, `${locale}: ${message}`);
        });
      }
    }
  });

  it('names the quote that is missing in the message of an unterminated string', () => {
    assert.equal(lexMenu(TEXTS[1] ?? '').problems[0]?.message, 'Unterminated string: missing closing "\'".');
    assert.equal(lexMenu(TEXTS[2] ?? '').problems[0]?.message, 'Unterminated string: missing closing \'"\'.');
  });
});
