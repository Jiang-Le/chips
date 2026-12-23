declare module "@chips/plugin" {
  export type Extension = unknown;
  export interface EditorView {
    state: any;
    dom: HTMLElement;
    scrollDOM: HTMLElement;
    dispatch(...specs: any[]): void;
    destroy(): void;
    focus(): void;
  }

  export interface MergeView {
    a: EditorView;
    b: EditorView;
    dom: HTMLElement;
    destroy(): void;
  }

  export interface EditorDocument {
    id: string;
    name: string;
    path?: string;
    content: string;
    encoding: "utf-8" | "gb2312" | "latin1";
    lineEnding: "LF" | "CRLF";
    language: "text" | "markdown" | "json" | "javascript" | "python" | "go" | "shell";
    dirty: boolean;
    readOnly?: boolean;
    pluginViewKey?: string;
    lastModified?: number;
  }

  export interface PluginDocument {
    key: string;
    name: string;
    content: string;
    language?: "text" | "markdown" | "json" | "javascript" | "python" | "go" | "shell";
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
    language?: "text" | "markdown" | "json" | "javascript" | "python" | "go" | "shell";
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

  export interface ChipsPlugin {
    id: string;
    name: string;
    commands?: Array<{
      id: string;
      label: string;
      contextMenu?: boolean;
      isEnabled?: (context: PluginContext) => boolean;
      run(context: PluginContext): void | Promise<void>;
    }>;
    editorExtensions?: (document: EditorDocument) => Extension[];
    activate?: (context: PluginContext) => void | (() => void);
  }

  export function definePlugin(plugin: ChipsPlugin): ChipsPlugin;

  export const codemirror: {
    Compartment: any;
    Decoration: {
      readonly none: any;
      line(spec: { class: string }): { range(from: number): any };
      mark(spec: { class: string }): { range(from: number, to: number): any };
      set(ranges: readonly any[], sort?: boolean): any;
    };
    EditorSelection: any;
    EditorState: any;
    EditorView: {
      new(options?: any): EditorView;
      decorations: {
        from(field: any): Extension;
        of(source: (view: EditorView) => any): Extension;
      };
      baseTheme(spec: Record<string, any>): Extension;
      theme(spec: Record<string, any>): Extension;
    };
    Facet: any;
    MergeView: {
      new(config: any): MergeView;
    };
    StateEffect: any;
    StateField: any;
    syntaxTree: any;
    ViewPlugin: any;
    WidgetType: any;
    diff(
      left: string,
      right: string,
      config?: { scanLimit?: number; timeout?: number },
    ): Array<{ fromA: number; toA: number; fromB: number; toB: number }>;
    unifiedMergeView: any;
  };
}
