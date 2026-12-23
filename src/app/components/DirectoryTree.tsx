import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import type { NativeDirectoryEntry } from "../../types";
import type { DirectoryTreeState } from "../useDirectoryTree";

interface DirectoryTreeProps {
  tree: DirectoryTreeState;
  activePath?: string;
  onToggleDirectory: (path: string) => void;
  onOpenFile: (path: string) => void;
  onClose?: () => void;
  allowRootRename?: boolean;
  onCreate: (parentPath: string, name: string, isDirectory: boolean) => Promise<void>;
  onDelete: (parentPath: string, entry: NativeDirectoryEntry) => void;
  onRename: (parentPath: string | undefined, oldName: string, newName: string, isDirectory: boolean) => Promise<void>;
}

type MenuTarget = { path: string; entry?: NativeDirectoryEntry; parentPath?: string };

function DirectoryEntries({
  parentPath, depth, tree, activePath, onToggleDirectory, onOpenFile, onShowMenu,
}: Pick<DirectoryTreeProps, "tree" | "activePath" | "onToggleDirectory" | "onOpenFile"> & {
  parentPath: string;
  depth: number;
  onShowMenu: (event: MouseEvent<HTMLButtonElement>, target: MenuTarget) => void;
}) {
  return <>
    {(tree.entries[parentPath] ?? []).map((entry) => {
      const expanded = entry.isDirectory && tree.expanded.has(entry.path);
      const loading = entry.isDirectory && tree.loading.has(entry.path);
      return <div className="directory-node" key={entry.path}>
        <button
          className={`directory-entry ${entry.isDirectory ? "directory" : "file"} ${activePath === entry.path ? "active" : ""}`}
          style={{ paddingLeft: 8 + depth * 14 }}
          title={entry.path}
          aria-expanded={entry.isDirectory ? expanded : undefined}
          onClick={() => entry.isDirectory ? onToggleDirectory(entry.path) : onOpenFile(entry.path)}
          onContextMenu={(event) => onShowMenu(event, { path: entry.path, entry, parentPath })}
        >
          <span className="tree-chevron">{entry.isDirectory ? loading ? "…" : expanded ? "⌄" : "›" : ""}</span>
          <span className="tree-kind" aria-hidden="true">{entry.isDirectory ? "▰" : "·"}</span>
          <span className="tree-label">{entry.name}</span>
        </button>
        {expanded && <DirectoryEntries
          parentPath={entry.path}
          depth={depth + 1}
          tree={tree}
          activePath={activePath}
          onToggleDirectory={onToggleDirectory}
          onOpenFile={onOpenFile}
          onShowMenu={onShowMenu}
        />}
      </div>;
    })}
  </>;
}

function EntryNameDialog({
  isDirectory, initialName, onSubmit, onClose,
}: {
  isDirectory: boolean;
  initialName?: string;
  onSubmit: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(initialName ?? "");
  const [error, setError] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const action = initialName === undefined ? "创建" : "重命名";
  const canSubmit = !submitting && name.trim().length > 0 && name !== initialName;

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    if (initialName !== undefined) {
      const extensionStart = initialName.lastIndexOf(".");
      const selectionEnd = !isDirectory && extensionStart > 0 ? extensionStart : initialName.length;
      dialog?.querySelector("input")?.setSelectionRange(0, selectionEnd);
    }
    return () => dialog?.close();
  }, [initialName, isDirectory]);

  const submit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setError(undefined);
    try {
      await onSubmit(name);
      onClose();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setSubmitting(false);
    }
  };

  return <dialog
    ref={dialogRef}
    className="directory-name-dialog"
    aria-labelledby="directory-name-title"
    onCancel={(event) => { event.preventDefault(); if (!submitting) onClose(); }}
    onClick={(event) => { if (event.target === event.currentTarget && !submitting) onClose(); }}
  >
    <form className="name-dialog" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <header><strong id="directory-name-title">{initialName === undefined ? (isDirectory ? "新建目录" : "新建文件") : "重命名"}</strong></header>
      <label htmlFor="directory-entry-name">{isDirectory ? "目录名称" : "文件名称"}</label>
      <input id="directory-entry-name" autoFocus value={name} readOnly={submitting} onChange={(event) => {
        setName(event.target.value);
        setError(undefined);
      }} />
      {error && <p className="directory-name-error" role="alert">{error}</p>}
      <footer>
        <button type="button" disabled={submitting} onClick={onClose}>取消</button>
        <button type="submit" className="primary" disabled={!canSubmit}>{submitting ? `正在${action}…` : action}</button>
      </footer>
    </form>
  </dialog>;
}

export function DirectoryTree({ tree, activePath, onToggleDirectory, onOpenFile, onClose, allowRootRename = true, onCreate, onDelete, onRename }: DirectoryTreeProps) {
  const { root } = tree;
  const [menu, setMenu] = useState<{ target: MenuTarget; x: number; y: number; trigger: HTMLButtonElement }>();
  const [nameRequest, setNameRequest] = useState<{ isDirectory: boolean; initialName?: string; submit: (name: string) => Promise<void> }>();
  const menuRef = useRef<HTMLDivElement>(null);
  const rootExpanded = tree.expanded.has(root.path);

  useLayoutEffect(() => {
    const element = menuRef.current;
    if (!menu || !element) return;
    element.style.left = `${Math.max(8, Math.min(menu.x, window.innerWidth - element.offsetWidth - 8))}px`;
    element.style.top = `${Math.max(8, Math.min(menu.y, window.innerHeight - element.offsetHeight - 8))}px`;
    element.querySelector("button")?.focus({ preventScroll: true });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(undefined);
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target) && event.target !== menu.trigger) close();
    };
    window.addEventListener("pointerdown", closeOutside);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("pointerdown", closeOutside);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  }, [menu]);

  const showContextMenu = (event: MouseEvent<HTMLButtonElement>, target: MenuTarget) => {
    event.preventDefault();
    event.stopPropagation();
    const trigger = event.currentTarget;
    const bounds = trigger.getBoundingClientRect();
    const atPointer = event.type === "contextmenu" && (event.clientX !== 0 || event.clientY !== 0);
    setMenu({ target, trigger, x: atPointer ? event.clientX : bounds.left, y: atPointer ? event.clientY : bounds.bottom });
  };

  const startCreation = (path: string, isDirectory: boolean) => {
    setMenu(undefined);
    setNameRequest({ isDirectory, submit: (name) => onCreate(path, name, isDirectory) });
  };
  const canCreate = menu && (!menu.target.entry || (menu.target.entry.isDirectory && menu.target.entry.canDelete));
  const editableEntry = menu?.target.entry?.canDelete ? menu.target.entry : undefined;
  const canRename = menu && (editableEntry || (allowRootRename && !menu.target.entry && root.name !== root.path));

  const startRename = (target: MenuTarget) => {
    const isDirectory = target.entry?.isDirectory ?? true;
    const initialName = target.entry?.name ?? root.name;
    setMenu(undefined);
    setNameRequest({ isDirectory, initialName, submit: (name) => onRename(target.parentPath, initialName, name, isDirectory) });
  };

  return <>
    <section className="directory-section" aria-label={root.name}>
      <div className="directory-root-row">
        <button className="directory-root" title={root.path} aria-expanded={rootExpanded}
          onClick={() => onToggleDirectory(root.path)}
          onContextMenu={(event) => showContextMenu(event, { path: root.path })}>
          <span aria-hidden="true">{rootExpanded ? "⌄" : "›"}</span><strong>{root.name}</strong>
        </button>
        <button className="directory-close" title="目录操作" aria-label="目录操作" aria-haspopup="menu"
          aria-expanded={menu?.target.path === root.path}
          onClick={(event) => {
            if (menu?.trigger === event.currentTarget) setMenu(undefined);
            else showContextMenu(event, { path: root.path });
          }}>⋯</button>
        {onClose && <button className="directory-close" title="关闭目录" aria-label={`关闭目录 ${root.name}`} onClick={onClose}>×</button>}
      </div>
      {rootExpanded && <div className="directory-tree">
        {tree.entries[root.path]?.length === 0
          ? <div className="empty-state compact">目录为空</div>
          : <DirectoryEntries
            parentPath={root.path}
            depth={0}
            tree={tree}
            activePath={activePath}
            onToggleDirectory={onToggleDirectory}
            onOpenFile={onOpenFile}
            onShowMenu={showContextMenu}
          />}
      </div>}
    </section>
    {menu && (canCreate || editableEntry) && <div
      ref={menuRef}
      className="tab-context-menu directory-context-menu"
      role="menu"
      aria-label="文件和目录操作"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          setMenu(undefined);
          menu.trigger.focus({ preventScroll: true });
        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const items = Array.from(event.currentTarget.querySelectorAll("button"));
          const index = items.findIndex((item) => item === document.activeElement);
          const offset = event.key === "ArrowDown" ? 1 : -1;
          items[(index + offset + items.length) % items.length]?.focus();
        } else if (event.key === "Tab") {
          setMenu(undefined);
          menu.trigger.focus({ preventScroll: true });
        }
      }}
    >
      {canCreate && <>
        <button role="menuitem" onClick={() => startCreation(menu.target.path, false)}>新建文件…</button>
        <button role="menuitem" onClick={() => startCreation(menu.target.path, true)}>新建目录…</button>
      </>}
      {canRename && <button role="menuitem" onClick={() => startRename(menu.target)}>重命名…</button>}
      {editableEntry && menu.target.parentPath && <button role="menuitem"
        onClick={() => {
          setMenu(undefined);
          if (menu.target.parentPath) onDelete(menu.target.parentPath, editableEntry);
        }}>{editableEntry.isDirectory ? "删除目录…" : "删除文件…"}</button>}
    </div>}
    {nameRequest && <EntryNameDialog
      isDirectory={nameRequest.isDirectory}
      initialName={nameRequest.initialName}
      onSubmit={nameRequest.submit}
      onClose={() => setNameRequest(undefined)}
    />}
  </>;
}
