export type TextEncoding = "utf-8" | "gb2312" | "latin1";
export type LineEnding = "LF" | "CRLF";
export type LanguageId = "text" | "markdown" | "json" | "javascript" | "python";

export interface EditorDocument {
  id: string;
  name: string;
  path?: string;
  content: string;
  encoding: TextEncoding;
  lineEnding: LineEnding;
  language: LanguageId;
  dirty: boolean;
  lastModified?: number;
}

export interface NativeTextFile {
  path: string;
  name: string;
  content: string;
  encoding: TextEncoding;
  lineEnding: LineEnding;
  modifiedMillis: number;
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
  savedAt: number;
}

export interface OutlineItem {
  label: string;
  detail: string;
  line: number;
  level: number;
}

export interface EditorPreferences {
  wordWrap: boolean;
  tabSize: number;
  insertSpaces: boolean;
  autoSave: boolean;
}
