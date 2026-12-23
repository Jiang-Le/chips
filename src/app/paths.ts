import type { DirectoryEntryRename } from "../types";

export function shortPath(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts.length > 3 ? `…/${parts.slice(-3).join("/")}` : path;
}

export function normalizedPath(path: string): string {
  const normalized = path.replace(/\\/g, "/").replace(/\/+$/, "");
  return normalized || "/";
}

export function relativePath(filePath: string, directoryPath: string): string | undefined {
  const file = normalizedPath(filePath);
  const directory = normalizedPath(directoryPath);
  const caseInsensitive = /^[A-Za-z]:\//.test(file) || /^[A-Za-z]:\//.test(directory);
  const comparableFile = caseInsensitive ? file.toLowerCase() : file;
  const comparableDirectory = caseInsensitive ? directory.toLowerCase() : directory;
  const prefix = directory === "/" ? "/" : `${comparableDirectory}/`;
  if (!comparableFile.startsWith(prefix)) return undefined;
  return file.slice(directory === "/" ? 1 : directory.length + 1);
}

export function breadcrumbPath(filePath: string, directoryPath?: string): string {
  if (directoryPath) {
    const relative = relativePath(filePath, directoryPath);
    if (relative !== undefined) return relative;
  }
  return normalizedPath(filePath);
}

export function matchesDirectoryEntryPath(path: string, entry: { path: string; isDirectory: boolean }): boolean {
  const windows = navigator.userAgent.includes("Windows");
  const comparablePath = windows ? normalizedPath(path).toLowerCase() : path.replace(/\/+$/, "") || "/";
  const comparableEntry = windows ? normalizedPath(entry.path).toLowerCase() : entry.path.replace(/\/+$/, "") || "/";
  const prefix = comparableEntry.endsWith("/") ? comparableEntry : `${comparableEntry}/`;
  return comparablePath === comparableEntry || (entry.isDirectory && comparablePath.startsWith(prefix));
}

export function renamedEntryPath(path: string, { previousPath, entry }: DirectoryEntryRename): string | undefined {
  if (!matchesDirectoryEntryPath(path, { path: previousPath, isDirectory: entry.isDirectory })) return undefined;
  if (matchesDirectoryEntryPath(path, { path: previousPath, isDirectory: false })) return entry.path;

  const windows = navigator.userAgent.includes("Windows");
  const source = windows ? normalizedPath(previousPath) : previousPath.replace(/\/+$/, "");
  const suffix = (windows ? normalizedPath(path) : path).slice(source.length);
  return entry.path + (windows ? suffix.replace(/\//g, "\\") : suffix);
}

export function wordCount(text: string): number {
  const latin = text.match(/[\p{L}\p{N}_'-]+/gu)?.length ?? 0;
  const cjk = text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu)?.length ?? 0;
  return latin + cjk;
}
