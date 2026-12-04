import type { Connection, ParameterInformation, SignatureHelp, SignatureHelpClientCapabilities, TextDocuments } from 'vscode-languageserver/node';
import { MarkupKind } from 'vscode-languageserver/node';
import type { TextDocument } from 'vscode-languageserver-textdocument';
import type { ParsedDocumentCache } from '../documentCache.ts';
import type { HoverFormat } from '../hover/render.ts';
import { library } from '../hover/knowledge.ts';
import type { Messages } from '../l10n.ts';
import { signatureAt, type Signature } from '../signatureHelp/signature.ts';
import { markupFormat } from './markup.ts';
import { openDocument, type RuntimeSettings } from './openDocument.ts';

/** What the client can show, from its `textDocument.signatureHelp` capabilities. */
export interface SignatureHelpClientOptions {
  readonly format: HoverFormat;
  /** `ParameterInformation.label` may be `[start, end]` offsets into the signature label. */
  readonly labelOffsets: boolean;
  /** `SignatureHelp.activeParameter` may be `null`: no parameter is active. */
  readonly noActiveParameter: boolean;
}

export interface SignatureHelpDeps extends SignatureHelpClientOptions {
  readonly cache: ParsedDocumentCache;
  /** `ieLua.runtime.lua` decides which libraries are described. */
  readonly settings: RuntimeSettings;
  /** Messages in the client's locale. */
  readonly messages: Messages;
}

/** Typed `(` and `,` start signature help; typing `)` shows the enclosing call again. */
export const TRIGGER_CHARACTERS: readonly string[] = ['(', ','];
export const RETRIGGER_CHARACTERS: readonly string[] = [')'];

export function clientOptions(capabilities: SignatureHelpClientCapabilities | undefined): SignatureHelpClientOptions {
  return {
    format: markupFormat(capabilities?.signatureInformation?.documentationFormat),
    labelOffsets: capabilities?.signatureInformation?.parameterInformation?.labelOffsetSupport === true,
    noActiveParameter: capabilities?.signatureInformation?.noActiveParameterSupport === true,
  };
}

/** The LSP form of a signature, in the label form the client supports. */
export function toSignatureHelp(signature: Signature, options: SignatureHelpClientOptions): SignatureHelp {
  const markup = (value: string): { kind: typeof MarkupKind.Markdown | typeof MarkupKind.PlainText; value: string } => ({
    kind: options.format === 'markdown' ? MarkupKind.Markdown : MarkupKind.PlainText,
    value,
  });
  const parameters = signature.parameters.map(({ start, end, documentation }): ParameterInformation => ({
    label: options.labelOffsets ? [start, end] : signature.label.slice(start, end),
    ...(documentation === undefined ? {} : { documentation: markup(documentation) }),
  }));
  const { activeParameter } = signature;
  return {
    signatures: [{ label: signature.label, ...(signature.documentation === undefined ? {} : { documentation: markup(signature.documentation) }), parameters }],
    activeSignature: 0,
    // Without the `null` form a client takes a missing index for the first parameter, so no highlight is not expressible.
    ...(activeParameter !== undefined ? { activeParameter } : options.noActiveParameter ? { activeParameter: null } : {}),
  };
}

/** `textDocument/signatureHelp` (see src/server/signatureHelp/). */
export function register(connection: Connection, documents: TextDocuments<TextDocument>, deps: SignatureHelpDeps): void {
  connection.onSignatureHelp(async ({ textDocument, position }, token): Promise<SignatureHelp | null> => {
    try {
      const open = await openDocument(documents, textDocument.uri, deps.settings, () => token.isCancellationRequested);
      if (!open) {
        return null;
      }
      const { document, runtime } = open;
      const signature = signatureAt(deps.cache.get(document, runtime), document.offsetAt(position), library(runtime), deps.format, deps.messages);
      return signature ? toSignatureHelp(signature, deps) : null;
    } catch (error) {
      connection.console.error(`Signature help for ${textDocument.uri} failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
      return null;
    }
  });
}
