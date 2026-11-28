declare module "@chips/plugin" {
  export type Extension = unknown;
  export interface EditorView {
    state: any;
    dispatch(...specs: any[]): void;
    focus(): void;
  }

  export interface EditorDocument {
    id: string;
    name: string;
    path?: string;
    content: string;
    encoding: "utf-8" | "gb2312" | "latin1";
    lineEnding: "LF" | "CRLF";
    language: "text" | "markdown" | "json" | "javascript" | "python";
    dirty: boolean;
    lastModified?: number;
  }

  export interface PluginDocument {
    key: string;
    name: string;
    content: string;
    language?: "text" | "markdown" | "json" | "javascript" | "python";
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
    getDocumentExtensions(documentId: string, options?: PluginEditorOptions): Extension[];
    updateDocument(documentId: string, updater: (document: EditorDocument) => EditorDocument): void;
    openDocument(document: PluginDocument): void;
    onDocumentsChanged(listener: (documents: readonly EditorDocument[]) => void): () => void;
    openView(view: PluginView): void;
    closeView(key?: string): void;
    notify(message: string): void;
  }

  export interface ChipsPlugin {
    id: string;
    name: string;
    commands?: Array<{
      id: string;
      label: string;
      shortcut?: string;
      isEnabled?: (context: PluginContext) => boolean;
      run(context: PluginContext): void | Promise<void>;
    }>;
    editorExtensions?: (document: EditorDocument) => Extension[];
    activate?: (context: PluginContext) => void | (() => void);
  }

  export function definePlugin(plugin: ChipsPlugin): ChipsPlugin;

  export const codemirror: {
    Compartment: any;
    Decoration: any;
    EditorSelection: any;
    EditorState: any;
    EditorView: any;
    Facet: any;
    keymap: any;
    MergeView: any;
    StateEffect: any;
    StateField: any;
    syntaxTree: any;
    ViewPlugin: any;
    WidgetType: any;
    diff: any;
    unifiedMergeView: any;
  };
}
