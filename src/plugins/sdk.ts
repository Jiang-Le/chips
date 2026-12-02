import { syntaxTree } from "@codemirror/language";
import { MergeView, diff, unifiedMergeView } from "@codemirror/merge";
import {
  Compartment,
  EditorSelection,
  EditorState,
  Facet,
  StateEffect,
  StateField,
  type Extension,
} from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType } from "@codemirror/view";
import type { EditorDocument, LanguageId } from "../types";

export interface PluginDocument {
  key: string;
  name: string;
  content: string;
  language?: LanguageId;
  readOnly?: boolean;
}

export type PluginSplitDirection = "up" | "down" | "left" | "right";

export interface PluginEditorGroup {
  id: string;
  documentIds: readonly string[];
  activeDocumentId: string | null;
}

export interface PluginEditorOptions {
  readOnly?: boolean;
  language?: LanguageId;
}

export interface PluginCommandResult {
  command: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  succeeded: boolean;
}

export interface PluginTemporaryFile {
  content: string;
  suffix?: string;
  placeholder?: string;
}

export type PluginViewPlacement = "right" | "bottom";

export interface PluginViewOpenOptions {
  documentId?: string;
  placement?: PluginViewPlacement;
  size?: string;
  style?: Record<string, string>;
}

export interface PluginView {
  key: string;
  title: string;
  subtitle?: string;
  mount(
    container: HTMLElement,
    context: PluginContext,
  ): void | (() => void) | Promise<void | (() => void)>;
}

export interface PluginContext {
  getActiveDocument(): EditorDocument;
  getDocuments(): readonly EditorDocument[];
  getEditorView(documentId?: string): EditorView | undefined;
  getEditorGroups(): readonly PluginEditorGroup[];
  getActiveEditorGroup(): PluginEditorGroup;
  getDocumentExtensions(documentId: string, options?: PluginEditorOptions): Extension[];
  updateDocument(documentId: string, updater: (document: EditorDocument) => EditorDocument): void;
  openDocument(document: PluginDocument): string;
  showDocument(documentId: string, groupId?: string): void;
  splitEditor(documentId: string, direction: PluginSplitDirection, groupId?: string): string;
  moveDocument(documentId: string, sourceGroupId: string, targetGroupId: string): void;
  refreshEditorExtensions(): void;
  onDocumentsChanged(listener: (documents: readonly EditorDocument[]) => void): () => void;
  saveDocument(documentId?: string): Promise<boolean>;
  executeCommand(
    program: string,
    args?: readonly string[],
    workingDirectory?: string,
    temporaryFile?: PluginTemporaryFile,
  ): Promise<PluginCommandResult>;
  openView(view: PluginView, options?: PluginViewOpenOptions): string;
  closeView(key?: string): void;
  notify(message: string): void;
}

export interface EditorCommand {
  id: string;
  label: string;
  /** 是否默认注册到编辑器右键菜单，可在设置中调整。 */
  contextMenu?: boolean;
  isEnabled?: (context: PluginContext) => boolean;
  run(context: PluginContext): void | Promise<void>;
}

export interface ChipsPlugin {
  id: string;
  name: string;
  commands?: EditorCommand[];
  editorExtensions?: (document: EditorDocument) => Extension[];
  activate?: (context: PluginContext) => void | (() => void);
}

export function definePlugin(plugin: ChipsPlugin): ChipsPlugin {
  return plugin;
}

export const codemirror = Object.freeze({
  Compartment,
  Decoration,
  EditorSelection,
  EditorState,
  EditorView,
  Facet,
  MergeView,
  StateEffect,
  StateField,
  syntaxTree,
  ViewPlugin,
  WidgetType,
  diff,
  unifiedMergeView,
});
