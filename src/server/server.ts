// IE Lua language server. Runs as its own Node process: VS Code starts it over
// IPC (`--node-ipc`); other editors start it with `--stdio` (see docs/editors/).
// `createConnection` picks the transport from those command-line flags.
import * as path from 'node:path';
import {
  createConnection,
  DidChangeConfigurationNotification,
  DidChangeWatchedFilesNotification,
  FileChangeType,
  ProposedFeatures,
  TextDocuments,
  TextDocumentSyncKind,
  WatchKind,
} from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { DEFAULT_SETTINGS, type Runtime } from '../shared/settings.ts';
import { ParsedDocumentCache } from './documentCache.ts';
import * as codeActions from './features/codeActions.ts';
import * as completion from './features/completion.ts';
import * as definition from './features/definition.ts';
import * as diagnostics from './features/diagnostics.ts';
import * as documentSymbols from './features/documentSymbols.ts';
import * as foldingRanges from './features/foldingRanges.ts';
import * as formatting from './features/formatting.ts';
import * as hover from './features/hover.ts';
import { markupFormat } from './features/markup.ts';
import * as references from './features/references.ts';
import * as rename from './features/rename.ts';
import * as semanticTokens from './features/semanticTokens.ts';
import * as signatureHelp from './features/signatureHelp.ts';
import { analyzeFile, type IndexedFileFacts } from './features/workspaceFiles.ts';
import * as workspaceSymbols from './features/workspaceSymbols.ts';
import { createMessages } from './l10n.ts';
import { SettingsStore } from './settingsStore.ts';
import type { LuaChecker } from './validation/checker.ts';
import { loadLua52 } from './validation/lua52.ts';
import { loadLuaJit } from './validation/luajit.ts';
import { nodeFileSystem } from './workspace/nodeFileSystem.ts';
import { WorkspaceIndex } from './workspace/workspaceIndex.ts';

const connection = createConnection(ProposedFeatures.all);
const documents = new TextDocuments(TextDocument);
/** Syntax trees shared by the features, one per open document version. */
const parsed = new ParsedDocumentCache();
documents.onDidClose(({ document }) => {
  parsed.delete(document.uri);
});

/** Lua 5.2, the default, is loaded at once; LuaJIT on first use (`ieLua.runtime.lua: luajit`). */
const lua52 = loadLua52();
lua52.catch((error: unknown) => {
  connection.console.error(`Loading the Lua 5.2 compiler failed; syntax diagnostics are unavailable: ${String(error)}`);
});
let luajit: Promise<LuaChecker> | undefined;
const checker = (runtime: Runtime): Promise<LuaChecker> => {
  if (runtime === 'lua52') return lua52;
  if (!luajit) {
    luajit = loadLuaJit();
    luajit.catch((error: unknown) => {
      connection.console.error(`Loading the LuaJIT parser failed; syntax diagnostics are unavailable with ieLua.runtime.lua "luajit": ${String(error)}`);
    });
  }
  return luajit;
};

let configurationPull = false;
let watchedFilesRegistration = false;
let workspaceFolderChanges = false;
/** Formatting requests registered in `initialized`, for Lua and .menu documents. */
let formattingRegistration: formatting.FormattingRegistration = { document: false, range: false, onType: false };
/** Workspace folder URIs, kept up to date from `workspace/didChangeWorkspaceFolders`. */
let folders: string[] = [];

/** Per-resource settings, created in `initialize` (the index reads them only after `initialized`). */
let settingsStore: SettingsStore | undefined;

/** Lua and .menu files of the workspace folders, for workspace symbols, definitions and references. */
const index = new WorkspaceIndex<IndexedFileFacts, Runtime>({
  fs: nodeFileSystem,
  path,
  analyze: analyzeFile,
  // Files that are not open are parsed for the `ieLua.runtime.lua` of their folder.
  analysisOptions: async (folderUri) => (settingsStore ? (await settingsStore.get(folderUri)).runtime.lua : DEFAULT_SETTINGS.runtime.lua),
  filesExclude: async (folderUri) => {
    if (!configurationPull) return undefined;
    try {
      return (await connection.workspace.getConfiguration({ scopeUri: folderUri, section: 'files.exclude' })) as unknown;
    } catch (error) {
      connection.console.error(`Reading "files.exclude" for ${folderUri} failed: ${String(error)}`);
      return undefined;
    }
  },
  yieldToEventLoop: () => new Promise((resolve) => setImmediate(resolve)),
  log: (message) => {
    connection.console.log(message);
  },
});
// A closed document may have unsaved changes the disk version lacks: index the saved file again.
documents.onDidClose(({ document }) => {
  index.fileChanged(document.uri);
});

connection.onInitialize((params) => {
  const workspace = params.capabilities.workspace;
  configurationPull = workspace?.configuration === true;
  watchedFilesRegistration = workspace?.didChangeWatchedFiles?.dynamicRegistration === true;
  workspaceFolderChanges = workspace?.workspaceFolders === true;
  // Null or absent when no folder is open or the client does not support workspace folders
  // (the deprecated rootUri is not used): then only open documents are searched.
  folders = params.workspaceFolders?.map((folder) => folder.uri) ?? [];
  /** The server's messages in the client's display language. */
  const messages = createMessages(params.locale);
  /** One store for every feature, so that a settings change drops each cached value once. */
  const settings = new SettingsStore(connection, configurationPull, params.initializationOptions);
  settingsStore = settings;
  const diagnosticsFeature = diagnostics.register(connection, documents, {
    checker,
    cache: parsed,
    messages,
    settings,
    timers: { setTimeout, clearTimeout: (handle) => { clearTimeout(handle as NodeJS.Timeout); } },
  });
  documentSymbols.register(connection, documents, {
    cache: parsed,
    settings,
    hierarchical: params.capabilities.textDocument?.documentSymbol?.hierarchicalDocumentSymbolSupport === true,
  });
  const folding = params.capabilities.textDocument?.foldingRange;
  foldingRanges.register(connection, documents, {
    cache: parsed,
    settings,
    rangeLimit: folding?.rangeLimit,
    kinds: folding?.foldingRangeKind?.valueSet,
  });
  definition.register(connection, documents, { cache: parsed, settings, index });
  references.register(connection, documents, { cache: parsed, settings, index });
  const documentChanges = workspace?.workspaceEdit?.documentChanges === true;
  rename.register(connection, documents, { cache: parsed, settings, documentChanges });
  const codeActionLiterals = codeActions.supportsCodeActionLiterals(params.capabilities.textDocument?.codeAction?.codeActionLiteralSupport);
  if (codeActionLiterals) {
    codeActions.register(connection, documents, {
      messages,
      documentChanges,
      parsed: async (document) => parsed.get(document, (await settings.get(document.uri)).runtime.lua),
    });
  }
  workspaceSymbols.register(connection, documents, { cache: parsed, settings, index });
  const semanticTokensFeature = semanticTokens.register(
    connection,
    documents,
    { cache: parsed, settings },
    workspace?.semanticTokens?.refreshSupport === true,
  );
  formatting.register(connection, documents, { cache: parsed, settings });
  formattingRegistration = formatting.dynamicRegistration(params.capabilities.textDocument);
  hover.register(connection, documents, {
    cache: parsed,
    settings,
    format: markupFormat(params.capabilities.textDocument?.hover?.contentFormat),
    messages,
  });
  const completionCapabilities = params.capabilities.textDocument?.completion;
  completion.register(connection, documents, {
    cache: parsed,
    settings,
    format: markupFormat(completionCapabilities?.completionItem?.documentationFormat),
    insertReplace: completionCapabilities?.completionItem?.insertReplaceSupport === true,
    defaultEditRange: completionCapabilities?.completionList?.itemDefaults?.includes('editRange') === true,
    messages,
  });
  signatureHelp.register(connection, documents, {
    cache: parsed,
    settings,
    ...signatureHelp.clientOptions(params.capabilities.textDocument?.signatureHelp),
    messages,
  });
  // One handler per notification: settings changes go to every feature that needs them.
  connection.onDidChangeConfiguration(({ settings }) => {
    // Diagnostics first: it drops the shared store's cached settings (SettingsStore.changed).
    diagnosticsFeature.configurationChanged(settings);
    index.settingsChanged();
    semanticTokensFeature.configurationChanged();
  });
  const prepareRename = params.capabilities.textDocument?.rename?.prepareSupport === true;
  return {
    capabilities: {
      textDocumentSync: {
        openClose: true,
        change: TextDocumentSyncKind.Incremental,
        save: { includeText: false },
      },
      documentSymbolProvider: { label: 'IE Lua' },
      foldingRangeProvider: true,
      definitionProvider: true,
      referencesProvider: true,
      // Without prepareSupport the client must not be sent `prepareProvider` (LSP 3.17).
      renameProvider: prepareRename ? { prepareProvider: true } : true,
      workspaceSymbolProvider: true,
      hoverProvider: true,
      completionProvider: { triggerCharacters: [...completion.TRIGGER_CHARACTERS], resolveProvider: true },
      signatureHelpProvider: { triggerCharacters: [...signatureHelp.TRIGGER_CHARACTERS], retriggerCharacters: [...signatureHelp.RETRIGGER_CHARACTERS] },
      ...(codeActionLiterals ? { codeActionProvider: { codeActionKinds: [...codeActions.CODE_ACTION_KINDS] } } : {}),
      semanticTokensProvider: { legend: semanticTokens.LEGEND, full: { delta: true }, range: true },
      ...formatting.staticCapabilities(formattingRegistration),
      ...(workspaceFolderChanges ? { workspace: { workspaceFolders: { supported: true, changeNotifications: true } } } : {}),
    },
    serverInfo: { name: 'IE Lua Language Server' },
  };
});

connection.onInitialized(() => {
  if (configurationPull) {
    // Ask the client to notify us when settings change, so cached values are dropped.
    connection.client.register(DidChangeConfigurationNotification.type, undefined).catch((error: unknown) => {
      connection.console.warn(`Could not register for configuration changes: ${String(error)}`);
    });
  }
  if (watchedFilesRegistration) {
    // LSP glob patterns are case-sensitive; `[]` ranges match the extensions in any letter case.
    // `**/*` (create and delete only) reports folders moved in or deleted, whose files get no events.
    const watchers = [
      { globPattern: '**/*.[lL][uU][aA]' },
      { globPattern: '**/*.[mM][eE][nN][uU]' },
      { globPattern: '**/*', kind: WatchKind.Create | WatchKind.Delete },
    ];
    connection.client.register(DidChangeWatchedFilesNotification.type, { watchers }).catch((error: unknown) => {
      connection.console.warn(`Could not register file watchers; files changed outside the editor are indexed again only on restart: ${String(error)}`);
    });
  }
  formatting.registerDynamically(connection, formattingRegistration);
  if (workspaceFolderChanges) {
    connection.workspace.onDidChangeWorkspaceFolders(({ added, removed }) => {
      const gone = new Set(removed.map((folder) => folder.uri));
      folders = [...folders.filter((uri) => !gone.has(uri)), ...added.map((folder) => folder.uri)];
      index.setFolders(folders);
    });
  }
  // Requests to the client (files.exclude) are allowed only after `initialized`.
  index.setFolders(folders);
});

connection.onDidChangeWatchedFiles(({ changes }) => {
  // Both watchers can report the same file: handle each URI once, with its last change.
  const latest = new Map(changes.map((change) => [change.uri, change.type]));
  for (const [uri, type] of latest) {
    if (type === FileChangeType.Deleted) index.fileDeleted(uri);
    else index.fileChanged(uri);
  }
});

documents.listen(connection);
connection.listen();
