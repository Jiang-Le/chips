import type { EditorDocument } from "../types";
import type { PluginView } from "../plugins/sdk";

export type SidebarPanel = "chips" | "files" | "outline" | "recovery";

export interface DocumentPluginView {
  view: PluginView;
  placement: "right" | "bottom";
  size?: string;
  style?: Record<string, string>;
}

export interface ClosedTab {
  document: EditorDocument;
  groupId: string;
  index: number;
  pluginView?: PluginView;
  documentView?: DocumentPluginView;
}

export interface ContextMenuPosition {
  groupId: string;
  documentId: string;
  x: number;
  y: number;
}
