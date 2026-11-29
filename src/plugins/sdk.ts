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
import { Decoration, EditorView, keymap, ViewPlugin, WidgetType } from "@codemirror/view";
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
  openView(view: PluginView): string;
  closeView(key?: string): void;
  notify(message: string): void;
}

export interface EditorCommand {
  id: string;
  label: string;
  shortcut?: string;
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
  keymap,
  MergeView,
  StateEffect,
  StateField,
  syntaxTree,
  ViewPlugin,
  WidgetType,
  diff,
  unifiedMergeView,
});
