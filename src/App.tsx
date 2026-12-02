import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EditorSelection, EditorState, type Extension } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import { openSearchPanel, selectNextOccurrence } from "@codemirror/search";
import { addCursorAbove, addCursorBelow, redo, undo } from "@codemirror/commands";
import { APP_SHORTCUT_COMMANDS, type AppCommandId } from "./commands";
import { EditorSurface } from "./editor/EditorSurface";
import {
  activateDocumentInGroup,
  createEditorWorkspace,
  documentViewCount,
  getEditorGroup,
  insertDocumentInGroup,
  moveDocumentToGroup,
  removeDocumentFromGroup,
  splitEditorGroup,
  type EditorWorkspace,
  type GroupLayout,
  type SplitDirection,
} from "./editor/groups";
import { buildOutline, inferLanguageFromContent, languageExtension, languageFromName } from "./editor/languages";
import { chipsTheme } from "./editor/theme";
import {
  chooseAndReadFile,
  chooseDirectory,
  confirmDiscardUnsavedChanges,
  createRuntimePlugin,
  createWindow,
  deleteRecoverySnapshot,
  executeCommand as executeNativeCommand,
  fileExists,
  isTauri,
  loadWorkspaceSession,
  listRecoverySnapshots,
  onAppMenu,
  onFileDragDrop,
  onWindowCloseRequested,
  onRuntimePluginsChanged,
  onExternalFileChange,
  readDirectory,
  readFileAtPath,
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
import { PluginViewHost } from "./plugins/PluginViewHost";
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
  EditorDocument,
  EditorPreferences,
  LanguageId,
  LineEnding,
  NativeDirectoryEntry,
  NativeDirectoryListing,
  NativeTextFile,
  RecoverySnapshot,
  TextEncoding,
} from "./types";
import { createWorkspaceSession, restoreWorkspaceSession } from "./session";

const PREFS_KEY = "chips.preferences.v1";
const COMMAND_SHORTCUTS_KEY = "chips.command-shortcuts.v1";
const COMMAND_CONTEXT_MENUS_KEY = "chips.command-context-menus.v1";
const SIDEBAR_WIDTH_KEY = "chips.sidebar-width.v1";
const DEFAULT_SIDEBAR_WIDTH = 240;
const MIN_SIDEBAR_WIDTH = 180;
const MAX_SIDEBAR_WIDTH = 480;
const LANGUAGE_OPTIONS: Array<{ value: LanguageId; label: string }> = [
  { value: "text", label: "纯文本" },
  { value: "markdown", label: "Markdown" },
  { value: "json", label: "JSON" },
  { value: "javascript", label: "JavaScript / TypeScript" },
  { value: "python", label: "Python" },
  { value: "go", label: "Go" },
];
const emptyCursor: CursorInfo = { line: 1, column: 1, selections: 1, selectedCharacters: 0 };

function newId(): string {
  return crypto.randomUUID();
}

function blankDocument(index = 1): EditorDocument {
  return {
    id: newId(),
    name: index === 1 ? "未命名" : `未命名 ${index}`,
    content: "",
    encoding: "utf-8",
    lineEnding: "LF",
    language: "text",
    languageSource: "auto",
    dirty: false,
  };
}

function fromNative(file: NativeTextFile): EditorDocument {
  return {
    id: newId(),
    name: file.name,
    path: file.path,
    content: file.content,
    encoding: file.encoding,
    lineEnding: file.lineEnding,
    language: languageFromName(file.name),
    languageSource: "filename",
    dirty: false,
    lastModified: file.modifiedMillis,
  };
}

function normalizeDocumentLanguage(document: EditorDocument): EditorDocument {
  const languageSource = document.languageSource ?? (document.path ? "filename" : "auto");
  return {
    ...document,
    language: !document.path && languageSource === "auto"
      ? inferLanguageFromContent(document.content)
      : document.language,
    languageSource,
  };
}

function storedJson<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) as T : fallback;
  } catch {
    return fallback;
  }
}

function shortPath(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts.length > 3 ? `…/${parts.slice(-3).join("/")}` : path;
}

function normalizedPath(path: string): string {
  const normalized = path.replace(/\\/g, "/").replace(/\/+$/, "");
  return normalized || "/";
}

function relativePath(filePath: string, directoryPath: string): string | undefined {
  const file = normalizedPath(filePath);
  const directory = normalizedPath(directoryPath);
  const caseInsensitive = /^[A-Za-z]:\//.test(file) || /^[A-Za-z]:\//.test(directory);
  const comparableFile = caseInsensitive ? file.toLowerCase() : file;
  const comparableDirectory = caseInsensitive ? directory.toLowerCase() : directory;
  const prefix = directory === "/" ? "/" : `${comparableDirectory}/`;
  if (!comparableFile.startsWith(prefix)) return undefined;
  return file.slice(directory === "/" ? 1 : directory.length + 1);
}

function breadcrumbPath(filePath: string, directoryPath?: string): string {
  if (directoryPath) {
    const relative = relativePath(filePath, directoryPath);
    if (relative !== undefined) return relative;
  }
  return normalizedPath(filePath);
}

function wordCount(text: string): number {
  const latin = text.match(/[\p{L}\p{N}_'-]+/gu)?.length ?? 0;
  const cjk = text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu)?.length ?? 0;
  return latin + cjk;
}

function clampSidebarWidth(width: number): number {
  const availableWidth = Math.max(MIN_SIDEBAR_WIDTH, window.innerWidth - 320);
  return Math.round(Math.max(MIN_SIDEBAR_WIDTH, Math.min(width, MAX_SIDEBAR_WIDTH, availableWidth)));
}

function nativeMenuAccelerator(shortcut?: string): string | null {
  if (!shortcut) return null;
  const aliases: Record<string, string> = {
    Mod: "CmdOrCtrl",
    Meta: "Command",
    Ctrl: "Control",
    ArrowUp: "Up",
    ArrowDown: "Down",
    ArrowLeft: "Left",
    ArrowRight: "Right",
    Equal: "=",
    Minus: "-",
    Comma: ",",
    Period: ".",
    Slash: "/",
    Backslash: "\\",
    Backquote: "`",
    BracketLeft: "[",
    BracketRight: "]",
    Semicolon: ";",
    Quote: "'",
  };
  return shortcut.split("+").map((part) => aliases[part] ?? part).join("+");
}

function removeDocumentFromAllGroups(workspace: EditorWorkspace, documentId: string): EditorWorkspace {
  return workspace.groups.reduce((current, group) => {
    const currentGroup = current.groups.find((candidate) => candidate.id === group.id);
    return currentGroup?.documentIds.includes(documentId)
      ? removeDocumentFromGroup(current, group.id, documentId)
      : current;
  }, workspace);
}

function editorGroupAtPoint(x: number, y: number): string | undefined {
  return document
    .elementFromPoint(x, y)
    ?.closest<HTMLElement>("[data-editor-group-id]")
    ?.dataset.editorGroupId;
}

interface TabDropTarget {
  groupId: string;
  index: number;
  indicator?: { left: number; top: number; height: number };
}

interface ClosedTab {
  document: EditorDocument;
  groupId: string;
  index: number;
  pluginView?: PluginView;
  documentView?: DocumentPluginView;
}

interface DocumentPluginView {
  view: PluginView;
  placement: "right" | "bottom";
  size?: string;
  style?: Record<string, string>;
}

function tabDropTargetAtPoint(x: number, y: number, workspace: EditorWorkspace): TabDropTarget | undefined {
  const element = document.elementFromPoint(x, y);
  const groupElement = element?.closest<HTMLElement>("[data-editor-group-id]");
  const groupId = groupElement?.dataset.editorGroupId;
  const group = workspace.groups.find((candidate) => candidate.id === groupId);
  if (!groupElement || !groupId || !group) return undefined;

  const tabBar = groupElement.querySelector<HTMLElement>(".group-tabs");
  const tabBarBounds = tabBar?.getBoundingClientRect();
  if (!tabBar || !tabBarBounds || y < tabBarBounds.top || y > tabBarBounds.bottom) {
    return { groupId, index: group.documentIds.length };
  }

  const tabs = [...tabBar.querySelectorAll<HTMLElement>(".group-tab")];
  const index = tabs.findIndex((tab) => x < tab.getBoundingClientRect().left + tab.getBoundingClientRect().width / 2);
  const insertionIndex = index < 0 ? tabs.length : index;
  const indicatorLeft = insertionIndex < tabs.length
    ? tabs[insertionIndex].getBoundingClientRect().left
    : tabs.at(-1)?.getBoundingClientRect().right ?? tabBarBounds.left;
  return {
    groupId,
    index: insertionIndex,
    indicator: { left: indicatorLeft, top: tabBarBounds.top + 4, height: tabBarBounds.height - 8 },
  };
}

function fileDropClientPoint(position: { x: number; y: number }): { x: number; y: number } {
  const scale = /Windows/i.test(navigator.userAgent) ? window.devicePixelRatio || 1 : 1;
  return { x: position.x / scale, y: position.y / scale };
}

export function App() {
  const [documents, setDocuments] = useState<EditorDocument[]>([blankDocument()]);
  const [workspace, setWorkspace] = useState(() => createEditorWorkspace(documents[0].id));
  const [cursor, setCursor] = useState<CursorInfo>(emptyCursor);
  const [preferences, setPreferences] = useState<EditorPreferences>(() => ({
    theme: "system",
    appFontSize: 12,
    editorFontSize: 14,
    wordWrap: false,
    tabSize: 2,
    insertSpaces: true,
    autoSave: false,
    ...storedJson<Partial<EditorPreferences>>(PREFS_KEY, {}),
  }));
  const [openedDirectory, setOpenedDirectory] = useState<NativeDirectoryListing>();
  const [directoryEntries, setDirectoryEntries] = useState<Record<string, NativeDirectoryEntry[]>>({});
  const [expandedDirectories, setExpandedDirectories] = useState<Set<string>>(() => new Set());
  const [loadingDirectories, setLoadingDirectories] = useState<Set<string>>(() => new Set());
  const [recovery, setRecovery] = useState<RecoverySnapshot[]>([]);
  const [sidebar, setSidebar] = useState<"files" | "outline" | "recovery" | null>(null);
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
  const pointerDrag = useRef<{
    groupId: string;
    documentId: string;
    name: string;
    startX: number;
    startY: number;
    offsetX: number;
    offsetY: number;
    width: number;
    dragging: boolean;
  } | undefined>(undefined);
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
  const pluginViewsRef = useRef(pluginViews);
  const documentPluginViewsRef = useRef(documentPluginViews);
  documentsRef.current = documents;
  workspaceRef.current = workspace;
  preferencesRef.current = preferences;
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
    setPreferences((current) => ({ ...current, ...update }));
  }, []);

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
      language: pluginDocument.language ?? languageFromName(pluginDocument.name),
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

  const toggleSidebar = useCallback((panel: "files" | "outline" | "recovery") => {
    setSidebar((current) => current === panel ? null : panel);
  }, []);

  const closeDirectory = useCallback(() => {
    setOpenedDirectory(undefined);
    setDirectoryEntries({});
    setExpandedDirectories(new Set());
    setLoadingDirectories(new Set());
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
    const document = fromNative(file);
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
    setOpenedDirectory(listing);
    setDirectoryEntries({ [listing.path]: listing.entries });
    setExpandedDirectories(new Set([listing.path]));
    setLoadingDirectories(new Set());
    setSidebar("files");
  }, []);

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

  const toggleDirectory = useCallback(async (path: string) => {
    if (expandedDirectories.has(path)) {
      setExpandedDirectories((current) => {
        const next = new Set(current);
        next.delete(path);
        return next;
      });
      return;
    }

    setExpandedDirectories((current) => new Set(current).add(path));
    if (directoryEntries[path]) return;
    setLoadingDirectories((current) => new Set(current).add(path));
    try {
      const listing = await readDirectory(path);
      setDirectoryEntries((current) => ({ ...current, [path]: listing.entries }));
    } catch (error) {
      setExpandedDirectories((current) => {
        const next = new Set(current);
        next.delete(path);
        return next;
      });
      notify(`读取目录失败 · ${String(error)}`);
    } finally {
      setLoadingDirectories((current) => {
        const next = new Set(current);
        next.delete(path);
        return next;
      });
    }
  }, [directoryEntries, expandedDirectories, notify]);

  const openDirectoryFile = useCallback(async (path: string) => {
    try {
      await openNative(await readFileAtPath(path));
    } catch (error) {
      notify(`打开失败 · ${String(error)}`);
    }
  }, [notify, openNative]);

  const saveById = useCallback(async (id: string, saveAs = false, silent = false): Promise<boolean> => {
    const document = documentsRef.current.find((item) => item.id === id);
    if (!document) return false;
    if (document.pluginViewKey) return true;
    try {
      const result = await saveDocumentFile(document, saveAs);
      ignoreFileEventsUntil.current.set(result.path, Date.now() + 1200);
      const name = result.path.split(/[\\/]/).pop() ?? document.name;
      const nextDocuments: EditorDocument[] = documentsRef.current.map((item) => item.id === id ? {
        ...item,
        path: result.path,
        name,
        language: languageFromName(name),
        languageSource: "filename" as const,
        dirty: false,
        lastModified: result.modifiedMillis,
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
      case "sidebar_files": toggleSidebar("files"); break;
      case "sidebar_outline": toggleSidebar("outline"); break;
      case "sidebar_recovery": toggleSidebar("recovery"); break;
      case "split_up": splitEditor("up"); break;
      case "split_down": splitEditor("down"); break;
      case "split_left": splitEditor("left"); break;
      case "split_right": splitEditor("right"); break;
      case "toggle_word_wrap": setPreferences((current) => ({ ...current, wordWrap: !current.wordWrap })); break;
      case "toggle_auto_save": setPreferences((current) => ({ ...current, autoSave: !current.autoSave })); break;
      case "plugin_commands": openCommandPalette(); break;
      case "create_plugin": openPluginCreator(); break;
      case "reload_plugins": void reloadPlugins(true); break;
      case "open_plugin_directory": void showPluginDirectory(); break;
    }
  }, [closeDocument, commandMenu, createNewDocument, openCommandPalette, openDirectory, openFile, openPluginCreator, reloadPlugins, reopenClosedTab, saveById, showPluginDirectory, splitEditor, switchTab, toggleSidebar]);

  const bindCommandShortcut = useCallback((commandKey: string, shortcut: string | null): boolean => {
    const target = shortcutCommands.find((entry) => entry.key === commandKey);
    if (!target) return false;
    const canonical = shortcut ? canonicalizeShortcut(shortcut) : undefined;
    const conflict = canonical ? shortcutCommands.find((entry) => (
      entry.key !== commandKey
      && effectiveCommandShortcut(entry, shortcutOverrides) === canonical
    )) : undefined;

    setShortcutOverrides((current) => {
      const next = { ...current };
      if (canonical) {
        if (conflict) {
          next[conflict.key] = null;
        }
        if (canonical === canonicalizeShortcut(target.defaultShortcut)) delete next[commandKey];
        else next[commandKey] = canonical;
      } else {
        next[commandKey] = null;
      }
      localStorage.setItem(COMMAND_SHORTCUTS_KEY, JSON.stringify(next));
      return next;
    });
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
    setShortcutOverrides((current) => {
      const next = { ...current };
      if (conflict) next[conflict.key] = null;
      delete next[commandKey];
      localStorage.setItem(COMMAND_SHORTCUTS_KEY, JSON.stringify(next));
      return next;
    });
    if (conflict) notify(`已恢复“${target.label}”，并从“${conflict.label}”移除相同快捷键`);
  }, [notify, shortcutCommands, shortcutOverrides]);

  const reloadExternal = useCallback(async () => {
    if (!externalPath) return;
    const document = documentsRef.current.find((item) => item.path === externalPath);
    if (!document) return;
    try {
      const file = await readFileAtPath(externalPath, document.encoding);
      updateDocument(document.id, (current) => ({ ...current, content: file.content, lineEnding: file.lineEnding, dirty: false, lastModified: file.modifiedMillis }));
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
    const unlistenPromise = onExternalFileChange((path) => {
      if ((ignoreFileEventsUntil.current.get(path) ?? 0) > Date.now()) return;
      if (documentsRef.current.some((document) => document.path === path)) setExternalPath(path);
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
      if (event.repeat || commandMenu || newPluginOpen || gotoOpen || settingsOpen) return;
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
        updateDocument(activeDocument.id, (current) => ({ ...current, content: file.content, encoding, lineEnding: file.lineEnding, lastModified: file.modifiedMillis }));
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

  const renderDirectoryEntries = (parentPath: string, depth = 0): React.ReactNode => {
    return (directoryEntries[parentPath] ?? []).map((entry) => {
      const expanded = entry.isDirectory && expandedDirectories.has(entry.path);
      const loading = entry.isDirectory && loadingDirectories.has(entry.path);
      return <div className="directory-node" key={entry.path}>
        <button
          className={`directory-entry ${entry.isDirectory ? "directory" : "file"} ${activeDocument.path === entry.path ? "active" : ""}`}
          style={{ paddingLeft: 8 + depth * 14 }}
          title={entry.path}
          onClick={() => entry.isDirectory ? void toggleDirectory(entry.path) : void openDirectoryFile(entry.path)}
        >
          <span className="tree-chevron">{entry.isDirectory ? loading ? "…" : expanded ? "⌄" : "›" : ""}</span>
          <span className="tree-kind" aria-hidden="true">{entry.isDirectory ? "▰" : "·"}</span>
          <span className="tree-label">{entry.name}</span>
        </button>
        {expanded && renderDirectoryEntries(entry.path, depth + 1)}
      </div>;
    });
  };

  const renderBreadcrumb = (document?: EditorDocument): React.ReactNode => {
    if (!document?.path) return null;
    const displayPath = breadcrumbPath(document.path, openedDirectory?.path);
    const parts = displayPath.split("/").filter(Boolean);
    return <div className="editor-breadcrumb" title={displayPath}>
      {displayPath.startsWith("/") && <span className="breadcrumb-part root">/</span>}
      {parts.map((part, index) => <span className="breadcrumb-section" key={`${part}-${index}`}>
        {(displayPath.startsWith("/") || index > 0) && <span className="breadcrumb-separator">›</span>}
        <span className="breadcrumb-part">{part}</span>
      </span>)}
    </div>;
  };

  const renderLayout = (node: GroupLayout): React.ReactNode => {
    if (node.kind === "split") {
      return <div className={`split-node ${node.orientation}`} key={node.id}>
        {node.children.map(renderLayout)}
      </div>;
    }

    const group = workspace.groups.find((item) => item.id === node.groupId);
    if (!group) return null;
    const groupDocuments = group.documentIds
      .map((id) => documents.find((document) => document.id === id))
      .filter((document): document is EditorDocument => Boolean(document));
    const groupActiveDocument = groupDocuments.find((document) => document.id === group.activeDocumentId);

    return <section
      className={`editor-group ${groupActiveDocument?.path ? "with-breadcrumb" : ""} ${group.id === workspace.activeGroupId ? "active-group" : ""} ${group.id === tabDropTarget?.groupId ? "drop-target" : ""}`}
      key={group.id}
      data-editor-group-id={group.id}
      onMouseDown={() => {
        if (group.activeDocumentId) activateDocument(group.activeDocumentId, group.id);
      }}
    >
      <div className="group-tabs" role="tablist" aria-label="编辑器标签页">
        {groupDocuments.map((document) => <div
          className={`group-tab ${document.id === group.activeDocumentId ? "active" : ""} ${tabDragPreview?.sourceGroupId === group.id && tabDragPreview.documentId === document.id ? "dragging" : ""}`}
          key={document.id}
          onContextMenu={(event) => showTabMenu(event, group.id, document.id)}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            const bounds = event.currentTarget.getBoundingClientRect();
            pointerDrag.current = {
              groupId: group.id,
              documentId: document.id,
              name: document.name,
              startX: event.clientX,
              startY: event.clientY,
              offsetX: event.clientX - bounds.left,
              offsetY: event.clientY - bounds.top,
              width: bounds.width,
              dragging: false,
            };
          }}
        >
          <button
            type="button"
            role="tab"
            aria-selected={document.id === group.activeDocumentId}
            className="group-tab-select"
            onPointerDown={(event) => {
              if (event.button !== 1) return;
              event.preventDefault();
              event.stopPropagation();
            }}
            onPointerUp={(event) => {
              if (event.button !== 1) return;
              event.preventDefault();
              event.stopPropagation();
              void closeDocument(group.id, document.id);
            }}
            onClick={(event) => {
              if (event.button !== 0) {
                event.preventDefault();
                event.stopPropagation();
                return;
              }
              if (suppressTabClick.current) {
                suppressTabClick.current = false;
                event.preventDefault();
                return;
              }
              activateDocument(document.id, group.id);
            }}
          >
            <span>{document.dirty && <i />} {document.name}</span>
          </button>
          <button
            type="button"
            className="group-tab-close"
            aria-label={`关闭 ${document.name}`}
            onClick={(event) => { event.stopPropagation(); void closeDocument(group.id, document.id); }}
            onPointerDown={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
          >×
          </button>
        </div>)}
      </div>

      {renderBreadcrumb(groupActiveDocument)}

      <div className="group-editor-stack">
        {groupDocuments.map((document) => {
          const visible = document.id === group.activeDocumentId;
          const viewKey = `${group.id}:${document.id}`;
          const pluginView = document.pluginViewKey ? pluginViews.get(document.pluginViewKey) : undefined;
          const documentView = documentPluginViews.get(document.id);
          return <div
            className={`editor-slot ${visible ? "active" : ""} ${documentView ? `with-document-view document-view-${documentView.placement}` : ""}`}
            key={document.id}
            style={documentView ? { "--plugin-view-size": documentView.size ?? "40%" } as React.CSSProperties : undefined}
          >
            {document.pluginViewKey
              ? pluginView
                ? <PluginViewHost view={pluginView} context={pluginContext} onError={handlePluginViewError} />
                : <div className="empty-state">插件视图不可用</div>
              : <>
                <div className="document-editor-pane" onContextMenu={(event) => showEditorMenu(event, group.id, document.id)}><EditorSurface
                  document={document}
                  active={visible}
                  preferences={preferences}
                  extraExtensions={activePlugins.flatMap((plugin) => plugin.editorExtensions?.(document) ?? [])}
                  extraExtensionsKey={`${runtimePlugins.revision}:${pluginExtensionRevision}:${document.language}:${document.readOnly ? 1 : 0}`}
                  onChange={(id, content) => updateDocument(id, (current) => {
                    const languageSource = current.languageSource ?? (current.path ? "filename" : "auto");
                    return {
                      ...current,
                      content,
                      language: !current.path && languageSource === "auto"
                        ? inferLanguageFromContent(content)
                        : current.language,
                      languageSource,
                      dirty: true,
                    };
                  })}
                  onCursor={(info) => {
                    const current = workspaceRef.current;
                    const currentGroup = getEditorGroup(current);
                    if (currentGroup.id === group.id && currentGroup.activeDocumentId === document.id) setCursor(info);
                  }}
                  onFocus={(id) => activateDocument(id, group.id)}
                  onReady={(_, view) => view ? editorViews.current.set(viewKey, view) : editorViews.current.delete(viewKey)}
                /></div>
                {documentView && <section className="document-plugin-view" aria-label={documentView.view.title} style={documentView.style}>
                  <header>
                    <div><strong>{documentView.view.title}</strong>{documentView.view.subtitle && <span>{documentView.view.subtitle}</span>}</div>
                    <button type="button" aria-label={`关闭 ${documentView.view.title}`} onClick={() => closePluginView(documentView.view.key)}>×</button>
                  </header>
                  <div className="document-plugin-view-content">
                    <PluginViewHost view={documentView.view} context={pluginContext} onError={handlePluginViewError} />
                  </div>
                </section>}
              </>}
          </div>;
        })}
      </div>

      {fileDropTargetGroupId === group.id && <div className="file-drop-overlay" aria-live="polite">
        <strong>松开以在此编辑器组打开</strong>
        <span>支持文件和目录</span>
      </div>}
    </section>;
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
        <nav className="activity-rail" aria-label="侧边栏">
          <button className={sidebar === "files" ? "active" : ""} onClick={() => toggleSidebar("files")} title="文件" aria-pressed={sidebar === "files"}>▱</button>
          <button className={sidebar === "outline" ? "active" : ""} onClick={() => toggleSidebar("outline")} title="文档大纲" aria-pressed={sidebar === "outline"}>☷</button>
        </nav>

        <aside className="sidebar">
          {sidebar === "files" && <>
            <div className="sidebar-heading">
              <span>文件</span>
              <div className="sidebar-actions"><button onClick={() => void openFile()}>打开文件</button><button onClick={() => void openDirectory()}>打开目录</button></div>
            </div>
            <div className="file-sidebar-content">
              {openedDirectory && <section className="directory-section">
                <div className="directory-root-row">
                  <button
                    className="directory-root"
                    title={openedDirectory.path}
                    onClick={() => void toggleDirectory(openedDirectory.path)}
                  >
                    <span>{expandedDirectories.has(openedDirectory.path) ? "⌄" : "›"}</span>
                    <strong>{openedDirectory.name}</strong>
                  </button>
                  <button className="directory-close" title="关闭目录" aria-label={`关闭目录 ${openedDirectory.name}`} onClick={closeDirectory}>×</button>
                </div>
                {expandedDirectories.has(openedDirectory.path) && <div className="directory-tree">
                  {(directoryEntries[openedDirectory.path]?.length ?? 0) === 0
                    ? <div className="empty-state compact">目录为空</div>
                    : renderDirectoryEntries(openedDirectory.path)}
                </div>}
              </section>}
            </div>
          </>}
          {sidebar === "outline" && <>
            <div className="sidebar-heading"><span>文档大纲</span><small>{outline.length}</small></div>
            <div className="sidebar-list outline-list">
              {outline.length === 0 && <div className="empty-state">当前语言没有可用的结构</div>}
              {outline.map((item, index) => <button key={`${item.line}-${index}`} style={{ paddingLeft: 12 + (item.level - 1) * 12 }} onClick={() => goto(item.line)}><strong>{item.label}</strong><small>{item.detail} · {item.line}</small></button>)}
            </div>
          </>}
          {sidebar === "recovery" && <>
            <div className="sidebar-heading"><span>恢复快照</span><small>{recovery.length}</small></div>
            <div className="sidebar-list">
              {recovery.length === 0 && <div className="empty-state">没有待恢复的草稿</div>}
              {recovery.map((item) => <button key={item.id} onClick={() => restoreSnapshot(item)}><strong>{item.name}</strong><small>{new Date(item.savedAt).toLocaleString()}</small></button>)}
            </div>
          </>}
          {sidebar && <div
            className="sidebar-resizer"
            role="separator"
            aria-label="调整侧边栏宽度"
            aria-orientation="vertical"
            aria-valuemin={MIN_SIDEBAR_WIDTH}
            aria-valuemax={MAX_SIDEBAR_WIDTH}
            aria-valuenow={sidebarWidth}
            tabIndex={0}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              sidebarResize.current = { startX: event.clientX, startWidth: sidebarWidth };
              setResizingSidebar(true);
              document.body.classList.add("sidebar-resizing");
              event.preventDefault();
            }}
            onDoubleClick={() => setSidebarWidth(clampSidebarWidth(DEFAULT_SIDEBAR_WIDTH))}
            onKeyDown={(event) => {
              if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
              setSidebarWidth((current) => clampSidebarWidth(current + (event.key === "ArrowLeft" ? -10 : 10)));
              event.preventDefault();
            }}
          />}
        </aside>

        <main className="main-pane">
          <div className="editor-workspace">
            {renderLayout(workspace.layout)}
          </div>

          <footer className="statusbar">
            {activeDocument.pluginViewKey
              ? <><div /><div /></>
              : <>
                <div><span>Ln {cursor.line}, Col {cursor.column}</span>{cursor.selections > 1 && <span>{cursor.selections} 个光标</span>}{cursor.selectedCharacters > 0 && <span>已选 {cursor.selectedCharacters}</span>}</div>
                <div>
                  <span>{wordCount(activeDocument.content)} 字</span>
                  <select disabled={activeDocument.readOnly} value={activeDocument.lineEnding} onChange={(event) => updateDocument(activeDocument.id, (current) => ({ ...current, lineEnding: event.target.value as LineEnding, dirty: true }))}><option>LF</option><option>CRLF</option></select>
                  <select disabled={activeDocument.readOnly} value={activeDocument.encoding} onChange={(event) => void setEncoding(event.target.value as TextEncoding)}><option value="utf-8">UTF-8</option><option value="gb2312">GB2312</option><option value="latin1">Latin1</option></select>
                  <select
                    disabled={activeDocument.readOnly}
                    value={activeDocument.language}
                    onChange={(event) => updateDocument(activeDocument.id, (current) => ({
                      ...current,
                      language: event.target.value as LanguageId,
                      languageSource: "manual",
                    }))}
                  >
                    {LANGUAGE_OPTIONS.map((option) => <option value={option.value} key={option.value}>
                      {option.label}{activeDocument.languageSource === "auto" && activeDocument.language === option.value ? " · 自动" : ""}
                    </option>)}
                  </select>
                </div>
              </>}
          </footer>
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
          onToggleContextMenu={(commandKey, enabled) => {
            const target = contextMenuCommands.find((entry) => entry.key === commandKey);
            if (!target) return;
            setContextMenuOverrides((current) => {
              const next = { ...current };
              if (enabled === Boolean(target.contextMenu)) delete next[commandKey];
              else next[commandKey] = enabled;
              localStorage.setItem(COMMAND_CONTEXT_MENUS_KEY, JSON.stringify(next));
              return next;
            });
            notify(`${enabled ? "已加入" : "已移除"}右键菜单 · ${target.label}`);
          }}
          onMessage={notify}
          onClose={() => setSettingsOpen(false)}
        />
      </div>}

      {newPluginOpen && <div className="modal-scrim" onMouseDown={() => { if (!creatingPlugin) setNewPluginOpen(false); }}>
        <form
          className="plugin-create-dialog"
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
