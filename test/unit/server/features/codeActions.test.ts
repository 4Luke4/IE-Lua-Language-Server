import assert from 'node:assert/strict';
import { CodeActionKind, type CodeAction, type Diagnostic } from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { codeActions as compute, CODE_ACTION_KINDS, supportsCodeActionLiterals, wanted, type CodeActionDeps, type Pause } from '../../../../src/server/features/codeActions.ts';
import { parseDocument } from '../../../../src/server/syntax/document.ts';
import { documentKind } from '../../../../src/server/validation/validateText.ts';
import { createMessages } from '../../../../src/server/l10n.ts';
import { DIAGNOSTIC_SOURCE, FIX_ALL_KIND } from '../../../../src/shared/protocol.ts';

const deps: CodeActionDeps = {
  messages: createMessages(undefined),
  documentChanges: false,
  parsed: (document) => Promise.resolve(parseDocument(document.getText(), documentKind(document.uri, document.languageId), 'lua52')),
};

function menu(text: string, version = 1): TextDocument {
  return TextDocument.create('file:///w/UI.MENU', 'ie-menu', version, text);
}

/** The diagnostic the server publishes for `[start, end)` of `document`. */
function diagnostic(document: TextDocument, start: number, end: number, code: string, source = DIAGNOSTIC_SOURCE): Diagnostic {
  return { range: { start: document.positionAt(start), end: document.positionAt(end) }, code, source, message: '' };
}

/** The result of `codeActions`, which must not have been stopped. */
async function codeActions(
  document: TextDocument,
  params: Parameters<typeof compute>[1],
  dependencies: CodeActionDeps,
  pause?: Pause,
): Promise<{ actions: CodeAction[]; refused: string[] }> {
  const result = await compute(document, params, dependencies, pause);
  assert.ok(result, 'stopped');
  return result;
}

/** `title → new text of each edit` of each action. */
function summary(actions: CodeAction[]): string[] {
  return actions.map((action) => {
    const edits = Object.values(action.edit?.changes ?? {}).flat();
    return `${action.title} [${String(action.kind)}] ${edits.map((edit) => JSON.stringify(edit.newText)).join(' ')}`;
  });
}

describe('server/features/codeActions', () => {
  it('advertises quick fixes and the IE Lua fix-all kind, only to clients that accept CodeAction literals', () => {
    assert.deepEqual([...CODE_ACTION_KINDS], ['quickfix', 'source.fixAll.ieLua']);
    assert.equal(FIX_ALL_KIND, 'source.fixAll.ieLua');
    assert.equal(supportsCodeActionLiterals({ codeActionKind: { valueSet: [] } }), true);
    assert.equal(supportsCodeActionLiterals(undefined), false);
  });

  it('filters by kind as LSP does: a requested kind includes its sub-kinds', () => {
    assert.equal(wanted(CodeActionKind.QuickFix, undefined), true);
    assert.equal(wanted(FIX_ALL_KIND, undefined), false);
    for (const only of [['source'], ['source.fixAll'], [FIX_ALL_KIND]]) {
      assert.equal(wanted(FIX_ALL_KIND, only), true, only.join());
      assert.equal(wanted(CodeActionKind.QuickFix, only), false, only.join());
    }
    assert.equal(wanted(FIX_ALL_KIND, ['source.fix']), false);
    assert.equal(wanted(FIX_ALL_KIND, ['source.organizeImports']), false);
    assert.equal(wanted(CodeActionKind.QuickFix, ['quickfix']), true);
  });

  it('offers the fix of a published diagnostic, preferred and linked to it', async () => {
    const document = menu('name My_Menu');
    const published = diagnostic(document, 5, 12, 'menu-unquoted-underscore');
    const { actions, refused } = await codeActions(document, { context: { diagnostics: [published] } }, deps);
    assert.deepEqual(refused, []);
    assert.deepEqual(summary(actions), ['Enclose in quotes [quickfix] "\\"My_Menu\\""']);
    const [action] = actions;
    assert.ok(action);
    assert.equal(action.isPreferred, true);
    assert.deepEqual(action.diagnostics, [published]);
  });

  it('inserts a space before a closing backtick', async () => {
    const document = menu('`x = 1`');
    const { actions } = await codeActions(document, { context: { diagnostics: [diagnostic(document, 5, 6, 'menu-inline-lua-last-character')] } }, deps);
    assert.deepEqual(summary(actions), ['Insert a space before the closing backtick [quickfix] " "']);
  });

  it('adds a fix for every problem of the code when there are several, once', async () => {
    const document = menu('a_b c_d');
    const both = [diagnostic(document, 0, 3, 'menu-unquoted-underscore'), diagnostic(document, 4, 7, 'menu-unquoted-underscore')];
    const { actions } = await codeActions(document, { context: { diagnostics: both } }, deps);
    assert.deepEqual(summary(actions), [
      'Enclose in quotes [quickfix] "\\"a_b\\""',
      'Fix all menu-unquoted-underscore problems [quickfix] "\\"a_b\\"" "\\"c_d\\""',
      'Enclose in quotes [quickfix] "\\"c_d\\""',
    ]);
  });

  it('ignores diagnostics that are stale, from another source or without a fix', async () => {
    const document = menu('  name My_Menu "open');
    const diagnostics = [
      // Published before two spaces were typed at the start.
      diagnostic(document, 5, 12, 'menu-unquoted-underscore'),
      diagnostic(document, 7, 14, 'menu-unquoted-underscore', 'other linter'),
      diagnostic(document, 15, 16, 'menu-unterminated-string'),
      diagnostic(document, 0, 1, 'lua-syntax'),
    ];
    assert.deepEqual((await codeActions(document, { context: { diagnostics } }, deps)).actions, []);
  });

  it('fixes every fixable problem with source.fixAll.ieLua, whether or not diagnostics were published', async () => {
    const document = menu('name My_Menu\narea 10_0 0 1 1\n`x = 1`');
    for (const only of [['source'], ['source.fixAll'], [FIX_ALL_KIND]]) {
      const { actions } = await codeActions(document, { context: { diagnostics: [], only } }, deps);
      assert.deepEqual(summary(actions), ['Fix all IE Lua auto-fixable problems [source.fixAll.ieLua] "\\"My_Menu\\"" " "'], only.join());
    }
  });

  it('returns no fix-all action when nothing can be fixed', async () => {
    const document = menu('area 10_0 0 1 1');
    assert.deepEqual((await codeActions(document, { context: { diagnostics: [], only: ['source'] } }, deps)).actions, []);
  });

  it('returns no quick fixes when only source actions are requested, and no source action otherwise', async () => {
    const document = menu('name My_Menu');
    const published = [diagnostic(document, 5, 12, 'menu-unquoted-underscore')];
    assert.deepEqual(summary((await codeActions(document, { context: { diagnostics: published, only: ['source'] } }, deps)).actions), [
      'Fix all IE Lua auto-fixable problems [source.fixAll.ieLua] "\\"My_Menu\\""',
    ]);
    assert.deepEqual(summary((await codeActions(document, { context: { diagnostics: published } }, deps)).actions), ['Enclose in quotes [quickfix] "\\"My_Menu\\""']);
  });

  it('offers nothing for a Lua file without fixable problems, whatever its syntax errors', async () => {
    const document = TextDocument.create('file:///w/a.lua', 'lua', 1, 'local My_Menu = = 1');
    const published = [diagnostic(document, 0, 5, 'lua-syntax')];
    assert.deepEqual((await codeActions(document, { context: { diagnostics: published, only: ['source', 'quickfix'] } }, deps)).actions, []);
  });

  describe('doc comments', () => {
    const TEXT = '---@param a number\n---@param a number\n---@param z number\nfunction f(a) end\n';
    const lua = (text = TEXT) => TextDocument.create('file:///w/a.lua', 'lua', 1, text);
    const published = (document: TextDocument) => [
      diagnostic(document, 29, 30, 'doc-param-duplicate'),
      diagnostic(document, 48, 49, 'doc-param-unknown'),
    ];

    it('offers the removal of a duplicate as preferred, and of an unknown @param as not preferred', async () => {
      const document = lua();
      const { actions } = await codeActions(document, { context: { diagnostics: published(document) } }, deps);
      assert.deepEqual(
        actions.map((action) => [action.title, action.isPreferred === true, action.diagnostics?.map((d) => d.code)]),
        [
          ['Remove the duplicate @param tag', true, ['doc-param-duplicate']],
          ['Remove the @param tag for a parameter the function does not have', false, ['doc-param-unknown']],
        ],
      );
    });

    it('puts only the preferred removals in source.fixAll.ieLua', async () => {
      const document = lua();
      const { actions } = await codeActions(document, { context: { diagnostics: [], only: [FIX_ALL_KIND] } }, deps);
      assert.equal(actions.length, 1);
      const edits = Object.values(actions[0]?.edit?.changes ?? {}).flat();
      assert.deepEqual(edits.map((edit) => [edit.range.start.line, edit.range.end.line, edit.newText]), [[1, 2, '']]);
    });

    it('offers no fix-all action when every fixable problem is a removal of user text', async () => {
      const document = lua('---@param z number\nfunction f() end\n');
      assert.deepEqual((await codeActions(document, { context: { diagnostics: [], only: ['source'] } }, deps)).actions, []);
    });

    it('offers a "fix all" of a code from its own diagnostics, with every problem of the code', async () => {
      const document = lua('---@param a number\n---@param a number\n---@param a number\nfunction f(a) end\n');
      const first = diagnostic(document, 29, 30, 'doc-param-duplicate');
      const { actions } = await codeActions(document, { context: { diagnostics: [first] } }, deps);
      assert.deepEqual(summary(actions), [
        'Remove the duplicate @param tag [quickfix] ""',
        'Fix all doc-param-duplicate problems [quickfix] "" ""',
      ]);
    });

    it('ignores a diagnostic of another version of the text', async () => {
      const document = lua('local x = 1\n' + TEXT);
      assert.deepEqual((await codeActions(document, { context: { diagnostics: published(lua()) } }, deps)).actions, []);
    });

    it('fixes the doc comments of the Lua in a .menu file together with the menu problems', async () => {
      const document = menu('name My_Menu\nonOpen `\n---@param a number\n---@param a number\nfunction f(a) end\n`\n');
      const { actions, refused } = await codeActions(document, { context: { diagnostics: [], only: [FIX_ALL_KIND] } }, deps);
      assert.deepEqual(refused, []);
      assert.equal(actions.length, 1);
      assert.deepEqual(summary(actions), ['Fix all IE Lua auto-fixable problems [source.fixAll.ieLua] "\\"My_Menu\\"" ""']);
    });
  });

  it('sends versioned edits to clients that support documentChanges', async () => {
    const document = menu('name My_Menu', 7);
    const { actions } = await codeActions(document, { context: { diagnostics: [], only: [FIX_ALL_KIND] } }, { ...deps, documentChanges: true });
    assert.deepEqual(actions[0]?.edit, {
      documentChanges: [
        {
          textDocument: { uri: 'file:///w/UI.MENU', version: 7 },
          edits: [{ range: { start: { line: 0, character: 5 }, end: { line: 0, character: 12 } }, newText: '"My_Menu"' }],
        },
      ],
    });
  });

  it('ignores a stale diagnostic whose range is past the end of a line, which offsetAt would clamp', async () => {
    const document = menu('name My_Menu\nx');
    const stale: Diagnostic = { range: { start: { line: 0, character: 5 }, end: { line: 0, character: 40 } }, code: 'menu-unquoted-underscore', source: DIAGNOSTIC_SOURCE, message: '' };
    assert.deepEqual((await codeActions(document, { context: { diagnostics: [stale] } }, deps)).actions, []);
  });

  it('pauses between diagnostics and stops when the pause says so', async () => {
    const document = menu('a_b c_d e_f');
    const diagnostics = [0, 4, 8].map((start) => diagnostic(document, start, start + 3, 'menu-unquoted-underscore'));
    let pauses = 0;
    const count: Pause = () => {
      pauses++;
      return Promise.resolve(false);
    };
    await codeActions(document, { context: { diagnostics } }, deps, count);
    assert.equal(pauses, 2, 'once before each diagnostic after the first');
    assert.equal(await compute(document, { context: { diagnostics } }, deps, () => Promise.resolve(true)), undefined);
  });

  it('titles the actions in the client locale', async () => {
    const document = menu('name My_Menu');
    const german = { ...deps, messages: createMessages('de') };
    const { actions } = await codeActions(document, { context: { diagnostics: [diagnostic(document, 5, 12, 'menu-unquoted-underscore')] } }, german);
    assert.equal(actions[0]?.title, 'In Anführungszeichen setzen');
  });
});
