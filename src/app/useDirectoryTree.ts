import { useCallback, useRef, useState } from "react";
import { createDirectoryEntry, readDirectory } from "../native";
import type { DirectoryEntryRename, NativeDirectoryEntry, NativeDirectoryListing } from "../types";
import { matchesDirectoryEntryPath, renamedEntryPath } from "./paths";

export interface DirectoryTreeState {
  root: Pick<NativeDirectoryListing, "path" | "name">;
  entries: Record<string, NativeDirectoryEntry[]>;
  expanded: Set<string>;
  loading: Set<string>;
}

export function useDirectoryTree(notify: (message: string) => void) {
  const [tree, setTree] = useState<DirectoryTreeState>();
  const treeRef = useRef<DirectoryTreeState | undefined>(undefined);
  const pendingReads = useRef(new Map<string, symbol>());

  const commit = useCallback((next: DirectoryTreeState | undefined) => {
    treeRef.current = next;
    setTree(next);
  }, []);

  const showTree = useCallback(({ path, name, entries }: NativeDirectoryListing) => {
    pendingReads.current.clear();
    commit({ root: { path, name }, entries: { [path]: entries }, expanded: new Set([path]), loading: new Set() });
  }, [commit]);

  const closeTree = useCallback(() => {
    pendingReads.current.clear();
    commit(undefined);
  }, [commit]);

  const loadDirectory = useCallback(async (path: string) => {
    const current = treeRef.current;
    if (!current) return;
    const request = Symbol();
    pendingReads.current.set(path, request);
    commit({ ...current, loading: new Set(current.loading).add(path) });
    try {
      const listing = await readDirectory(path);
      const latest = treeRef.current;
      if (latest && pendingReads.current.get(path) === request) {
        commit({ ...latest, entries: { ...latest.entries, [path]: listing.entries } });
      }
    } catch (error) {
      const latest = treeRef.current;
      if (latest && pendingReads.current.get(path) === request) {
        if (!latest.entries[path]) {
          const expanded = new Set(latest.expanded);
          expanded.delete(path);
          commit({ ...latest, expanded });
        }
        notify(`读取目录失败 · ${String(error)}`);
      }
    } finally {
      const latest = treeRef.current;
      if (latest && pendingReads.current.get(path) === request) {
        pendingReads.current.delete(path);
        const loading = new Set(latest.loading);
        loading.delete(path);
        commit({ ...latest, loading });
      }
    }
  }, [commit, notify]);

  const toggleDirectory = useCallback((path: string) => {
    const current = treeRef.current;
    if (!current) return;
    const expanded = new Set(current.expanded);
    if (expanded.delete(path)) {
      commit({ ...current, expanded });
    } else {
      commit({ ...current, expanded: expanded.add(path) });
      if (!current.loading.has(path)) void loadDirectory(path);
    }
  }, [commit, loadDirectory]);

  const refreshTree = useCallback(async (listing?: NativeDirectoryListing) => {
    if (listing) {
      const current = treeRef.current;
      if (!current || current.root.path !== listing.path) {
        showTree(listing);
        return;
      }
      pendingReads.current.delete(listing.path);
      const loading = new Set(current.loading);
      loading.delete(listing.path);
      commit({ ...current, entries: { ...current.entries, [listing.path]: listing.entries }, loading });
    }
    const root = treeRef.current?.root;
    if (!root) return;
    const paths = [root.path];
    for (const path of paths) {
      if (treeRef.current?.root !== root) return;
      if (!listing || path !== root.path) await loadDirectory(path);
      const current: DirectoryTreeState | undefined = treeRef.current;
      if (current?.root !== root) return;
      for (const entry of current.entries[path] ?? []) {
        if (entry.isDirectory && current.expanded.has(entry.path)) paths.push(entry.path);
      }
    }
  }, [commit, loadDirectory, showTree]);

  const createEntry = useCallback(async (parentPath: string, name: string, isDirectory: boolean) => {
    const root = treeRef.current?.root;
    if (!root) throw new Error("请先打开目录");
    const entry = await createDirectoryEntry(root.path, parentPath, name, isDirectory);
    const current = treeRef.current;
    if (current?.root !== root) return undefined;
    // Expand each ancestor in case the creation form was opened from a collapsed folder.
    const expanded = new Set(current.expanded);
    for (const path of Object.keys(current.entries)) {
      if (matchesDirectoryEntryPath(parentPath, { path, isDirectory: true })) expanded.add(path);
    }
    expanded.add(parentPath);
    commit({ ...current, expanded });
    await loadDirectory(parentPath);
    return treeRef.current?.root === root ? entry : undefined;
  }, [commit, loadDirectory]);

  const removeEntry = useCallback((parentPath: string, entry: NativeDirectoryEntry) => {
    const current = treeRef.current;
    if (!current) return;
    if (matchesDirectoryEntryPath(current.root.path, entry)) {
      closeTree();
      return;
    }
    if (!matchesDirectoryEntryPath(entry.path, { path: current.root.path, isDirectory: true })) return;
    const isRemoved = (path: string) => matchesDirectoryEntryPath(path, entry);
    for (const path of pendingReads.current.keys()) {
      if (isRemoved(path)) pendingReads.current.delete(path);
    }
    const entries = Object.fromEntries(Object.entries(current.entries).filter(([path]) => !isRemoved(path)));
    const cachedParent = Object.keys(entries).find((path) => matchesDirectoryEntryPath(path, { path: parentPath, isDirectory: false }));
    if (cachedParent) entries[cachedParent] = entries[cachedParent].filter((child) => !isRemoved(child.path));
    commit({
      ...current,
      entries,
      expanded: new Set([...current.expanded].filter((path) => !isRemoved(path))),
      loading: new Set([...current.loading].filter((path) => !isRemoved(path))),
    });
    if (pendingReads.current.has(parentPath)) void loadDirectory(parentPath);
  }, [closeTree, commit, loadDirectory]);

  const renameEntry = useCallback((change: DirectoryEntryRename) => {
    const current = treeRef.current;
    if (!current) return;
    const { parentPath, previousPath, entry } = change;
    const renamedRoot = renamedEntryPath(current.root.path, change);
    if (!renamedRoot && !matchesDirectoryEntryPath(previousPath, { path: current.root.path, isDirectory: true })) return;

    const rebase = (path: string) => renamedEntryPath(path, change) ?? path;
    const isRenamedItem = (path: string) => matchesDirectoryEntryPath(path, { path: previousPath, isDirectory: false });
    const entries = Object.fromEntries(Object.entries(current.entries).map(([path, children]) => [
      rebase(path), children.map((child) => isRenamedItem(child.path) ? entry : { ...child, path: rebase(child.path) }),
    ]));
    const refresh = new Set<string>();
    const loading = new Set(current.loading);
    for (const path of pendingReads.current.keys()) {
      if (renamedEntryPath(path, change) !== undefined || matchesDirectoryEntryPath(path, { path: parentPath, isDirectory: false })) {
        pendingReads.current.delete(path);
        loading.delete(path);
        refresh.add(rebase(path));
      }
    }
    if (entries[parentPath]) refresh.add(parentPath);
    commit({
      root: renamedRoot ? { path: renamedRoot, name: isRenamedItem(current.root.path) ? entry.name : current.root.name } : current.root,
      entries,
      expanded: new Set([...current.expanded].map(rebase)),
      loading,
    });
    for (const path of refresh) void loadDirectory(path);
  }, [commit, loadDirectory]);

  return { tree, showTree, closeTree, toggleDirectory, refreshTree, createEntry, removeEntry, renameEntry };
}
