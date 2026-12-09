import { inferLanguageFromContent, languageFromName } from "../editor/languages";
import type { EditorDocument, NativeTextFile } from "../types";

export function newId(): string {
  return crypto.randomUUID();
}

export function blankDocument(index = 1): EditorDocument {
  return {
    id: newId(),
    name: index === 1 ? "未命名" : `未命名 ${index}`,
    content: "",
    encoding: "utf-8",
    lineEnding: "LF",
    language: "text",
    languageSource: "auto",
    dirty: false,
  };
}

export function documentFromNative(file: NativeTextFile): EditorDocument {
  return {
    id: newId(),
    name: file.name,
    path: file.path,
    content: file.content,
    encoding: file.encoding,
    lineEnding: file.lineEnding,
    language: languageFromName(file.name),
    languageSource: "filename",
    dirty: false,
    lastModified: file.modifiedMillis,
  };
}

export function normalizeDocumentLanguage(document: EditorDocument): EditorDocument {
  const languageSource = document.languageSource ?? (document.path ? "filename" : "auto");
  return {
    ...document,
    language: !document.path && languageSource === "auto"
      ? inferLanguageFromContent(document.content)
      : document.language,
    languageSource,
  };
}
