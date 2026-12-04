import type { CancellationToken, Connection, Diagnostic, TextDocuments } from 'vscode-languageserver/node';
import { DiagnosticSeverity } from 'vscode-languageserver/node';
import type { TextDocument } from 'vscode-languageserver-textdocument';
import { DIAGNOSTIC_SOURCE, ValidateDocumentRequest, type ValidateDocumentResult } from '../../shared/protocol.ts';
import { validatesOnSave, validatesOnType } from '../../shared/settings.ts';
import { checkDocComments } from '../docComments/check.ts';
import type { ParsedDocumentCache } from '../documentCache.ts';
import type { Messages } from '../l10n.ts';
import type { SettingsStore } from '../settingsStore.ts';
import { Debouncer, type Timers } from '../validation/debouncer.ts';
import type { Runtime } from '../../shared/settings.ts';
import type { LuaChecker } from '../validation/checker.ts';
import { documentKind, validateText } from '../validation/validateText.ts';

export interface DiagnosticsDeps {
  /** The syntax checker for `ieLua.runtime.lua`. */
  readonly checker: (runtime: Runtime) => Promise<LuaChecker>;
  /** Parse results, for the doc-comment checks. */
  readonly cache: ParsedDocumentCache;
  /** Messages in the client's locale (doc-comment problems). */
  readonly messages: Messages;
  readonly settings: SettingsStore;
  readonly timers: Timers;
}

/**
 * Publishes syntax diagnostics, and the problems of LuaCATS doc comments
 * (docComments/check.ts), according to `ieLua.validate.mode`:
 *
 * | mode          | on open/edit (debounced) | on save | `ieLua/validateDocument` |
 * | ------------- | ------------------------ | ------- | ------------------------ |
 * | `manual`      |                          |         | ✓                        |
 * | `save`        |                          | ✓       | ✓                        |
 * | `type`        | ✓                        |         | ✓                        |
 * | `saveAndType` | ✓                        | ✓       | ✓                        |
 *
 * Syntax is checked by the compiler of `ieLua.runtime.lua`, read per document. When
 * that setting changes, open documents whose diagnostics came from the other compiler
 * are checked again in every mode: they were already requested, and leaving errors
 * from a compiler the user switched away from would be wrong.
 */
export interface DiagnosticsFeature {
  /** Handles `workspace/didChangeConfiguration` (the server owns the single handler). */
  configurationChanged(settings: unknown): void;
}

export function register(connection: Connection, documents: TextDocuments<TextDocument>, deps: DiagnosticsDeps): DiagnosticsFeature {
  const debouncer = new Debouncer<string>(deps.timers);
  /** Document version and runtime whose diagnostics were last published, per URI. */
  const published = new Map<string, { readonly version: number; readonly runtime: Runtime }>();

  const publish = async (uri: string, token?: CancellationToken): Promise<ValidateDocumentResult> => {
    const { runtime } = await deps.settings.get(uri);
    const lua = await deps.checker(runtime.lua);
    const document = documents.get(uri);
    if (!document || token?.isCancellationRequested) {
      return { validated: false, diagnosticCount: 0 };
    }
    const problems = [...validateText(document.getText(), documentKind(uri, document.languageId), lua, deps.messages), ...checkDocComments(deps.cache.get(document, runtime.lua), deps.messages)];
    const diagnostics: Diagnostic[] = problems.map((problem) => ({
      range: { start: document.positionAt(problem.start), end: document.positionAt(problem.end) },
      severity: problem.severity === 'warning' ? DiagnosticSeverity.Warning : DiagnosticSeverity.Error,
      source: DIAGNOSTIC_SOURCE,
      code: problem.code,
      message: problem.message,
    }));
    // The document may have been closed while awaiting; don't resurrect its diagnostics.
    if (documents.get(uri) !== document) {
      return { validated: false, diagnosticCount: 0 };
    }
    published.set(uri, { version: document.version, runtime: runtime.lua });
    await connection.sendDiagnostics({ uri, version: document.version, diagnostics });
    return { validated: true, diagnosticCount: diagnostics.length };
  };

  const report = (uri: string) => (error: unknown) => {
    connection.console.error(`Validating ${uri} failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  };

  documents.onDidChangeContent(({ document }) => {
    const { uri } = document;
    deps.settings
      .get(uri)
      .then(({ validate }) => {
        if (validatesOnType(validate.mode)) {
          debouncer.schedule(uri, validate.debounce, () => {
            publish(uri).catch(report(uri));
          });
        }
      })
      .catch(report(uri));
  });

  documents.onDidSave(({ document }) => {
    const { uri } = document;
    deps.settings
      .get(uri)
      .then(async ({ validate }) => {
        if (validatesOnSave(validate.mode) && published.get(uri)?.version !== document.version) {
          debouncer.cancel(uri);
          await publish(uri);
        }
      })
      .catch(report(uri));
  });

  documents.onDidClose(({ document }) => {
    const { uri } = document;
    debouncer.cancel(uri);
    published.delete(uri);
    deps.settings.forget(uri);
    connection.sendDiagnostics({ uri, diagnostics: [] }).catch(report(uri));
  });

  connection.onRequest(ValidateDocumentRequest, async ({ uri }, token) => {
    try {
      debouncer.cancel(uri);
      return await publish(uri, token);
    } catch (error) {
      report(uri)(error);
      return { validated: false, diagnosticCount: 0 };
    }
  });

  const configurationChanged = (settings: unknown): void => {
    deps.settings.changed(settings);
    // A switch to a `type` mode should take effect without waiting for the next edit.
    for (const document of documents.all()) {
      const { uri } = document;
      deps.settings
        .get(uri)
        .then(({ validate, runtime }) => {
          const last = published.get(uri);
          if (last !== undefined && last.runtime !== runtime.lua) {
            debouncer.cancel(uri);
            publish(uri).catch(report(uri));
            return;
          }
          if (validatesOnType(validate.mode) && last?.version !== document.version) {
            debouncer.schedule(uri, validate.debounce, () => {
              publish(uri).catch(report(uri));
            });
          }
        })
        .catch(report(uri));
    }
  };

  connection.onShutdown(() => {
    debouncer.dispose();
  });

  return { configurationChanged };
}
