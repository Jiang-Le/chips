import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow, type DragDropEvent } from "@tauri-apps/api/window";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { confirm, open, save } from "@tauri-apps/plugin-dialog";
import type { WorkspaceSession } from "./session";
import type {
  EditorDocument,
  DiskFileVersion,
  DirectoryEntryRename,
  NativeDirectoryEntry,
  NativeDirectoryListing,
  NativeTextFile,
  RecoverySnapshot,
  TextEncoding,
  LineEnding,
} from "./types";

export const isTauri = "__TAURI_INTERNALS__" in window;

export async function chooseAndReadFile(): Promise<NativeTextFile | null> {
  if (!isTauri) return null;
  const selected = await open({
    multiple: false,
    directory: false,
  });
  if (!selected) return null;
  return invoke<NativeTextFile>("read_text_file", { path: selected });
}

export async function chooseDirectory(): Promise<NativeDirectoryListing | null> {
  if (!isTauri) return null;
  const selected = await open({ multiple: false, directory: true });
  if (!selected) return null;
  return readDirectory(selected);
}

export async function confirmDiscardUnsavedChanges(name: string): Promise<boolean> {
  const message = `“${name}”有未保存的更改。确定关闭吗？`;
  if (!isTauri) return window.confirm(message);
  return confirm(message, {
    title: "未保存的更改",
    kind: "warning",
    okLabel: "关闭",
    cancelLabel: "取消",
  });
}

export async function readDirectory(path: string): Promise<NativeDirectoryListing> {
  return invoke<NativeDirectoryListing>("read_directory", { path });
}

export async function readChipsDirectory(): Promise<NativeDirectoryListing> {
  return invoke<NativeDirectoryListing>("read_chips_directory");
}

export async function watchChipsDirectory(): Promise<void> {
  await invoke("watch_chips_directory");
}

export async function onChipsDirectoryChanged(callback: () => void): Promise<UnlistenFn> {
  return getCurrentWebviewWindow().listen("chips-directory-changed", callback);
}

export async function revealChipsDirectory(): Promise<void> {
  await invoke("reveal_chips_directory");
}

export async function createDirectoryEntry(root: string, parent: string, name: string, isDirectory: boolean) {
  return invoke<NativeDirectoryEntry>("create_directory_entry", { root, parent, name, isDirectory });
}

export async function confirmDirectoryEntryRemoval(entry: NativeDirectoryEntry): Promise<boolean> {
  const useTrash = navigator.userAgent.includes("Mac");
  const action = useTrash ? "移到废纸篓" : "永久删除";
  const message = `确定将“${entry.name}”${entry.isDirectory ? "及其中的所有内容" : ""}${action}吗？`;
  if (!isTauri) return window.confirm(message);
  return confirm(message, { title: action, kind: "warning", okLabel: action, cancelLabel: "取消" });
}

export async function deleteDirectoryEntry(root: string, parent: string, entry: NativeDirectoryEntry) {
  await invoke("delete_directory_entry", { root, parent, name: entry.name, isDirectory: entry.isDirectory });
}

export async function onDirectoryEntryRemoved(callback: (parentPath: string, entry: NativeDirectoryEntry) => void): Promise<UnlistenFn> {
  if (!isTauri) return () => undefined;
  const windowLabel = getCurrentWebviewWindow().label;
  return listen<{ parentPath: string; entry: NativeDirectoryEntry; sourceWindow: string }>("directory-entry-removed", ({ payload }) => {
    if (payload.sourceWindow !== windowLabel) callback(payload.parentPath, payload.entry);
  });
}

export async function renameDirectoryEntry(root: string, parent: string | undefined, name: string, newName: string, isDirectory: boolean) {
  return invoke<DirectoryEntryRename>("rename_directory_entry", { root, parent, name, newName, isDirectory });
}

export async function onDirectoryEntryRenamed(callback: (change: DirectoryEntryRename) => void): Promise<UnlistenFn> {
  if (!isTauri) return () => undefined;
  const windowLabel = getCurrentWebviewWindow().label;
  return listen<DirectoryEntryRename & { sourceWindow: string }>("directory-entry-renamed", ({ payload }) => {
    if (payload.sourceWindow !== windowLabel) callback(payload);
  });
}

export async function readFileAtPath(path: string, preferredEncoding?: TextEncoding): Promise<NativeTextFile> {
  return invoke<NativeTextFile>("read_text_file", { path, preferredEncoding });
}

export async function fileExists(path: string): Promise<boolean> {
  if (!isTauri) return true;
  return invoke<boolean>("file_exists", { path });
}

export interface CommandExecutionResult {
  command: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  succeeded: boolean;
}

export interface TemporaryFileRequest {
  content: string;
  suffix?: string;
  placeholder?: string;
}

export async function executeCommand(
  program: string,
  arguments_: readonly string[] = [],
  workingDirectory?: string,
  temporaryFile?: TemporaryFileRequest,
): Promise<CommandExecutionResult> {
  if (!isTauri) throw new Error("请在 Tauri 桌面窗口中执行命令");
  return invoke<CommandExecutionResult>("execute_command", {
    program,
    arguments: [...arguments_],
    workingDirectory,
    temporaryFile,
  });
}

export async function saveDocumentFile(document: EditorDocument, saveAs = false, onlyIfExists = false) {
  if (!isTauri) throw new Error("请在 Tauri 桌面窗口中保存文件");
  let path = document.path;
  if (!path || saveAs) {
    const selected = await save({ defaultPath: document.name });
    if (!selected) throw new DOMException("用户取消了保存", "AbortError");
    path = selected;
  }
  return invoke<({ path: string } & DiskFileVersion) | null>("write_text_file", {
    path,
    content: document.content,
    encoding: document.encoding,
    lineEnding: document.lineEnding,
    onlyIfExists,
  });
}

export async function watchFile(path: string, previousPath?: string): Promise<void> {
  if (isTauri) await invoke("watch_file", { path, previousPath });
}

export async function onExternalFileChange(callback: (path: string, diskRevision: string | null) => void): Promise<UnlistenFn> {
  if (!isTauri) return () => undefined;
  return listen<{ path: string; diskRevision: string | null }>("external-file-change", ({ payload }) => {
    callback(payload.path, payload.diskRevision);
  });
}

export async function createWindow(): Promise<void> {
  if (isTauri) await invoke("new_window");
}

export async function onFileDragDrop(callback: (event: DragDropEvent) => void): Promise<UnlistenFn> {
  if (!isTauri) return () => undefined;
  return getCurrentWindow().onDragDropEvent((event) => callback(event.payload));
}

export async function loadWorkspaceSession(): Promise<WorkspaceSession | null> {
  if (!isTauri) return null;
  return invoke<WorkspaceSession | null>("load_workspace_session");
}

export async function saveWorkspaceSession(session: WorkspaceSession): Promise<void> {
  if (isTauri) await invoke("save_workspace_session", { session });
}

export async function onWindowCloseRequested(callback: () => Promise<void>): Promise<UnlistenFn> {
  if (!isTauri) return () => undefined;
  const window = getCurrentWindow();
  return window.onCloseRequested(async (event) => {
    event.preventDefault();
    try {
      await callback();
    } finally {
      await window.destroy();
    }
  });
}

export async function onAppMenu(callback: (command: string) => void): Promise<UnlistenFn> {
  if (!isTauri) return () => undefined;
  return getCurrentWebviewWindow().listen<string>("app-menu", (event) => callback(event.payload));
}

export async function setMenuShortcuts(
  bindings: Array<{ menuId: string; accelerator: string | null }>,
): Promise<void> {
  if (isTauri) await invoke("set_menu_shortcuts", { bindings });
}

export interface RuntimePluginSource {
  name: string;
  path: string;
  source: string;
  modifiedMillis: number;
}

export interface RuntimePluginListing {
  directory: string;
  sources: RuntimePluginSource[];
  errors: Array<{ file: string; message: string }>;
}

export async function listRuntimePluginSources(): Promise<RuntimePluginListing> {
  if (!isTauri) return { directory: "", sources: [], errors: [] };
  return invoke<RuntimePluginListing>("list_runtime_plugins");
}

export async function createRuntimePlugin(name: string): Promise<NativeTextFile> {
  if (!isTauri) throw new Error("请在 Tauri 桌面窗口中创建插件");
  return invoke<NativeTextFile>("create_runtime_plugin", { name });
}

export async function watchRuntimePluginDirectory(): Promise<void> {
  if (isTauri) await invoke("watch_runtime_plugins");
}

export async function onRuntimePluginsChanged(callback: () => void): Promise<UnlistenFn> {
  if (!isTauri) return () => undefined;
  return listen("runtime-plugins-changed", callback);
}

export async function revealPluginDirectory(): Promise<void> {
  if (!isTauri) throw new Error("请在 Tauri 桌面窗口中打开插件目录");
  await invoke("reveal_runtime_plugin_directory");
}

export async function saveRecoverySnapshot(document: EditorDocument): Promise<void> {
  if (!isTauri || !document.dirty) return;
  const snapshot: RecoverySnapshot = {
    id: document.id,
    path: document.path,
    name: document.name,
    content: document.content,
    encoding: document.encoding,
    lineEnding: document.lineEnding,
    language: document.language,
    languageSource: document.languageSource,
    savedAt: Date.now(),
  };
  await invoke("save_recovery_snapshot", { snapshot });
}

export async function listRecoverySnapshots(): Promise<RecoverySnapshot[]> {
  if (!isTauri) return [];
  return invoke<RecoverySnapshot[]>("list_recovery_snapshots");
}

export async function deleteRecoverySnapshot(id: string): Promise<void> {
  if (isTauri) await invoke("delete_recovery_snapshot", { id });
}

export function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

export function detectLineEnding(text: string): LineEnding {
  return text.includes("\r\n") ? "CRLF" : "LF";
}
