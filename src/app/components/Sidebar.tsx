import type { RefObject } from "react";
import type { NativeDirectoryEntry, NativeDirectoryListing, OutlineItem, RecoverySnapshot } from "../../types";
import type { SidebarPanel } from "../types";

interface SidebarProps {
  panel: SidebarPanel | null;
  outline: OutlineItem[];
  openedDirectory?: NativeDirectoryListing;
  directoryEntries: Record<string, NativeDirectoryEntry[]>;
  expandedDirectories: Set<string>;
  loadingDirectories: Set<string>;
  activePath?: string;
  recovery: RecoverySnapshot[];
  width: number;
  minWidth: number;
  maxWidth: number;
  resizeRef: RefObject<{ startX: number; startWidth: number } | undefined>;
  onResizingChange: (resizing: boolean) => void;
  onWidthChange: (width: number) => void;
  onResetWidth: () => void;
  onTogglePanel: (panel: SidebarPanel) => void;
  onOpenFile: () => void;
  onOpenDirectory: () => void;
  onToggleDirectory: (path: string) => void;
  onOpenDirectoryFile: (path: string) => void;
  onCloseDirectory: () => void;
  onGoto: (line: number) => void;
  onRestoreSnapshot: (snapshot: RecoverySnapshot) => void;
}

function DirectoryEntries({
  parentPath,
  depth,
  entries,
  expandedDirectories,
  loadingDirectories,
  activePath,
  onToggleDirectory,
  onOpenDirectoryFile,
}: Pick<SidebarProps, "expandedDirectories" | "loadingDirectories" | "activePath" | "onToggleDirectory" | "onOpenDirectoryFile"> & {
  parentPath: string;
  depth: number;
  entries: Record<string, NativeDirectoryEntry[]>;
}) {
  return <>
    {(entries[parentPath] ?? []).map((entry) => {
      const expanded = entry.isDirectory && expandedDirectories.has(entry.path);
      const loading = entry.isDirectory && loadingDirectories.has(entry.path);
      return <div className="directory-node" key={entry.path}>
        <button
          className={`directory-entry ${entry.isDirectory ? "directory" : "file"} ${activePath === entry.path ? "active" : ""}`}
          style={{ paddingLeft: 8 + depth * 14 }}
          title={entry.path}
          onClick={() => entry.isDirectory ? onToggleDirectory(entry.path) : onOpenDirectoryFile(entry.path)}
        >
          <span className="tree-chevron">{entry.isDirectory ? loading ? "…" : expanded ? "⌄" : "›" : ""}</span>
          <span className="tree-kind" aria-hidden="true">{entry.isDirectory ? "▰" : "·"}</span>
          <span className="tree-label">{entry.name}</span>
        </button>
        {expanded && <DirectoryEntries
          parentPath={entry.path}
          depth={depth + 1}
          entries={entries}
          expandedDirectories={expandedDirectories}
          loadingDirectories={loadingDirectories}
          activePath={activePath}
          onToggleDirectory={onToggleDirectory}
          onOpenDirectoryFile={onOpenDirectoryFile}
        />}
      </div>;
    })}
  </>;
}

export function Sidebar({
  panel,
  outline,
  openedDirectory,
  directoryEntries,
  expandedDirectories,
  loadingDirectories,
  activePath,
  recovery,
  width,
  minWidth,
  maxWidth,
  resizeRef,
  onResizingChange,
  onWidthChange,
  onResetWidth,
  onTogglePanel,
  onOpenFile,
  onOpenDirectory,
  onToggleDirectory,
  onOpenDirectoryFile,
  onCloseDirectory,
  onGoto,
  onRestoreSnapshot,
}: SidebarProps) {
  return <>
    <nav className="activity-rail" aria-label="侧边栏">
      <button className={panel === "files" ? "active" : ""} onClick={() => onTogglePanel("files")} title="文件" aria-pressed={panel === "files"}>▱</button>
      <button className={panel === "outline" ? "active" : ""} onClick={() => onTogglePanel("outline")} title="文档大纲" aria-pressed={panel === "outline"}>☷</button>
    </nav>

    <aside className="sidebar">
      {panel === "files" && <>
        <div className="sidebar-heading">
          <span>文件</span>
          <div className="sidebar-actions"><button onClick={onOpenFile}>打开文件</button><button onClick={onOpenDirectory}>打开目录</button></div>
        </div>
        <div className="file-sidebar-content">
          {openedDirectory && <section className="directory-section">
            <div className="directory-root-row">
              <button className="directory-root" title={openedDirectory.path} onClick={() => onToggleDirectory(openedDirectory.path)}>
                <span>{expandedDirectories.has(openedDirectory.path) ? "⌄" : "›"}</span>
                <strong>{openedDirectory.name}</strong>
              </button>
              <button className="directory-close" title="关闭目录" aria-label={`关闭目录 ${openedDirectory.name}`} onClick={onCloseDirectory}>×</button>
            </div>
            {expandedDirectories.has(openedDirectory.path) && <div className="directory-tree">
              {(directoryEntries[openedDirectory.path]?.length ?? 0) === 0
                ? <div className="empty-state compact">目录为空</div>
                : <DirectoryEntries
                  parentPath={openedDirectory.path}
                  depth={0}
                  entries={directoryEntries}
                  expandedDirectories={expandedDirectories}
                  loadingDirectories={loadingDirectories}
                  activePath={activePath}
                  onToggleDirectory={onToggleDirectory}
                  onOpenDirectoryFile={onOpenDirectoryFile}
                />}
            </div>}
          </section>}
        </div>
      </>}

      {panel === "outline" && <>
        <div className="sidebar-heading"><span>文档大纲</span><small>{outline.length}</small></div>
        <div className="sidebar-list outline-list">
          {outline.length === 0 && <div className="empty-state">当前语言没有可用的结构</div>}
          {outline.map((item, index) => <button key={`${item.line}-${index}`} style={{ paddingLeft: 12 + (item.level - 1) * 12 }} onClick={() => onGoto(item.line)}><strong>{item.label}</strong><small>{item.detail} · {item.line}</small></button>)}
        </div>
      </>}

      {panel === "recovery" && <>
        <div className="sidebar-heading"><span>恢复快照</span><small>{recovery.length}</small></div>
        <div className="sidebar-list">
          {recovery.length === 0 && <div className="empty-state">没有待恢复的草稿</div>}
          {recovery.map((item) => <button key={item.id} onClick={() => onRestoreSnapshot(item)}><strong>{item.name}</strong><small>{new Date(item.savedAt).toLocaleString()}</small></button>)}
        </div>
      </>}

      {panel && <div
        className="sidebar-resizer"
        role="separator"
        aria-label="调整侧边栏宽度"
        aria-orientation="vertical"
        aria-valuemin={minWidth}
        aria-valuemax={maxWidth}
        aria-valuenow={width}
        tabIndex={0}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          resizeRef.current = { startX: event.clientX, startWidth: width };
          onResizingChange(true);
          document.body.classList.add("sidebar-resizing");
          event.preventDefault();
        }}
        onDoubleClick={onResetWidth}
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          onWidthChange(width + (event.key === "ArrowLeft" ? -10 : 10));
          event.preventDefault();
        }}
      />}
    </aside>
  </>;
}
