export type TextEncoding = "utf-8" | "gb2312" | "latin1";
export type LineEnding = "LF" | "CRLF";
export type LanguageId = "text" | "markdown" | "json" | "javascript" | "python" | "go" | "shell";
export type LanguageSource = "auto" | "filename" | "manual";
export type AppTheme = "system" | "dark" | "light";

export interface EditorDocument {
  id: string;
  name: string;
  path?: string;
  content: string;
  encoding: TextEncoding;
  lineEnding: LineEnding;
  language: LanguageId;
  languageSource?: LanguageSource;
  dirty: boolean;
  readOnly?: boolean;
  pluginViewKey?: string;
  lastModified?: number;
  diskRevision?: string;
}

export interface DiskFileVersion {
  modifiedMillis: number;
  diskRevision: string;
}

export interface NativeTextFile extends DiskFileVersion {
  path: string;
  name: string;
  content: string;
  encoding: TextEncoding;
  lineEnding: LineEnding;
}

export interface NativeDirectoryEntry {
  path: string;
  name: string;
  isDirectory: boolean;
  canDelete: boolean;
}

export interface NativeDirectoryListing {
  path: string;
  name: string;
  entries: NativeDirectoryEntry[];
}

export interface DirectoryEntryRename {
  parentPath: string;
  previousPath: string;
  entry: NativeDirectoryEntry;
}

export interface CursorInfo {
  line: number;
  column: number;
  selections: number;
  selectedCharacters: number;
}

export interface RecoverySnapshot {
  id: string;
  path?: string;
  name: string;
  content: string;
  encoding: TextEncoding;
  lineEnding: LineEnding;
  language: LanguageId;
  languageSource?: LanguageSource;
  savedAt: number;
}

export interface OutlineItem {
  label: string;
  detail: string;
  line: number;
  level: number;
}

export interface EditorPreferences {
  theme: AppTheme;
  appFontSize: number;
  editorFontSize: number;
  wordWrap: boolean;
  tabSize: number;
  insertSpaces: boolean;
  autoSave: boolean;
}
