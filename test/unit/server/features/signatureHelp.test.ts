import assert from 'node:assert/strict';
import { MarkupKind } from 'vscode-languageserver/node';
import { clientOptions, toSignatureHelp } from '../../../../src/server/features/signatureHelp.ts';
import type { Signature } from '../../../../src/server/signatureHelp/signature.ts';

const signature: Signature = {
  label: 'f(a, b)',
  parameters: [
    { start: 2, end: 3, documentation: 'first' },
    { start: 5, end: 6 },
  ],
  documentation: 'doc',
  activeParameter: 1,
};
const options = { format: 'markdown', labelOffsets: true, noActiveParameter: true } as const;

describe('server/features/signatureHelp', () => {
  describe('toSignatureHelp', () => {
    it('uses offsets into the label when the client supports them, else the parameter text', () => {
      const withOffsets = toSignatureHelp(signature, options);
      assert.deepEqual(withOffsets.signatures[0]?.parameters?.map((p) => p.label), [[2, 3], [5, 6]]);
      const withText = toSignatureHelp(signature, { ...options, labelOffsets: false });
      assert.deepEqual(withText.signatures[0]?.parameters?.map((p) => p.label), ['a', 'b']);
    });

    it('answers in the format the client prefers', () => {
      assert.deepEqual(toSignatureHelp(signature, options).signatures[0]?.documentation, { kind: MarkupKind.Markdown, value: 'doc' });
      assert.deepEqual(toSignatureHelp(signature, { ...options, format: 'plaintext' }).signatures[0]?.parameters?.[0]?.documentation, { kind: MarkupKind.PlainText, value: 'first' });
    });

    it('names the active parameter, and no parameter only where the client can be told so', () => {
      assert.equal(toSignatureHelp(signature, options).activeParameter, 1);
      const none = { ...signature, activeParameter: undefined };
      assert.equal(toSignatureHelp(none, options).activeParameter, null);
      assert.equal('activeParameter' in toSignatureHelp(none, { ...options, noActiveParameter: false }), false);
    });
  });

  describe('clientOptions', () => {
    it('reads what the client supports, with plain text and offsets off by default', () => {
      assert.deepEqual(clientOptions(undefined), { format: 'plaintext', labelOffsets: false, noActiveParameter: false });
      assert.deepEqual(
        clientOptions({ signatureInformation: { documentationFormat: [MarkupKind.Markdown], parameterInformation: { labelOffsetSupport: true }, noActiveParameterSupport: true } }),
        options,
      );
    });
  });
});
