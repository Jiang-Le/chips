import type { EditorDocument, CursorInfo, LanguageId, LineEnding, TextEncoding } from "../../types";
import { LANGUAGE_OPTIONS } from "../config";
import { wordCount } from "../paths";

interface StatusBarProps {
  document: EditorDocument;
  cursor: CursorInfo;
  onUpdateDocument: (id: string, updater: (document: EditorDocument) => EditorDocument) => void;
  onSetEncoding: (encoding: TextEncoding) => void;
}

export function StatusBar({ document, cursor, onUpdateDocument, onSetEncoding }: StatusBarProps) {
  if (document.pluginViewKey) return <footer className="statusbar"><div /><div /></footer>;
  return <footer className="statusbar">
    <div>
      <span>Ln {cursor.line}, Col {cursor.column}</span>
      {cursor.selections > 1 && <span>{cursor.selections} 个光标</span>}
      {cursor.selectedCharacters > 0 && <span>已选 {cursor.selectedCharacters}</span>}
    </div>
    <div>
      <span>{wordCount(document.content)} 字</span>
      <select disabled={document.readOnly} value={document.lineEnding} onChange={(event) => onUpdateDocument(document.id, (current) => ({ ...current, lineEnding: event.target.value as LineEnding, dirty: true }))}>
        <option>LF</option><option>CRLF</option>
      </select>
      <select disabled={document.readOnly} value={document.encoding} onChange={(event) => onSetEncoding(event.target.value as TextEncoding)}>
        <option value="utf-8">UTF-8</option><option value="gb2312">GB2312</option><option value="latin1">Latin1</option>
      </select>
      <select
        disabled={document.readOnly}
        value={document.language}
        onChange={(event) => onUpdateDocument(document.id, (current) => ({
          ...current,
          language: event.target.value as LanguageId,
          languageSource: "manual",
        }))}
      >
        {LANGUAGE_OPTIONS.map((option) => <option value={option.value} key={option.value}>
          {option.label}{document.languageSource === "auto" && document.language === option.value ? " · 自动" : ""}
        </option>)}
      </select>
    </div>
  </footer>;
}
