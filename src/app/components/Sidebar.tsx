import type { RefObject } from "react";
import type { NativeDirectoryEntry, OutlineItem, RecoverySnapshot } from "../../types";
import type { SidebarPanel } from "../types";
import type { DirectoryTreeState } from "../useDirectoryTree";
import { DirectoryTree } from "./DirectoryTree";

interface SidebarProps {
  panel: SidebarPanel | null;
  outline: OutlineItem[];
  directoryTree?: DirectoryTreeState;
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
  onCreateDirectoryEntry: (parentPath: string, name: string, isDirectory: boolean) => Promise<void>;
  onDeleteDirectoryEntry: (parentPath: string, entry: NativeDirectoryEntry) => void;
  onRenameDirectoryEntry: (parentPath: string | undefined, oldName: string, newName: string, isDirectory: boolean) => Promise<void>;
  onGoto: (line: number) => void;
  onRestoreSnapshot: (snapshot: RecoverySnapshot) => void;
}

export function Sidebar({
  panel,
  outline,
  directoryTree,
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
  onCreateDirectoryEntry,
  onDeleteDirectoryEntry,
  onRenameDirectoryEntry,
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
          {directoryTree && <DirectoryTree
            key={directoryTree.root.path}
            tree={directoryTree}
            activePath={activePath}
            onToggleDirectory={onToggleDirectory}
            onOpenFile={onOpenDirectoryFile}
            onClose={onCloseDirectory}
            onCreate={onCreateDirectoryEntry}
            onDelete={onDeleteDirectoryEntry}
            onRename={onRenameDirectoryEntry}
          />}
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
