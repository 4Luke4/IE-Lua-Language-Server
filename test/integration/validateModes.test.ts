import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { activateExtension, closeAllEditors, fixtureUri, waitForDiagnostics, withSetting } from './helpers.ts';

// `ieLua.validate.mode` and `ieLua.validate.debounce` beyond the "type" and "save" cases of
// extension.test.ts: "manual", "saveAndType", and the debounce delay.
//
// A test that something is NOT validated cannot wait for a signal that never comes, so it waits
// `QUIET_MS` (a bounded, generous interval for the server to have acted if it were going to) and
// then looks. Tests that something IS validated wait for the diagnostics, not for a fixed time.

const QUIET_MS = 1500;
const BROKEN = 'if then end\n';

const hasError = (diagnostics: vscode.Diagnostic[]): boolean =>
  diagnostics.some((d) => d.source === 'IE Lua' && d.severity === vscode.DiagnosticSeverity.Error);

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The diagnostics of `uri` published by this extension. */
const ours = (uri: vscode.Uri): vscode.Diagnostic[] => vscode.languages.getDiagnostics(uri).filter((d) => d.source === 'IE Lua');

/** A file of the test workspace holding valid Lua, open in an editor; the file is removed by `cleanup`. */
async function openScratch(name: string): Promise<{ uri: vscode.Uri; editor: vscode.TextEditor }> {
  const uri = fixtureUri('.tmp', name);
  await vscode.workspace.fs.createDirectory(fixtureUri('.tmp'));
  await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode('local ok = 1\n'));
  const editor = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri));
  return { uri, editor };
}

async function appendBroken(editor: vscode.TextEditor): Promise<void> {
  await editor.edit((edit) => {
    edit.insert(new vscode.Position(1, 0), BROKEN);
  });
}

async function cleanup(): Promise<void> {
  await closeAllEditors();
  await vscode.workspace.fs.delete(fixtureUri('.tmp'), { recursive: true, useTrash: false });
}

suite('Validation modes and debounce', () => {
  const restores: (() => Thenable<void>)[] = [];

  suiteSetup(async () => {
    await activateExtension();
  });

  teardown(async () => {
    for (const restore of restores.splice(0).reverse()) await restore();
    await cleanup();
  });

  test('"manual" validates neither while editing nor on save, only on request', async () => {
    restores.push(await withSetting('validate.mode', 'manual'), await withSetting('validate.debounce', 0));
    const { uri, editor } = await openScratch('manual-mode.lua');
    await appendBroken(editor);
    assert.equal(await editor.document.save(), true);
    await sleep(QUIET_MS);
    assert.deepEqual(ours(uri), [], 'validated without being asked');

    await vscode.commands.executeCommand('ieLua.validateDocument', uri);
    const diagnostics = await waitForDiagnostics(uri, hasError);
    assert.equal(diagnostics[0]?.range.start.line, 1);
  });

  test('"saveAndType" validates while editing', async () => {
    restores.push(await withSetting('validate.mode', 'saveAndType'), await withSetting('validate.debounce', 0));
    const { uri, editor } = await openScratch('save-and-type-edit.lua');
    await appendBroken(editor);
    const diagnostics = await waitForDiagnostics(uri, hasError);
    assert.equal(diagnostics[0]?.range.start.line, 1);
    assert.equal(editor.document.isDirty, true, 'the file must still be unsaved: this is the editing path');
  });

  test('"saveAndType" also validates on save, without waiting for the debounce', async () => {
    // The longest debounce allowed: only a save can publish within the time asserted below.
    restores.push(await withSetting('validate.mode', 'saveAndType'), await withSetting('validate.debounce', 10000));
    const { uri, editor } = await openScratch('save-and-type-save.lua');
    await appendBroken(editor);
    const before = Date.now();
    assert.equal(await editor.document.save(), true);
    const diagnostics = await waitForDiagnostics(uri, hasError);
    assert.equal(diagnostics[0]?.range.start.line, 1);
    assert.ok(Date.now() - before < 8000, 'the save should not wait for the 10 s debounce');
  });

  test('"type" waits for the debounce before validating', async () => {
    const debounce = 3000;
    restores.push(await withSetting('validate.mode', 'type'), await withSetting('validate.debounce', debounce));
    const { uri, editor } = await openScratch('debounce.lua');
    const before = Date.now();
    await appendBroken(editor);
    await sleep(300);
    assert.deepEqual(ours(uri), [], 'validated before the debounce elapsed');
    await waitForDiagnostics(uri, hasError);
    assert.ok(Date.now() - before >= debounce - 100, 'validated before the debounce elapsed');
  });
});
