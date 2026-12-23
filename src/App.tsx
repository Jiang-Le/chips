import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EditorSelection, EditorState, type Extension } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import { openSearchPanel, selectNextOccurrence } from "@codemirror/search";
import { addCursorAbove, addCursorBelow, redo, undo } from "@codemirror/commands";
import { APP_SHORTCUT_COMMANDS, type AppCommandId } from "./commands";
import {
  activateDocumentInGroup,
  createEditorWorkspace,
  documentViewCount,
  getEditorGroup,
  insertDocumentInGroup,
  moveDocumentToGroup,
  removeDocumentFromAllGroups,
  removeDocumentFromGroup,
  splitEditorGroup,
  type SplitDirection,
} from "./editor/groups";
import { buildOutline, languageExtension, languageFromFile } from "./editor/languages";
import { chipsTheme } from "./editor/theme";
import {
  chooseAndReadFile,
  chooseDirectory,
  confirmDirectoryEntryRemoval,
  confirmDiscardUnsavedChanges,
  createRuntimePlugin,
  createWindow,
  deleteDirectoryEntry,
  deleteRecoverySnapshot,
  executeCommand as executeNativeCommand,
  fileExists,
  isTauri,
  loadWorkspaceSession,
  listRecoverySnapshots,
  onAppMenu,
  onDirectoryEntryRemoved,
  onDirectoryEntryRenamed,
  onFileDragDrop,
  onWindowCloseRequested,
  onRuntimePluginsChanged,
  onExternalFileChange,
  readDirectory,
  readFileAtPath,
  renameDirectoryEntry,
  revealChipsDirectory,
  revealPluginDirectory,
  saveDocumentFile,
  saveRecoverySnapshot,
  saveWorkspaceSession,
  setMenuShortcuts,
  watchFile,
  watchRuntimePluginDirectory,
} from "./native";
import { staticPlugins } from "./plugins";
import { CommandPalette, type PluginCommandEntry } from "./plugins/CommandPalette";
import { SettingsPanel } from "./settings/SettingsPanel";
import { loadRuntimePlugins, type RuntimePluginResult } from "./plugins/runtime";
import type {
  EditorCommand,
  PluginContext,
  PluginDocument,
  PluginEditorGroup,
  PluginEditorOptions,
  PluginViewOpenOptions,
  PluginSplitDirection,
  PluginView,
} from "./plugins/sdk";
import {
  canonicalizeShortcut,
  effectiveCommandContextMenu,
  effectiveCommandShortcut,
  shortcutFromKeyboardEvent,
  type CommandContextMenuOverrides,
  type CommandShortcutOverrides,
  type ShortcutCommandDefinition,
} from "./plugins/shortcuts";
import type {
  CursorInfo,
  DirectoryEntryRename,
  EditorDocument,
  EditorPreferences,
  NativeDirectoryEntry,
  NativeDirectoryListing,
  NativeTextFile,
  RecoverySnapshot,
  TextEncoding,
} from "./types";
import { createWorkspaceSession, restoreWorkspaceSession } from "./session";
import {
  COMMAND_CONTEXT_MENUS_KEY,
  COMMAND_SHORTCUTS_KEY,
  DEFAULT_PREFERENCES,
  DEFAULT_SIDEBAR_WIDTH,
  EMPTY_CURSOR,
  LANGUAGE_OPTIONS,
  MAX_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
  PREFS_KEY,
  SIDEBAR_WIDTH_KEY,
  clampSidebarWidth,
  nativeMenuAccelerator,
  storedJson,
} from "./app/config";
import { blankDocument, documentFromNative, newId, normalizeDocumentLanguage, renameDocumentPath } from "./app/documents";
import { matchesDirectoryEntryPath, renamedEntryPath, shortPath } from "./app/paths";
import { editorGroupAtPoint, fileDropClientPoint, tabDropTargetAtPoint, type PointerDrag, type TabDropTarget } from "./app/dragDrop";
import type { ClosedTab, DocumentPluginView, SidebarPanel } from "./app/types";
import { Sidebar } from "./app/components/Sidebar";
import { StatusBar } from "./app/components/StatusBar";
import { EditorWorkspaceView } from "./app/components/EditorWorkspaceView";
import { useDirectoryTree } from "./app/useDirectoryTree";
import { useChipsDirectory } from "./app/useChipsDirectory";
import {
  onAppSettingsChange,
  persistAppSettingsChange,
  publishAppSettingsChange,
  type AppSettingsChange,
} from "./app/settingsSync";

export function App() {
  const [documents, setDocuments] = useState<EditorDocument[]>([blankDocument()]);
  const [workspace, setWorkspace] = useState(() => createEditorWorkspace(documents[0].id));
  const [cursor, setCursor] = useState<CursorInfo>(EMPTY_CURSOR);
  const [preferences, setPreferences] = useState<EditorPreferences>(() => ({
    ...DEFAULT_PREFERENCES,
    ...storedJson<Partial<EditorPreferences>>(PREFS_KEY, {}),
  }));
  const [recovery, setRecovery] = useState<RecoverySnapshot[]>([]);
  const [sidebar, setSidebar] = useState<SidebarPanel | null>("chips");
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    const storedWidth = storedJson<unknown>(SIDEBAR_WIDTH_KEY, DEFAULT_SIDEBAR_WIDTH);
    return clampSidebarWidth(typeof storedWidth === "number" ? storedWidth : DEFAULT_SIDEBAR_WIDTH);
  });
  const [resizingSidebar, setResizingSidebar] = useState(false);
  const [gotoOpen, setGotoOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [systemTheme, setSystemTheme] = useState<"dark" | "light">(() => (
    window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"
  ));
  const [gotoLine, setGotoLine] = useState("");
  const [commandMenu, setCommandMenu] = useState(false);
  const [commandSearchRequest, setCommandSearchRequest] = useState(0);
  const [shortcutOverrides, setShortcutOverrides] = useState<CommandShortcutOverrides>(() => (
    storedJson<CommandShortcutOverrides>(COMMAND_SHORTCUTS_KEY, {})
  ));
  const [contextMenuOverrides, setContextMenuOverrides] = useState<CommandContextMenuOverrides>(() => (
    storedJson<CommandContextMenuOverrides>(COMMAND_CONTEXT_MENUS_KEY, {})
  ));
  const [newPluginOpen, setNewPluginOpen] = useState(false);
  const [newPluginName, setNewPluginName] = useState("");
  const [creatingPlugin, setCreatingPlugin] = useState(false);
  const [toast, setToast] = useState<string>();
  const [externalPath, setExternalPath] = useState<string>();
  const [pluginViews, setPluginViews] = useState<Map<string, PluginView>>(() => new Map());
  const [documentPluginViews, setDocumentPluginViews] = useState<Map<string, DocumentPluginView>>(() => new Map());
  const [tabMenu, setTabMenu] = useState<{ groupId: string; documentId: string; x: number; y: number }>();
  const [editorMenu, setEditorMenu] = useState<{ groupId: string; documentId: string; x: number; y: number }>();
  const [tabDropTarget, setTabDropTarget] = useState<TabDropTarget>();
  const [tabDragPreview, setTabDragPreview] = useState<{
    sourceGroupId: string;
    documentId: string;
    name: string;
    x: number;
    y: number;
    width: number;
  }>();
  const [fileDropTargetGroupId, setFileDropTargetGroupId] = useState<string>();
  const [runtimePlugins, setRuntimePlugins] = useState<RuntimePluginResult>({ directory: "", plugins: [], errors: [], revision: 0 });
  const [pluginExtensionRevision, setPluginExtensionRevision] = useState(0);
  const [sessionReady, setSessionReady] = useState(false);
  const editorViews = useRef(new Map<string, EditorView>());
  const pointerDrag = useRef<PointerDrag | undefined>(undefined);
  const sidebarResize = useRef<{ startX: number; startWidth: number } | undefined>(undefined);
  const suppressTabClick = useRef(false);
  const ignoreFileEventsUntil = useRef(new Map<string, number>());
  const closingDocumentIds = useRef(new Set<string>());
  const closedTabs = useRef<ClosedTab[]>([]);
  const toastTimer = useRef<number | undefined>(undefined);
  const pluginReloadTimer = useRef<number | undefined>(undefined);
  const sessionSaveTimer = useRef<number | undefined>(undefined);
  const sessionSaveErrorShown = useRef(false);
  const overlayWasOpen = useRef(false);
  const pluginDocumentIds = useRef(new Map<string, string>());
  const pluginViewDocumentIds = useRef(new Map<string, string>());
  const saveDocumentRef = useRef<(documentId?: string) => Promise<boolean>>(async () => {
    throw new Error("文件保存服务尚未就绪");
  });
  const documentListeners = useRef(new Set<(documents: readonly EditorDocument[]) => void>());
  const documentsRef = useRef(documents);
  const workspaceRef = useRef(workspace);
  const preferencesRef = useRef(preferences);
  const shortcutOverridesRef = useRef(shortcutOverrides);
  const contextMenuOverridesRef = useRef(contextMenuOverrides);
  const pluginViewsRef = useRef(pluginViews);
  const documentPluginViewsRef = useRef(documentPluginViews);
  documentsRef.current = documents;
  workspaceRef.current = workspace;
  preferencesRef.current = preferences;
  shortcutOverridesRef.current = shortcutOverrides;
  contextMenuOverridesRef.current = contextMenuOverrides;
  pluginViewsRef.current = pluginViews;
  documentPluginViewsRef.current = documentPluginViews;

  const activeGroup = getEditorGroup(workspace);
  const activeId = activeGroup.activeDocumentId ?? documents[0].id;
  const activeDocument = documents.find((document) => document.id === activeId) ?? documents[0];
  const resolvedTheme = preferences.theme === "system" ? systemTheme : preferences.theme;
  const outline = useMemo(
    () => activeDocument.pluginViewKey ? [] : buildOutline(activeDocument.content, activeDocument.language),
    [activeDocument.content, activeDocument.language, activeDocument.pluginViewKey],
  );
  const activePlugins = useMemo(() => [...staticPlugins, ...runtimePlugins.plugins], [runtimePlugins.plugins]);
  const commandEntries = useMemo<PluginCommandEntry[]>(() => activePlugins.flatMap((plugin) => (
    (plugin.commands ?? []).map((command) => ({
      key: `${plugin.id}:${command.id}`,
      pluginId: plugin.id,
      pluginName: plugin.name,
      command,
    }))
  )), [activePlugins]);
  const shortcutCommands = useMemo<ShortcutCommandDefinition[]>(() => [
    ...APP_SHORTCUT_COMMANDS,
    ...commandEntries.map((entry) => ({
      key: entry.key,
      label: entry.command.label,
      source: entry.pluginName,
    })),
  ], [commandEntries]);
  const contextMenuCommands = useMemo(() => commandEntries.map((entry) => ({
    key: entry.key,
    label: entry.command.label,
    source: entry.pluginName,
    contextMenu: entry.command.contextMenu,
  })), [commandEntries]);
  const registeredContextMenuCommands = useMemo(
    () => commandEntries.filter((entry) => effectiveCommandContextMenu({
      key: entry.key,
      contextMenu: entry.command.contextMenu,
    }, contextMenuOverrides)),
    [commandEntries, contextMenuOverrides],
  );

  const notify = useCallback((message: string) => {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(undefined), 2400);
  }, []);
  const directory = useDirectoryTree(notify);
  const { tree: directoryTree, showTree, closeTree, removeEntry, renameEntry } = directory;
  const chipsDirectory = useChipsDirectory(notify);
  const { removeEntry: removeChipsEntry, renameEntry: renameChipsEntry } = chipsDirectory;
  const activeDirectory = sidebar === "chips" ? chipsDirectory : directory;

  const persistCurrentSession = useCallback(async () => {
    await saveWorkspaceSession(createWorkspaceSession(documentsRef.current, workspaceRef.current));
  }, []);

  const focusActiveEditor = useCallback(() => {
    requestAnimationFrame(() => {
      const group = getEditorGroup(workspaceRef.current);
      if (!group.activeDocumentId) return;
      editorViews.current.get(`${group.id}:${group.activeDocumentId}`)?.focus();
    });
  }, []);

  const openCommandPalette = useCallback(() => {
    setCommandSearchRequest(0);
    setCommandMenu(true);
  }, []);

  const closeCommandPalette = useCallback(() => {
    setCommandMenu(false);
    setCommandSearchRequest(0);
  }, []);

  const updatePreferences = useCallback((update: Partial<EditorPreferences>) => {
    const next = { ...preferencesRef.current, ...update };
    preferencesRef.current = next;
    setPreferences(next);
    void publishAppSettingsChange({ kind: "preferences", value: next })
      .catch((error) => notify(`同步设置失败 · ${String(error)}`));
  }, [notify]);

  const openPluginCreator = useCallback(() => {
    closeCommandPalette();
    setNewPluginName("");
    setNewPluginOpen(true);
  }, [closeCommandPalette]);

  const updateDocument = useCallback((id: string, updater: (document: EditorDocument) => EditorDocument) => {
    setDocuments((current) => current.map((document) => document.id === id ? updater(document) : document));
  }, []);

  const activateDocument = useCallback((id: string, groupId = workspaceRef.current.activeGroupId) => {
    if (!documentsRef.current.some((document) => document.id === id)) return;
    setWorkspace((current) => {
      if (!documentsRef.current.some((document) => document.id === id)
        || !current.groups.some((group) => group.id === groupId)) return current;
      const next = activateDocumentInGroup(current, groupId, id);
      workspaceRef.current = next;
      return next;
    });
  }, []);

  const addDocumentAndActivate = useCallback((document: EditorDocument, groupId = workspaceRef.current.activeGroupId) => {
    const nextDocuments = documentsRef.current.some((candidate) => candidate.id === document.id)
      ? documentsRef.current
      : [...documentsRef.current, document];
    documentsRef.current = nextDocuments;
    setDocuments(nextDocuments);

    const targetGroupId = workspaceRef.current.groups.some((group) => group.id === groupId)
      ? groupId
      : workspaceRef.current.activeGroupId;
    const nextWorkspace = activateDocumentInGroup(workspaceRef.current, targetGroupId, document.id);
    workspaceRef.current = nextWorkspace;
    setWorkspace(nextWorkspace);
  }, []);

  const createNewDocument = useCallback(() => {
    const document = blankDocument(documentsRef.current.length + 1);
    addDocumentAndActivate(document);
  }, [addDocumentAndActivate]);

  const openPluginDocument = useCallback((pluginDocument: PluginDocument) => {
    const existingId = pluginDocumentIds.current.get(pluginDocument.key);
    if (existingId && documentsRef.current.some((document) => document.id === existingId)) {
      const existingGroup = workspaceRef.current.groups.find((group) => group.documentIds.includes(existingId));
      activateDocument(existingId, existingGroup?.id);
      return existingId;
    }

    const document: EditorDocument = {
      id: newId(),
      name: pluginDocument.name,
      content: pluginDocument.content,
      encoding: "utf-8",
      lineEnding: "LF",
      language: pluginDocument.language ?? languageFromFile(pluginDocument.name, pluginDocument.content),
      languageSource: "manual",
      dirty: false,
      readOnly: pluginDocument.readOnly,
    };
    pluginDocumentIds.current.set(pluginDocument.key, document.id);
    addDocumentAndActivate(document);
    return document.id;
  }, [activateDocument, addDocumentAndActivate]);

  const getPluginDocumentExtensions = useCallback((documentId: string, options?: PluginEditorOptions): Extension[] => {
    const document = documentsRef.current.find((candidate) => candidate.id === documentId);
    if (!document) throw new Error(`找不到文档 ${documentId}`);
    return [
      lineNumbers(),
      chipsTheme,
      languageExtension(options?.language ?? document.language),
      ...(options?.readOnly ? [EditorState.readOnly.of(true), EditorView.editable.of(false)] : []),
    ];
  }, []);

  const getPluginEditorGroups = useCallback((): PluginEditorGroup[] => (
    workspaceRef.current.groups.map((group) => ({
      id: group.id,
      documentIds: [...group.documentIds],
      activeDocumentId: group.activeDocumentId,
    }))
  ), []);

  const getActivePluginEditorGroup = useCallback((): PluginEditorGroup => {
    const group = getEditorGroup(workspaceRef.current);
    return { id: group.id, documentIds: [...group.documentIds], activeDocumentId: group.activeDocumentId };
  }, []);

  const showPluginDocument = useCallback((documentId: string, groupId = workspaceRef.current.activeGroupId) => {
    setWorkspace((current) => current.groups.some((group) => group.id === groupId)
      ? activateDocumentInGroup(current, groupId, documentId)
      : current);
  }, []);

  const splitPluginEditor = useCallback((
    documentId: string,
    direction: PluginSplitDirection,
    groupId = workspaceRef.current.activeGroupId,
  ) => {
    const newGroupId = newId();
    setWorkspace((current) => current.groups.some((group) => group.id === groupId)
      ? splitEditorGroup(current, groupId, documentId, direction, newGroupId)
      : current);
    return newGroupId;
  }, []);

  const movePluginDocument = useCallback((documentId: string, sourceGroupId: string, targetGroupId: string) => {
    setWorkspace((current) => current.groups.some((group) => group.id === sourceGroupId)
      && current.groups.some((group) => group.id === targetGroupId)
      ? moveDocumentToGroup(current, sourceGroupId, targetGroupId, documentId)
      : current);
  }, []);

  const refreshPluginEditorExtensions = useCallback(() => {
    setPluginExtensionRevision((current) => current + 1);
  }, []);

  const subscribeToDocuments = useCallback((listener: (documents: readonly EditorDocument[]) => void) => {
    documentListeners.current.add(listener);
    return () => documentListeners.current.delete(listener);
  }, []);

  const openPluginView = useCallback((view: PluginView, options?: PluginViewOpenOptions) => {
    if (options?.documentId) {
      const documentId = options.documentId;
      if (!documentsRef.current.some((document) => document.id === documentId)) {
        throw new Error(`找不到文档 ${documentId}`);
      }
      setDocumentPluginViews((current) => new Map(current).set(documentId, {
        view,
        placement: options.placement ?? "bottom",
        size: options.size,
        style: options.style,
      }));
      const group = workspaceRef.current.groups.find((candidate) => candidate.documentIds.includes(documentId));
      if (group) activateDocument(documentId, group.id);
      return documentId;
    }

    setPluginViews((current) => new Map(current).set(view.key, view));
    const existingId = pluginViewDocumentIds.current.get(view.key);
    if (existingId && documentsRef.current.some((document) => document.id === existingId)) {
      updateDocument(existingId, (current) => ({ ...current, name: view.title }));
      const existingGroup = workspaceRef.current.groups.find((group) => group.documentIds.includes(existingId));
      activateDocument(existingId, existingGroup?.id);
      return existingId;
    }

    const document: EditorDocument = {
      id: newId(),
      name: view.title,
      content: "",
      encoding: "utf-8",
      lineEnding: "LF",
      language: "text",
      languageSource: "manual",
      dirty: false,
      readOnly: true,
      pluginViewKey: view.key,
    };
    pluginViewDocumentIds.current.set(view.key, document.id);
    addDocumentAndActivate(document);
    return document.id;
  }, [activateDocument, addDocumentAndActivate, updateDocument]);

  const closePluginView = useCallback((key?: string) => {
    const activeDocumentId = getEditorGroup(workspaceRef.current).activeDocumentId;
    const activeDocument = documentsRef.current.find((document) => document.id === activeDocumentId);
    const targetKey = key
      ?? activeDocument?.pluginViewKey
      ?? (activeDocumentId ? documentPluginViewsRef.current.get(activeDocumentId)?.view.key : undefined);
    if (!targetKey) return;
    const documentId = pluginViewDocumentIds.current.get(targetKey);
    if (!documentId) {
      setDocumentPluginViews((current) => {
        const entry = [...current].find(([, documentView]) => documentView.view.key === targetKey);
        if (!entry) return current;
        const next = new Map(current);
        next.delete(entry[0]);
        return next;
      });
      return;
    }

    const remainingDocuments = documentsRef.current.filter((document) => document.id !== documentId);
    const replacement = remainingDocuments.length === 0 ? blankDocument() : undefined;
    const nextDocuments = replacement ? [replacement] : remainingDocuments;
    documentsRef.current = nextDocuments;
    setDocuments(nextDocuments);
    setWorkspace((current) => {
      let next = removeDocumentFromAllGroups(current, documentId);
      const fallback = replacement ?? remainingDocuments[0];
      if (fallback && !getEditorGroup(next).activeDocumentId) {
        next = activateDocumentInGroup(next, next.activeGroupId, fallback.id);
      }
      workspaceRef.current = next;
      return next;
    });
    pluginViewDocumentIds.current.delete(targetKey);
    setPluginViews((current) => {
      const next = new Map(current);
      next.delete(targetKey);
      return next;
    });
    void deleteRecoverySnapshot(documentId);
  }, []);
  const handlePluginViewError = useCallback((viewKey: string, error: unknown) => {
    notify(`插件视图失败 · ${error instanceof Error ? error.message : String(error)}`);
    closePluginView(viewKey);
  }, [closePluginView, notify]);

  const splitEditor = useCallback((direction: SplitDirection = "right", groupId?: string, documentId?: string) => {
    setWorkspace((current) => {
      const targetGroup = getEditorGroup(current, groupId ?? current.activeGroupId);
      const targetDocumentId = documentId ?? targetGroup.activeDocumentId;
      if (!targetDocumentId) return current;
      return splitEditorGroup(current, targetGroup.id, targetDocumentId, direction);
    });
    setTabMenu(undefined);
  }, []);

  const toggleSidebar = useCallback((panel: SidebarPanel) => {
    setSidebar((current) => current === panel ? null : panel);
  }, []);

  const pluginContext = useMemo<PluginContext>(() => ({
    getActiveDocument: () => {
      const group = getEditorGroup(workspaceRef.current);
      return documentsRef.current.find((document) => document.id === group.activeDocumentId) ?? documentsRef.current[0];
    },
    getDocuments: () => documentsRef.current,
    getEditorView: (documentId) => {
      const currentWorkspace = workspaceRef.current;
      const group = getEditorGroup(currentWorkspace);
      const targetDocumentId = documentId ?? group.activeDocumentId;
      if (!targetDocumentId) return undefined;
      const activeView = editorViews.current.get(`${group.id}:${targetDocumentId}`);
      if (activeView) return activeView;
      for (const candidate of currentWorkspace.groups) {
        const view = editorViews.current.get(`${candidate.id}:${targetDocumentId}`);
        if (view) return view;
      }
      return undefined;
    },
    getEditorGroups: getPluginEditorGroups,
    getActiveEditorGroup: getActivePluginEditorGroup,
    getDocumentExtensions: getPluginDocumentExtensions,
    updateDocument,
    openDocument: openPluginDocument,
    showDocument: showPluginDocument,
    splitEditor: splitPluginEditor,
    moveDocument: movePluginDocument,
    refreshEditorExtensions: refreshPluginEditorExtensions,
    onDocumentsChanged: subscribeToDocuments,
    saveDocument: (documentId) => saveDocumentRef.current(documentId),
    executeCommand: (program, arguments_, workingDirectory, temporaryFile) => (
      executeNativeCommand(program, arguments_, workingDirectory, temporaryFile)
    ),
    openView: openPluginView,
    closeView: closePluginView,
    notify,
  }), [closePluginView, getActivePluginEditorGroup, getPluginDocumentExtensions, getPluginEditorGroups, movePluginDocument, notify, openPluginDocument, openPluginView, refreshPluginEditorExtensions, showPluginDocument, splitPluginEditor, subscribeToDocuments, updateDocument]);

  const reloadPlugins = useCallback(async (announce = false) => {
    try {
      const result = await loadRuntimePlugins();
      setRuntimePlugins(result);
      if (announce) notify(result.errors.length ? `插件已重载，${result.errors.length} 个错误` : `已加载 ${result.plugins.length} 个动态插件`);
    } catch (error) {
      notify(`插件加载失败 · ${String(error)}`);
    }
  }, [notify]);

  const showPluginDirectory = useCallback(async () => {
    try {
      await revealPluginDirectory();
    } catch (error) {
      notify(`打开插件目录失败 · ${error instanceof Error ? error.message : String(error)}`);
    }
  }, [notify]);

  const openNative = useCallback(async (file: NativeTextFile, targetGroupId?: string) => {
    const activateInTargetGroup = (documentId: string) => {
      setWorkspace((current) => {
        const groupId = targetGroupId && current.groups.some((group) => group.id === targetGroupId)
          ? targetGroupId
          : current.activeGroupId;
        return activateDocumentInGroup(current, groupId, documentId);
      });
    };
    const existing = documentsRef.current.find((document) => document.path === file.path);
    if (existing) {
      activateInTargetGroup(existing.id);
      return;
    }
    const document = documentFromNative(file);
    const currentDocuments = documentsRef.current;
    const pristineBlank = currentDocuments.length === 1
      && !currentDocuments[0].path
      && !currentDocuments[0].content
      && !currentDocuments[0].dirty;
    if (pristineBlank) {
      const blankId = currentDocuments[0].id;
      const blankViewCount = documentViewCount(workspaceRef.current, blankId);
      setDocuments(blankViewCount === 1 ? [document] : [...currentDocuments, document]);
      setWorkspace((current) => {
        const groupId = targetGroupId && current.groups.some((group) => group.id === targetGroupId)
          ? targetGroupId
          : current.activeGroupId;
        return removeDocumentFromGroup(
          activateDocumentInGroup(current, groupId, document.id),
          groupId,
          blankId,
        );
      });
    } else {
      setDocuments((current) => [...current, document]);
      activateInTargetGroup(document.id);
    }
    await watchFile(file.path);
  }, []);

  const openFile = useCallback(async () => {
    try {
      const file = await chooseAndReadFile();
      if (file) await openNative(file);
      else if (!isTauri) notify("文件对话框需要在 Tauri 桌面窗口中运行");
    } catch (error) {
      notify(`打开失败 · ${String(error)}`);
    }
  }, [notify, openNative]);

  const showDirectory = useCallback((listing: NativeDirectoryListing) => {
    showTree(listing);
    setSidebar("files");
  }, [showTree]);

  const submitNewPlugin = useCallback(async () => {
    if (creatingPlugin || !newPluginName.trim()) return;
    setCreatingPlugin(true);
    try {
      const file = await createRuntimePlugin(newPluginName);
      await openNative(file);
      await reloadPlugins();
      setNewPluginOpen(false);
      setNewPluginName("");
      notify(`已创建插件 · ${file.path.split(/[\\/]/).slice(-2, -1)[0] ?? file.name}`);
    } catch (error) {
      notify(`创建插件失败 · ${String(error)}`);
    } finally {
      setCreatingPlugin(false);
    }
  }, [creatingPlugin, newPluginName, notify, openNative, reloadPlugins]);

  const openDirectory = useCallback(async () => {
    try {
      const listing = await chooseDirectory();
      if (listing) {
        showDirectory(listing);
      } else if (!isTauri) {
        notify("目录对话框需要在 Tauri 桌面窗口中运行");
      }
    } catch (error) {
      notify(`打开目录失败 · ${String(error)}`);
    }
  }, [notify, showDirectory]);

  const openDroppedPaths = useCallback(async (paths: readonly string[], targetGroupId?: string) => {
    let openedFiles = 0;
    let openedDirectory: NativeDirectoryListing | undefined;
    const failures: string[] = [];

    for (const path of paths) {
      try {
        openedDirectory = await readDirectory(path);
        continue;
      } catch {}

      try {
        await openNative(await readFileAtPath(path), targetGroupId);
        openedFiles += 1;
      } catch (error) {
        const name = path.split(/[\\/]/).pop() || path;
        failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    if (openedDirectory) showDirectory(openedDirectory);
    if (failures.length > 0) {
      const openedCount = openedFiles + (openedDirectory ? 1 : 0);
      notify(openedCount > 0
        ? `已打开 ${openedCount} 项，${failures.length} 项失败`
        : `拖放打开失败 · ${failures[0]}`);
      return;
    }

    const openedCount = openedFiles + (openedDirectory ? 1 : 0);
    if (openedCount > 0) notify(`已打开 ${openedCount} 项`);
  }, [notify, openNative, showDirectory]);

  const openDirectoryFile = useCallback(async (path: string) => {
    try {
      await openNative(await readFileAtPath(path));
    } catch (error) {
      notify(`打开失败 · ${String(error)}`);
    }
  }, [notify, openNative]);

  const showChipsDirectory = useCallback(async () => {
    try {
      await revealChipsDirectory();
    } catch (error) {
      notify(`打开 Chips 文件目录失败 · ${String(error)}`);
    }
  }, [notify]);

  const createTreeEntry = useCallback(async (parentPath: string, name: string, isDirectory: boolean) => {
    const entry = await activeDirectory.createEntry(parentPath, name, isDirectory);
    if (entry && !entry.isDirectory) await openDirectoryFile(entry.path);
  }, [activeDirectory.createEntry, openDirectoryFile]);

  const applyDirectoryRemoval = useCallback((parentPath: string, entry: NativeDirectoryEntry) => {
    removeEntry(parentPath, entry);
    removeChipsEntry(parentPath, entry);
    const wasRemoved = (path?: string) => path !== undefined && matchesDirectoryEntryPath(path, entry);
    if (documentsRef.current.some((document) => wasRemoved(document.path))) {
      const next = documentsRef.current.map((document) => wasRemoved(document.path)
        ? { ...document, path: undefined, lastModified: undefined, diskRevision: undefined, dirty: true }
        : document);
      documentsRef.current = next;
      setDocuments(next);
    }
    setExternalPath((current) => wasRemoved(current) ? undefined : current);
  }, [removeEntry, removeChipsEntry]);

  const deleteTreeEntry = useCallback(async (parentPath: string, entry: NativeDirectoryEntry) => {
    if (!activeDirectory.tree) return;
    try {
      if (!await confirmDirectoryEntryRemoval(entry)) return;
      await deleteDirectoryEntry(activeDirectory.tree.root.path, parentPath, entry);
      applyDirectoryRemoval(parentPath, entry);
      notify(`已删除 · ${entry.name}`);
    } catch (error) {
      notify(`删除失败 · ${String(error)}`);
    }
  }, [activeDirectory.tree, applyDirectoryRemoval, notify]);

  useEffect(() => {
    const unlisten = onDirectoryEntryRemoved(applyDirectoryRemoval);
    return () => { void unlisten.then((stop) => stop()); };
  }, [applyDirectoryRemoval]);

  const applyDirectoryRename = useCallback((change: DirectoryEntryRename) => {
    renameEntry(change);
    renameChipsEntry(change);
    const movedDocuments: Array<{ document: EditorDocument; previousPath: string }> = [];
    const next = documentsRef.current.map((document) => {
      const renamed = renameDocumentPath(document, change);
      if (renamed !== document && document.path) movedDocuments.push({ document: renamed, previousPath: document.path });
      return renamed;
    });
    if (movedDocuments.length > 0) {
      documentsRef.current = next;
      setDocuments(next);
    }
    closedTabs.current = closedTabs.current.map((tab) => ({ ...tab, document: renameDocumentPath(tab.document, change) }));
    setExternalPath((path) => path && renamedEntryPath(path, change) ? undefined : path);
    void Promise.all(movedDocuments.flatMap(({ document, previousPath }) => [
      watchFile(document.path!, previousPath),
      saveRecoverySnapshot(document),
    ])).catch((error) => notify(`更新已重命名文件失败 · ${String(error)}`));
  }, [notify, renameEntry, renameChipsEntry]);

  const renameTreeEntry = useCallback(async (parentPath: string | undefined, oldName: string, newName: string, isDirectory: boolean) => {
    if (!activeDirectory.tree) throw new Error("请先打开目录");
    const change = await renameDirectoryEntry(activeDirectory.tree.root.path, parentPath, oldName, newName, isDirectory);
    applyDirectoryRename(change);
  }, [activeDirectory.tree, applyDirectoryRename]);

  useEffect(() => {
    const unlisten = onDirectoryEntryRenamed(applyDirectoryRename);
    return () => { void unlisten.then((stop) => stop()); };
  }, [applyDirectoryRename]);

  const saveById = useCallback(async (id: string, saveAs = false, silent = false): Promise<boolean> => {
    const document = documentsRef.current.find((item) => item.id === id);
    if (!document) return false;
    if (document.pluginViewKey) return true;
    try {
      const result = await saveDocumentFile(document, saveAs, silent);
      if (!result || (!saveAs && documentsRef.current.find((item) => item.id === id)?.path !== document.path)) return false;
      ignoreFileEventsUntil.current.set(result.path, Date.now() + 1200);
      const name = result.path.split(/[\\/]/).pop() ?? document.name;
      const nextDocuments: EditorDocument[] = documentsRef.current.map((item) => item.id === id ? {
        ...item,
        path: result.path,
        name,
        language: item.languageSource === "manual" ? item.language : languageFromFile(name, item.content),
        languageSource: item.languageSource === "manual" ? "manual" as const : "filename" as const,
        dirty: false,
        lastModified: result.modifiedMillis,
        diskRevision: result.diskRevision,
      } : item);
      documentsRef.current = nextDocuments;
      setDocuments(nextDocuments);
      await watchFile(result.path);
      await deleteRecoverySnapshot(id);
      if (!silent) notify("已保存");
      return true;
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return false;
      notify(`保存失败 · ${String(error)}`);
      return false;
    }
  }, [notify]);

  const savePluginDocument = useCallback(async (documentId?: string): Promise<boolean> => {
    const group = getEditorGroup(workspaceRef.current);
    const targetId = documentId ?? group.activeDocumentId;
    const document = documentsRef.current.find((item) => item.id === targetId);
    if (!document || document.readOnly || document.pluginViewKey) {
      return false;
    }
    if (document.path && !document.dirty) return true;
    return saveById(document.id);
  }, [saveById]);
  saveDocumentRef.current = savePluginDocument;

  const closeDocument = useCallback(async (groupId: string, id: string) => {
    if (closingDocumentIds.current.has(id)) return;
    closingDocumentIds.current.add(id);
    try {
      let document = documentsRef.current.find((item) => item.id === id);
      if (!document || !workspaceRef.current.groups.some((group) => group.id === groupId && group.documentIds.includes(id))) return;

      const requiresConfirmation = documentViewCount(workspaceRef.current, id) === 1 && document.dirty;
      if (requiresConfirmation && !await confirmDiscardUnsavedChanges(document.name)) return;

      document = documentsRef.current.find((item) => item.id === id);
      if (!document || !workspaceRef.current.groups.some((group) => group.id === groupId && group.documentIds.includes(id))) return;
      const closingGroup = getEditorGroup(workspaceRef.current, groupId);
      closedTabs.current.push({
        document: { ...document },
        groupId,
        index: closingGroup.documentIds.indexOf(id),
        pluginView: document.pluginViewKey ? pluginViewsRef.current.get(document.pluginViewKey) : undefined,
        documentView: documentPluginViewsRef.current.get(id),
      });
      if (closedTabs.current.length > 50) closedTabs.current.shift();
      const lastView = documentViewCount(workspaceRef.current, id) === 1;
      let nextWorkspace = removeDocumentFromGroup(workspaceRef.current, groupId, id);
      if (!lastView) {
        workspaceRef.current = nextWorkspace;
        setWorkspace(nextWorkspace);
        return;
      }

      if (document.pluginViewKey) {
        const pluginViewKey = document.pluginViewKey;
        pluginViewDocumentIds.current.delete(pluginViewKey);
        setPluginViews((current) => {
          const next = new Map(current);
          next.delete(pluginViewKey);
          return next;
        });
      }
      setDocumentPluginViews((current) => {
        if (!current.has(id)) return current;
        const next = new Map(current);
        next.delete(id);
        return next;
      });

      const remainingDocuments = documentsRef.current.filter((item) => item.id !== id);
      if (remainingDocuments.length === 0) {
        const replacement = blankDocument();
        documentsRef.current = [replacement];
        setDocuments(documentsRef.current);
        nextWorkspace = activateDocumentInGroup(nextWorkspace, nextWorkspace.activeGroupId, replacement.id);
      } else {
        documentsRef.current = remainingDocuments;
        setDocuments(remainingDocuments);
      }
      workspaceRef.current = nextWorkspace;
      setWorkspace(nextWorkspace);
      await deleteRecoverySnapshot(id);
    } finally {
      closingDocumentIds.current.delete(id);
    }
  }, []);

  const reopenClosedTab = useCallback(async () => {
    let closed = closedTabs.current.pop();
    while (closed?.document.path && !await fileExists(closed.document.path)) {
      closed = closedTabs.current.pop();
    }
    if (!closed) {
      notify("没有可重新打开的标签页");
      return;
    }

    let nextDocuments = documentsRef.current;
    let nextWorkspace = workspaceRef.current;
    if (!nextDocuments.some((document) => document.id === closed.document.id)) {
      const pristineBlank = nextDocuments.length === 1
        && !nextDocuments[0].path
        && !nextDocuments[0].content
        && !nextDocuments[0].dirty
        && !nextDocuments[0].pluginViewKey;
      if (pristineBlank) {
        nextWorkspace = removeDocumentFromAllGroups(nextWorkspace, nextDocuments[0].id);
        nextDocuments = [closed.document];
      } else {
        nextDocuments = [...nextDocuments, closed.document];
      }
      documentsRef.current = nextDocuments;
      setDocuments(nextDocuments);

      if (closed.document.pluginViewKey && closed.pluginView) {
        pluginViewDocumentIds.current.set(closed.document.pluginViewKey, closed.document.id);
        setPluginViews((current) => new Map(current).set(closed.document.pluginViewKey!, closed.pluginView!));
      }
      if (closed.documentView) {
        setDocumentPluginViews((current) => new Map(current).set(closed.document.id, closed.documentView!));
      }
    }

    const targetGroupId = nextWorkspace.groups.some((group) => group.id === closed.groupId)
      ? closed.groupId
      : nextWorkspace.activeGroupId;
    nextWorkspace = insertDocumentInGroup(nextWorkspace, targetGroupId, closed.document.id, closed.index);
    workspaceRef.current = nextWorkspace;
    setWorkspace(nextWorkspace);
    if (closed.document.path) {
      void watchFile(closed.document.path).catch((error) => notify(`监听文件失败 · ${String(error)}`));
    }
  }, [notify]);

  const switchTab = useCallback((offset: -1 | 1) => {
    setWorkspace((current) => {
      const group = getEditorGroup(current);
      if (group.documentIds.length < 2) return current;
      const currentIndex = Math.max(0, group.documentIds.indexOf(group.activeDocumentId ?? ""));
      const nextIndex = (currentIndex + offset + group.documentIds.length) % group.documentIds.length;
      const next = activateDocumentInGroup(current, group.id, group.documentIds[nextIndex]);
      workspaceRef.current = next;
      return next;
    });
  }, []);

  const runCommand = useCallback((command: EditorCommand) => {
    if (command.isEnabled && !command.isEnabled(pluginContext)) return;
    void Promise.resolve().then(() => command.run(pluginContext)).catch((error) => {
      notify(`命令执行失败 · ${error instanceof Error ? error.message : String(error)}`);
    });
    closeCommandPalette();
  }, [closeCommandPalette, notify, pluginContext]);

  const runAppCommand = useCallback((command: AppCommandId) => {
    const currentGroup = getEditorGroup(workspaceRef.current);
    const currentDocumentId = currentGroup.activeDocumentId;
    const view = currentDocumentId
      ? editorViews.current.get(`${currentGroup.id}:${currentDocumentId}`)
      : undefined;

    switch (command) {
      case "settings": setSettingsOpen(true); break;
      case "new_file": createNewDocument(); break;
      case "new_window": void createWindow(); break;
      case "open_file": void openFile(); break;
      case "open_directory": void openDirectory(); break;
      case "save_file": if (currentDocumentId) void saveById(currentDocumentId); break;
      case "save_as": if (currentDocumentId) void saveById(currentDocumentId, true); break;
      case "close_tab": if (currentDocumentId) void closeDocument(currentGroup.id, currentDocumentId); break;
      case "reopen_closed_tab": void reopenClosedTab(); break;
      case "undo": if (view) undo(view); break;
      case "redo": if (view) redo(view); break;
      case "find": {
        if (commandMenu) setCommandSearchRequest((current) => current + 1);
        else if (view) { openSearchPanel(view); view.focus(); }
        break;
      }
      case "goto_line": setGotoOpen(true); break;
      case "select_next_occurrence": if (view) selectNextOccurrence(view); break;
      case "add_cursor_above": if (view) addCursorAbove(view); break;
      case "add_cursor_below": if (view) addCursorBelow(view); break;
      case "previous_tab": switchTab(-1); break;
      case "next_tab": switchTab(1); break;
      case "sidebar_chips": toggleSidebar("chips"); break;
      case "sidebar_files": toggleSidebar("files"); break;
      case "sidebar_outline": toggleSidebar("outline"); break;
      case "sidebar_recovery": toggleSidebar("recovery"); break;
      case "split_up": splitEditor("up"); break;
      case "split_down": splitEditor("down"); break;
      case "split_left": splitEditor("left"); break;
      case "split_right": splitEditor("right"); break;
      case "toggle_word_wrap": updatePreferences({ wordWrap: !preferencesRef.current.wordWrap }); break;
      case "toggle_auto_save": updatePreferences({ autoSave: !preferencesRef.current.autoSave }); break;
      case "plugin_commands": openCommandPalette(); break;
      case "create_plugin": openPluginCreator(); break;
      case "reload_plugins": void reloadPlugins(true); break;
      case "open_plugin_directory": void showPluginDirectory(); break;
    }
  }, [closeDocument, commandMenu, createNewDocument, openCommandPalette, openDirectory, openFile, openPluginCreator, reloadPlugins, reopenClosedTab, saveById, showPluginDirectory, splitEditor, switchTab, toggleSidebar, updatePreferences]);

  const bindCommandShortcut = useCallback((commandKey: string, shortcut: string | null): boolean => {
    const target = shortcutCommands.find((entry) => entry.key === commandKey);
    if (!target) return false;
    const canonical = shortcut ? canonicalizeShortcut(shortcut) : undefined;
    const conflict = canonical ? shortcutCommands.find((entry) => (
      entry.key !== commandKey
      && effectiveCommandShortcut(entry, shortcutOverrides) === canonical
    )) : undefined;

    const next = { ...shortcutOverridesRef.current };
    if (canonical) {
      if (conflict) {
        next[conflict.key] = null;
      }
      if (canonical === canonicalizeShortcut(target.defaultShortcut)) delete next[commandKey];
      else next[commandKey] = canonical;
    } else {
      next[commandKey] = null;
    }
    shortcutOverridesRef.current = next;
    setShortcutOverrides(next);
    void publishAppSettingsChange({ kind: "shortcuts", value: next })
      .catch((error) => notify(`同步设置失败 · ${String(error)}`));
    if (canonical && conflict) {
      notify(`已绑定“${target.label}”，并从“${conflict.label}”移除相同快捷键`);
    } else {
      notify(canonical ? `已绑定快捷键 · ${target.label}` : `已清除快捷键 · ${target.label}`);
    }
    return true;
  }, [notify, shortcutCommands, shortcutOverrides]);

  const resetCommandShortcut = useCallback((commandKey: string) => {
    const target = shortcutCommands.find((entry) => entry.key === commandKey);
    if (!target) return;
    const defaultShortcut = canonicalizeShortcut(target.defaultShortcut);
    const conflict = defaultShortcut ? shortcutCommands.find((entry) => (
      entry.key !== commandKey
      && effectiveCommandShortcut(entry, shortcutOverrides) === defaultShortcut
    )) : undefined;
    const next = { ...shortcutOverridesRef.current };
    if (conflict) next[conflict.key] = null;
    delete next[commandKey];
    shortcutOverridesRef.current = next;
    setShortcutOverrides(next);
    void publishAppSettingsChange({ kind: "shortcuts", value: next })
      .catch((error) => notify(`同步设置失败 · ${String(error)}`));
    if (conflict) notify(`已恢复“${target.label}”，并从“${conflict.label}”移除相同快捷键`);
  }, [notify, shortcutCommands, shortcutOverrides]);

  const toggleCommandContextMenu = useCallback((commandKey: string, enabled: boolean) => {
    const target = contextMenuCommands.find((entry) => entry.key === commandKey);
    if (!target) return;
    const next = { ...contextMenuOverridesRef.current };
    if (enabled === Boolean(target.contextMenu)) delete next[commandKey];
    else next[commandKey] = enabled;
    contextMenuOverridesRef.current = next;
    setContextMenuOverrides(next);
    void publishAppSettingsChange({ kind: "context-menus", value: next })
      .catch((error) => notify(`同步设置失败 · ${String(error)}`));
    notify(`${enabled ? "已加入" : "已移除"}右键菜单 · ${target.label}`);
  }, [contextMenuCommands, notify]);

  const reloadExternal = useCallback(async () => {
    if (!externalPath) return;
    const document = documentsRef.current.find((item) => item.path === externalPath);
    if (!document) return;
    try {
      const file = await readFileAtPath(externalPath, document.encoding);
      updateDocument(document.id, (current) => normalizeDocumentLanguage({
        ...current,
        content: file.content,
        lineEnding: file.lineEnding,
        dirty: false,
        lastModified: file.modifiedMillis,
        diskRevision: file.diskRevision,
      }));
      notify("已重新加载外部版本");
    } catch (error) {
      notify(`重新加载失败 · ${String(error)}`);
    } finally {
      setExternalPath(undefined);
    }
  }, [externalPath, notify, updateDocument]);

  const restoreSnapshot = useCallback((snapshot: RecoverySnapshot) => {
    const document = normalizeDocumentLanguage({
      ...snapshot,
      id: newId(),
      dirty: true,
    });
    addDocumentAndActivate(document);
    void deleteRecoverySnapshot(snapshot.id);
    setRecovery((current) => current.filter((item) => item.id !== snapshot.id));
  }, [addDocumentAndActivate]);

  const goto = useCallback((lineValue: string | number) => {
    const currentGroup = getEditorGroup(workspaceRef.current);
    const view = currentGroup.activeDocumentId
      ? editorViews.current.get(`${currentGroup.id}:${currentGroup.activeDocumentId}`)
      : undefined;
    if (!view) return;
    const requested = typeof lineValue === "number" ? lineValue : Number.parseInt(lineValue, 10);
    const lineNumber = Math.max(1, Math.min(Number.isFinite(requested) ? requested : 1, view.state.doc.lines));
    const line = view.state.doc.line(lineNumber);
    view.dispatch({ selection: EditorSelection.cursor(line.from), scrollIntoView: true });
    view.focus();
    setGotoOpen(false);
    setGotoLine("");
  }, []);

  useEffect(() => {
    localStorage.setItem(PREFS_KEY, JSON.stringify(preferences));
  }, [preferences]);

  useEffect(() => {
    const applyChange = (change: AppSettingsChange) => {
      persistAppSettingsChange(change);
      switch (change.kind) {
        case "preferences":
          preferencesRef.current = change.value;
          setPreferences(change.value);
          break;
        case "shortcuts":
          shortcutOverridesRef.current = change.value;
          setShortcutOverrides(change.value);
          break;
        case "context-menus":
          contextMenuOverridesRef.current = change.value;
          setContextMenuOverrides(change.value);
          break;
      }
    };
    const unlistenPromise = onAppSettingsChange(applyChange);
    return () => { void unlistenPromise.then((unlisten) => unlisten()); };
  }, []);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: light)");
    const updateTheme = () => setSystemTheme(media.matches ? "light" : "dark");
    media.addEventListener("change", updateTheme);
    return () => media.removeEventListener("change", updateTheme);
  }, []);

  useEffect(() => {
    localStorage.setItem(SIDEBAR_WIDTH_KEY, JSON.stringify(sidebarWidth));
  }, [sidebarWidth]);

  useEffect(() => {
    const stopResize = () => {
      if (!sidebarResize.current) return;
      sidebarResize.current = undefined;
      setResizingSidebar(false);
      document.body.classList.remove("sidebar-resizing");
    };
    const resize = (event: PointerEvent) => {
      const drag = sidebarResize.current;
      if (!drag) return;
      setSidebarWidth(clampSidebarWidth(drag.startWidth + event.clientX - drag.startX));
      event.preventDefault();
    };
    window.addEventListener("pointermove", resize, { passive: false });
    window.addEventListener("pointerup", stopResize);
    window.addEventListener("pointercancel", stopResize);
    window.addEventListener("blur", stopResize);
    const fitSidebar = () => setSidebarWidth((current) => clampSidebarWidth(current));
    window.addEventListener("resize", fitSidebar);
    return () => {
      document.body.classList.remove("sidebar-resizing");
      window.removeEventListener("pointermove", resize);
      window.removeEventListener("pointerup", stopResize);
      window.removeEventListener("pointercancel", stopResize);
      window.removeEventListener("blur", stopResize);
      window.removeEventListener("resize", fitSidebar);
    };
  }, []);

  useEffect(() => {
    const overlayOpen = commandMenu || newPluginOpen || gotoOpen || settingsOpen;
    if (overlayWasOpen.current && !overlayOpen) focusActiveEditor();
    overlayWasOpen.current = overlayOpen;
  }, [commandMenu, focusActiveEditor, gotoOpen, newPluginOpen, settingsOpen]);

  useEffect(() => {
    documentListeners.current.forEach((listener) => {
      try {
        listener(documents);
      } catch (error) {
        notify(`插件文档监听失败 · ${error instanceof Error ? error.message : String(error)}`);
      }
    });
  }, [documents, notify]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([loadWorkspaceSession(), listRecoverySnapshots()]).then(async ([session, snapshots]) => {
      const restored = restoreWorkspaceSession(session);
      const restoredDocuments = restored
        ? (await Promise.all(restored.documents.map(async (document) => {
          if (!document.path || document.dirty) return document;
          try {
            const file = await readFileAtPath(document.path, document.encoding);
            return {
              ...document,
              name: file.name,
              content: file.content,
              lineEnding: file.lineEnding,
              lastModified: file.modifiedMillis,
              diskRevision: file.diskRevision,
            };
          } catch {
            return document;
          }
        }))).map(normalizeDocumentLanguage)
        : undefined;
      if (cancelled) return;

      if (restored && restoredDocuments) {
        documentsRef.current = restoredDocuments;
        workspaceRef.current = restored.workspace;
        setDocuments(restoredDocuments);
        setWorkspace(restored.workspace);
        restoredDocuments.forEach((document) => {
          if (document.path) void watchFile(document.path);
        });
      }
      const openDocumentIds = new Set(restoredDocuments?.map((document) => document.id));
      setRecovery(snapshots.filter((snapshot) => !openDocumentIds.has(snapshot.id)));
      setSessionReady(true);
    }).catch((error) => {
      if (cancelled) return;
      setSessionReady(true);
      notify(`会话恢复失败 · ${error instanceof Error ? error.message : String(error)}`);
    });
    return () => { cancelled = true; };
  }, [notify]);

  useEffect(() => {
    const unlistenPromise = onExternalFileChange((path, diskRevision) => {
      if ((ignoreFileEventsUntil.current.get(path) ?? 0) > Date.now()) return;
      const document = documentsRef.current.find((item) => item.path === path);
      if (document && (diskRevision === null || diskRevision !== document.diskRevision)) setExternalPath(path);
    });
    return () => { void unlistenPromise.then((unlisten) => unlisten()); };
  }, []);

  useEffect(() => {
    if (!sessionReady) return;
    window.clearTimeout(sessionSaveTimer.current);
    sessionSaveTimer.current = window.setTimeout(() => {
      void persistCurrentSession().then(() => {
        sessionSaveErrorShown.current = false;
      }).catch((error) => {
        if (sessionSaveErrorShown.current) return;
        sessionSaveErrorShown.current = true;
        notify(`会话保存失败 · ${error instanceof Error ? error.message : String(error)}`);
      });
    }, 200);
    return () => window.clearTimeout(sessionSaveTimer.current);
  }, [documents, notify, persistCurrentSession, sessionReady, workspace]);

  useEffect(() => {
    const unlistenPromise = onWindowCloseRequested(async () => {
      if (!sessionReady) return;
      window.clearTimeout(sessionSaveTimer.current);
      try {
        await persistCurrentSession();
      } catch (error) {
        console.error("Failed to save workspace session before closing", error);
      }
    });
    return () => { void unlistenPromise.then((unlisten) => unlisten()); };
  }, [persistCurrentSession, sessionReady]);

  useEffect(() => {
    const unlistenPromise = onFileDragDrop((event) => {
      if (event.type === "enter" || event.type === "over") {
        const position = fileDropClientPoint(event.position);
        setFileDropTargetGroupId(editorGroupAtPoint(position.x, position.y));
        return;
      }
      setFileDropTargetGroupId(undefined);
      if (event.type === "drop") {
        const position = fileDropClientPoint(event.position);
        void openDroppedPaths(event.paths, editorGroupAtPoint(position.x, position.y));
      }
    });
    return () => { void unlistenPromise.then((unlisten) => unlisten()); };
  }, [openDroppedPaths]);

  useEffect(() => {
    void reloadPlugins();
    void watchRuntimePluginDirectory();
    const unlistenPromise = onRuntimePluginsChanged(() => {
      window.clearTimeout(pluginReloadTimer.current);
      pluginReloadTimer.current = window.setTimeout(() => void reloadPlugins(true), 250);
    });
    return () => {
      window.clearTimeout(pluginReloadTimer.current);
      void unlistenPromise.then((unlisten) => unlisten());
    };
  }, [reloadPlugins]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      documentsRef.current.forEach((document) => {
        if (!document.dirty) return;
        if (preferencesRef.current.autoSave && document.path) void saveById(document.id, false, true);
        else void saveRecoverySnapshot(document);
      });
    }, 8000);
    return () => window.clearInterval(timer);
  }, [saveById]);

  useEffect(() => {
    const cleanups = activePlugins.map((plugin) => plugin.activate?.(pluginContext)).filter(Boolean);
    return () => cleanups.forEach((cleanup) => typeof cleanup === "function" && cleanup());
  }, [activePlugins, pluginContext]);

  useEffect(() => {
    const bindings = APP_SHORTCUT_COMMANDS
      .filter((command) => "menuId" in command)
      .map((command) => ({
        menuId: command.menuId,
        accelerator: nativeMenuAccelerator(effectiveCommandShortcut(command, shortcutOverrides)),
      }));
    void setMenuShortcuts(bindings).catch((error) => notify(`更新菜单快捷键失败 · ${String(error)}`));
  }, [notify, shortcutOverrides]);

  useEffect(() => {
    const onCommandShortcut = (event: KeyboardEvent) => {
      if (event.repeat || commandMenu || newPluginOpen || gotoOpen || settingsOpen || document.querySelector(".directory-name-dialog[open]")) return;
      const shortcut = shortcutFromKeyboardEvent(event);
      if (!shortcut) return;
      const matched = shortcutCommands.find((candidate) => (
        effectiveCommandShortcut(candidate, shortcutOverrides) === shortcut
      ));
      if (!matched) return;

      const appCommand = APP_SHORTCUT_COMMANDS.find((candidate) => candidate.key === matched.key);
      if (appCommand && isTauri && "menuId" in appCommand) return;

      const pluginEntry = appCommand ? undefined : commandEntries.find((entry) => entry.key === matched.key);
      if (pluginEntry?.command.isEnabled && !pluginEntry.command.isEnabled(pluginContext)) return;
      event.preventDefault();
      event.stopPropagation();
      if (appCommand) runAppCommand(appCommand.commandId);
      else if (pluginEntry) runCommand(pluginEntry.command);
    };
    window.addEventListener("keydown", onCommandShortcut, true);
    return () => window.removeEventListener("keydown", onCommandShortcut, true);
  }, [commandEntries, commandMenu, gotoOpen, newPluginOpen, pluginContext, runAppCommand, runCommand, settingsOpen, shortcutCommands, shortcutOverrides]);

  useEffect(() => {
    if (!tabMenu) return;
    const closeMenu = () => setTabMenu(undefined);
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeMenu();
    };
    window.addEventListener("pointerdown", closeMenu);
    window.addEventListener("keydown", closeOnEscape);
    window.addEventListener("blur", closeMenu);
    return () => {
      window.removeEventListener("pointerdown", closeMenu);
      window.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("blur", closeMenu);
    };
  }, [tabMenu]);

  useEffect(() => {
    if (!editorMenu) return;
    const closeMenu = () => setEditorMenu(undefined);
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeMenu();
    };
    window.addEventListener("pointerdown", closeMenu);
    window.addEventListener("keydown", closeOnEscape);
    window.addEventListener("blur", closeMenu);
    return () => {
      window.removeEventListener("pointerdown", closeMenu);
      window.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("blur", closeMenu);
    };
  }, [editorMenu]);

  useEffect(() => {
    const clearDrag = () => {
      pointerDrag.current = undefined;
      setTabDragPreview(undefined);
      setTabDropTarget(undefined);
      document.body.classList.remove("tab-dragging");
    };

    const onPointerMove = (event: PointerEvent) => {
      const drag = pointerDrag.current;
      if (!drag) return;
      if (!drag.dragging && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 5) return;

      drag.dragging = true;
      suppressTabClick.current = true;
      document.body.classList.add("tab-dragging");
      setTabDragPreview({
        sourceGroupId: drag.groupId,
        documentId: drag.documentId,
        name: drag.name,
        x: event.clientX - drag.offsetX,
        y: event.clientY - drag.offsetY,
        width: drag.width,
      });
      setTabDropTarget(tabDropTargetAtPoint(event.clientX, event.clientY, workspaceRef.current));

      const tabBar = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>(".group-tabs");
      if (tabBar) {
        const bounds = tabBar.getBoundingClientRect();
        const direction = event.clientX < bounds.left + 28 ? -1 : event.clientX > bounds.right - 28 ? 1 : 0;
        if (direction !== 0) tabBar.scrollBy({ left: direction * 18 });
      }
      event.preventDefault();
    };

    const onPointerUp = (event: PointerEvent) => {
      const drag = pointerDrag.current;
      if (!drag) return;
      const target = drag.dragging
        ? tabDropTargetAtPoint(event.clientX, event.clientY, workspaceRef.current)
        : undefined;
      if (target) {
        setWorkspace((current) => {
          const next = moveDocumentToGroup(
            current,
            drag.groupId,
            target.groupId,
            drag.documentId,
            target.index,
          );
          workspaceRef.current = next;
          return next;
        });
      }
      const wasDragging = drag.dragging;
      clearDrag();
      if (wasDragging) window.setTimeout(() => { suppressTabClick.current = false; }, 0);
    };

    window.addEventListener("pointermove", onPointerMove, { passive: false });
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", clearDrag);
    window.addEventListener("blur", clearDrag);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", clearDrag);
      window.removeEventListener("blur", clearDrag);
    };
  }, []);

  useEffect(() => {
    const unlistenPromise = onAppMenu((command) => {
      if (document.querySelector(".directory-name-dialog[open]")) return;
      switch (command) {
        case "format_document": {
          const format = commandEntries.find((item) => item.command.id === "format-document");
          if (format) runCommand(format.command);
          break;
        }
        case "compare_document": {
          const compare = commandEntries.find((item) => item.command.id === "compare-with-next-tab");
          if (compare) runCommand(compare.command);
          break;
        }
        case "run_current_file": {
          const runner = commandEntries.find((item) => item.command.id === "run-current-file");
          if (runner) runCommand(runner.command);
          break;
        }
        default: runAppCommand(command as AppCommandId);
      }
    });
    return () => { void unlistenPromise.then((unlisten) => unlisten()); };
  }, [commandEntries, runAppCommand, runCommand]);

  const setEncoding = async (encoding: TextEncoding) => {
    if (activeDocument.path && !activeDocument.dirty) {
      try {
        const file = await readFileAtPath(activeDocument.path, encoding);
        updateDocument(activeDocument.id, (current) => normalizeDocumentLanguage({
          ...current,
          content: file.content,
          encoding,
          lineEnding: file.lineEnding,
          lastModified: file.modifiedMillis,
          diskRevision: file.diskRevision,
        }));
        return;
      } catch {
        notify("无法用所选编码读取此文件");
        return;
      }
    }
    updateDocument(activeDocument.id, (current) => ({ ...current, encoding, dirty: true }));
  };

  const showTabMenu = (event: React.MouseEvent, groupId: string, documentId: string) => {
    event.preventDefault();
    activateDocument(documentId, groupId);
    const menuWidth = 220;
    const menuHeight = 154 + registeredContextMenuCommands.length * 38;
    setTabMenu({
      groupId,
      documentId,
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - menuWidth - 8)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - menuHeight - 8)),
    });
  };

  const showEditorMenu = (event: React.MouseEvent, groupId: string, documentId: string) => {
    if (registeredContextMenuCommands.length === 0) return;
    event.preventDefault();
    activateDocument(documentId, groupId);
    setTabMenu(undefined);
    const menuWidth = 250;
    const menuHeight = Math.min(360, registeredContextMenuCommands.length * 38 + 12);
    setEditorMenu({
      groupId,
      documentId,
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - menuWidth - 8)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - menuHeight - 8)),
    });
  };

  return (
    <div
      className={`app-shell ${isTauri && navigator.userAgent.includes("Mac") ? "mac-titlebar" : ""}`}
      data-theme={resolvedTheme}
      style={{
        "--app-font-size": `${preferences.appFontSize}px`,
        "--editor-font-size": `${preferences.editorFontSize}px`,
      } as React.CSSProperties}
    >
      <header className="titlebar" data-tauri-drag-region>
        <div className="brand" data-tauri-drag-region><span className="brand-mark" data-tauri-drag-region>C</span><span data-tauri-drag-region>CHIPS</span></div>
        <div className="document-title" data-tauri-drag-region>{activeDocument.name}{activeDocument.dirty ? " •" : ""}</div>
        <div className="titlebar-spacer" data-tauri-drag-region />
      </header>

      <div
        className={`workbench ${sidebar ? "sidebar-open" : ""} ${resizingSidebar ? "resizing-sidebar" : ""}`}
        style={{ "--sidebar-width": `${sidebarWidth}px` } as React.CSSProperties}
      >
        <Sidebar
          panel={sidebar}
          outline={outline}
          directoryTree={activeDirectory.tree}
          chipsLoading={chipsDirectory.loading}
          chipsError={chipsDirectory.error}
          onRefreshChipsDirectory={() => void chipsDirectory.refresh()}
          onRevealChipsDirectory={() => void showChipsDirectory()}
          activePath={activeDocument.path}
          recovery={recovery}
          width={sidebarWidth}
          minWidth={MIN_SIDEBAR_WIDTH}
          maxWidth={MAX_SIDEBAR_WIDTH}
          resizeRef={sidebarResize}
          onResizingChange={setResizingSidebar}
          onWidthChange={(width) => setSidebarWidth(clampSidebarWidth(width))}
          onResetWidth={() => setSidebarWidth(clampSidebarWidth(DEFAULT_SIDEBAR_WIDTH))}
          onTogglePanel={toggleSidebar}
          onOpenFile={() => void openFile()}
          onOpenDirectory={() => void openDirectory()}
          onToggleDirectory={activeDirectory.toggleDirectory}
          onOpenDirectoryFile={(path) => void openDirectoryFile(path)}
          onCloseDirectory={closeTree}
          onCreateDirectoryEntry={createTreeEntry}
          onDeleteDirectoryEntry={(parentPath, entry) => void deleteTreeEntry(parentPath, entry)}
          onRenameDirectoryEntry={renameTreeEntry}
          onGoto={(line) => goto(line)}
          onRestoreSnapshot={restoreSnapshot}
        />

        <main className="main-pane">
          <div className="editor-workspace">
            <EditorWorkspaceView
              workspace={workspace}
              documents={documents}
              preferences={preferences}
              activePlugins={activePlugins}
              runtimePluginRevision={runtimePlugins.revision}
              pluginExtensionRevision={pluginExtensionRevision}
              pluginViews={pluginViews}
              documentPluginViews={documentPluginViews}
              openedDirectoryPath={directoryTree?.root.path}
              chipsDirectoryPath={chipsDirectory.tree?.root.path}
              tabDropTarget={tabDropTarget}
              tabDragPreview={tabDragPreview}
              fileDropTargetGroupId={fileDropTargetGroupId}
              editorViews={editorViews}
              pointerDrag={pointerDrag}
              suppressTabClick={suppressTabClick}
              pluginContext={pluginContext}
              onActivateDocument={activateDocument}
              onCloseDocument={(groupId, documentId) => void closeDocument(groupId, documentId)}
              onShowTabMenu={showTabMenu}
              onShowEditorMenu={showEditorMenu}
              onUpdateDocument={updateDocument}
              onCursor={setCursor}
              onClosePluginView={closePluginView}
              onPluginViewError={handlePluginViewError}
            />
          </div>

          <StatusBar document={activeDocument} cursor={cursor} onUpdateDocument={updateDocument} onSetEncoding={(encoding) => void setEncoding(encoding)} />
        </main>
      </div>

      {tabDropTarget?.indicator && <div
        className="tab-drop-indicator"
        style={{
          left: tabDropTarget.indicator.left,
          top: tabDropTarget.indicator.top,
          height: tabDropTarget.indicator.height,
        }}
        aria-hidden="true"
      />}

      {tabDragPreview && <div
        className="tab-drag-preview"
        style={{ left: tabDragPreview.x, top: tabDragPreview.y, width: tabDragPreview.width }}
        aria-hidden="true"
      >{tabDragPreview.name}</div>}

      {tabMenu && <div
        className="tab-context-menu"
        role="menu"
        aria-label="拆分编辑器"
        style={{ left: tabMenu.x, top: tabMenu.y }}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <button role="menuitem" onClick={() => splitEditor("up", tabMenu.groupId, tabMenu.documentId)}><span>向上拆分</span><kbd>↑</kbd></button>
        <button role="menuitem" onClick={() => splitEditor("down", tabMenu.groupId, tabMenu.documentId)}><span>向下拆分</span><kbd>↓</kbd></button>
        <button role="menuitem" onClick={() => splitEditor("left", tabMenu.groupId, tabMenu.documentId)}><span>向左拆分</span><kbd>←</kbd></button>
        <button role="menuitem" onClick={() => splitEditor("right", tabMenu.groupId, tabMenu.documentId)}><span>向右拆分</span><kbd>→</kbd></button>
        {registeredContextMenuCommands.length > 0 && <div className="context-menu-separator" role="separator" />}
        {registeredContextMenuCommands.map((entry) => {
          const enabled = !entry.command.isEnabled || entry.command.isEnabled(pluginContext);
          return <button
            key={entry.key}
            role="menuitem"
            disabled={!enabled}
            onClick={() => {
              setTabMenu(undefined);
              if (enabled) runCommand(entry.command);
            }}
          ><span>{entry.command.label}</span><small>{entry.pluginName}</small></button>;
        })}
      </div>}

      {editorMenu && <div
        className="editor-context-menu"
        role="menu"
        aria-label="插件右键菜单"
        style={{ left: editorMenu.x, top: editorMenu.y }}
        onPointerDown={(event) => event.stopPropagation()}
      >
        {registeredContextMenuCommands.map((entry) => {
          const enabled = !entry.command.isEnabled || entry.command.isEnabled(pluginContext);
          return <button
            key={entry.key}
            role="menuitem"
            disabled={!enabled}
            onClick={() => {
              setEditorMenu(undefined);
              if (enabled) runCommand(entry.command);
            }}
          >
            <span>{entry.command.label}</span>
            <small>{entry.pluginName}</small>
          </button>;
        })}
      </div>}

      {commandMenu && <div className="modal-scrim command-scrim" onMouseDown={closeCommandPalette}>
        <CommandPalette
          commands={commandEntries}
          context={pluginContext}
          shortcutOverrides={shortcutOverrides}
          runtimePluginCount={runtimePlugins.plugins.length}
          errors={runtimePlugins.errors}
          pluginDirectoryAvailable={isTauri}
          searchRequest={commandSearchRequest}
          onRun={runCommand}
          onClose={closeCommandPalette}
          onCreatePlugin={openPluginCreator}
          onReloadPlugins={() => void reloadPlugins(true)}
          onOpenPluginDirectory={() => void showPluginDirectory()}
        />
      </div>}

      {settingsOpen && <div className="modal-scrim settings-scrim" onMouseDown={() => setSettingsOpen(false)}>
        <SettingsPanel
          preferences={preferences}
          commands={shortcutCommands}
          shortcutOverrides={shortcutOverrides}
          contextMenuCommands={contextMenuCommands}
          contextMenuOverrides={contextMenuOverrides}
          onChangePreferences={updatePreferences}
          onBindShortcut={bindCommandShortcut}
          onResetShortcut={resetCommandShortcut}
          onToggleContextMenu={toggleCommandContextMenu}
          onMessage={notify}
          onClose={() => setSettingsOpen(false)}
        />
      </div>}

      {newPluginOpen && <div className="modal-scrim" onMouseDown={() => { if (!creatingPlugin) setNewPluginOpen(false); }}>
        <form
          className="name-dialog"
          onSubmit={(event) => { event.preventDefault(); void submitNewPlugin(); }}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <header><strong>新建插件</strong><button type="button" disabled={creatingPlugin} onClick={() => setNewPluginOpen(false)} aria-label="关闭">×</button></header>
          <label htmlFor="new-plugin-name">插件名称</label>
          <input
            id="new-plugin-name"
            autoFocus
            maxLength={80}
            value={newPluginName}
            onChange={(event) => setNewPluginName(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Escape" && !creatingPlugin) setNewPluginOpen(false); }}
            placeholder="例如 Markdown 辅助工具"
          />
          <p>Chips 将创建独立插件目录和 index.ts，并立即在编辑器中打开。</p>
          <footer><button type="button" disabled={creatingPlugin} onClick={() => setNewPluginOpen(false)}>取消</button><button className="primary" type="submit" disabled={creatingPlugin || !newPluginName.trim()}>{creatingPlugin ? "正在创建…" : "创建并编辑"}</button></footer>
        </form>
      </div>}

      {gotoOpen && <div className="modal-scrim" onMouseDown={() => setGotoOpen(false)}><form className="goto-dialog" onSubmit={(event) => { event.preventDefault(); goto(gotoLine); }} onMouseDown={(event) => event.stopPropagation()}><label>跳转到行</label><input autoFocus inputMode="numeric" value={gotoLine} onChange={(event) => setGotoLine(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") setGotoOpen(false); }} placeholder={`1 – ${editorViews.current.get(`${activeGroup.id}:${activeId}`)?.state.doc.lines ?? 1}`} /><small>Enter 跳转 · Esc 关闭</small></form></div>}

      {externalPath && <div className="notification-card"><div><strong>文件已在外部修改</strong><span>{shortPath(externalPath)}</span></div><button onClick={() => setExternalPath(undefined)}>保留当前版本</button><button className="primary" onClick={() => void reloadExternal()}>重新加载</button></div>}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
