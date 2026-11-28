import type { Extension } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { EditorDocument, LanguageId } from "../types";

export interface PluginDocument {
  key: string;
  name: string;
  content: string;
  language?: LanguageId;
}

export interface PluginContext {
  getActiveDocument(): EditorDocument;
  getDocuments(): readonly EditorDocument[];
  getEditorView(documentId?: string): EditorView | undefined;
  updateDocument(documentId: string, updater: (document: EditorDocument) => EditorDocument): void;
  openDocument(document: PluginDocument): void;
  openComparison(leftDocumentId: string, rightDocumentId: string): void;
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
