import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { activateExtension, closeAllEditors, openFixture } from './helpers.ts';

/**
 * The signature help right after the `occurrence`-th (0-based) `needle` of a
 * fixture, or `undefined` when no provider has anything to say.
 */
async function signatureAt(file: string, needle: string, occurrence = 0, trigger = '('): Promise<vscode.SignatureHelp | undefined> {
  const uri = await openFixture(file);
  const document = await vscode.workspace.openTextDocument(uri);
  const text = document.getText();
  let offset = -1;
  for (let i = 0; i <= occurrence; i++) {
    offset = text.indexOf(needle, offset + 1);
    assert.ok(offset >= 0, `"${needle}" #${String(i)} not found in ${file}`);
  }
  const help = await vscode.commands.executeCommand<vscode.SignatureHelp | undefined>(
    'vscode.executeSignatureHelpProvider',
    uri,
    document.positionAt(offset + needle.length),
    trigger,
  );
  return help ?? undefined;
}

suite('Signature help', () => {
  suiteSetup(async () => {
    await activateExtension();
  });

  teardown(async () => {
    await closeAllEditors();
  });

  test('quotes the manual heading and highlights the argument the cursor is in', async () => {
    const help = await signatureAt('signature.lua', 'string.format("%d of %d", ', 0, ',');
    assert.ok(help, 'no signature help');
    const [signature] = help.signatures;
    assert.ok(signature, 'no signature');
    assert.equal(signature.label, 'string.format (formatstring, ···)');
    assert.equal(help.activeParameter, 1);
    assert.deepEqual(signature.parameters.map((parameter) => parameter.label), [
      [15, 27],
      [29, 32],
    ]);
  });

  test('describes a function of the document, with the @param entry of the parameter', async () => {
    const help = await signatureAt('signature.lua', 'add(1, ', 0, ',');
    assert.ok(help, 'no signature help');
    const [signature] = help.signatures;
    assert.ok(signature, 'no signature');
    assert.equal(signature.label, 'local function add(a, b)');
    assert.equal(help.activeParameter, 1);
    const documentation = signature.parameters[1]?.documentation;
    assert.ok(documentation instanceof vscode.MarkdownString, 'expected Markdown parameter documentation');
    assert.ok(documentation.value.includes('The second number'), documentation.value);
  });

  test('works in a call that is not closed yet', async () => {
    const help = await signatureAt('signature.lua', 'print(add(');
    assert.equal(help?.signatures[0]?.label, 'local function add(a, b)');
    assert.equal(help.activeParameter, 0);
  });

  test('has nothing to say outside a call', async () => {
    assert.equal(await signatureAt('signature.lua', 'return a + b', 0, ' '), undefined);
  });
});
