import { inferLanguageFromContent, languageFromFile } from "../editor/languages";
import type { DirectoryEntryRename, EditorDocument, NativeTextFile } from "../types";
import { renamedEntryPath } from "./paths";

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
    language: languageFromFile(file.name, file.content),
    languageSource: "filename",
    dirty: false,
    lastModified: file.modifiedMillis,
    diskRevision: file.diskRevision,
  };
}

export function normalizeDocumentLanguage(document: EditorDocument): EditorDocument {
  const languageSource = document.languageSource ?? (document.path ? "filename" : "auto");
  return {
    ...document,
    language: languageSource === "filename"
      ? languageFromFile(document.name, document.content)
      : !document.path && languageSource === "auto"
        ? inferLanguageFromContent(document.content)
        : document.language,
    languageSource,
  };
}

export function renameDocumentPath(document: EditorDocument, change: DirectoryEntryRename): EditorDocument {
  if (!document.path) return document;
  const path = renamedEntryPath(document.path, change);
  if (!path || path === document.path) return document;
  if (change.entry.isDirectory) return { ...document, path };
  const name = change.entry.name;
  return {
    ...document,
    path,
    name,
    language: document.languageSource === "filename" ? languageFromFile(name, document.content) : document.language,
  };
}
