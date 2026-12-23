import type { RefObject } from "react";
import type { NativeDirectoryEntry, OutlineItem, RecoverySnapshot } from "../../types";
import type { SidebarPanel } from "../types";
import type { DirectoryTreeState } from "../useDirectoryTree";
import { DirectoryTree } from "./DirectoryTree";

interface SidebarProps {
  panel: SidebarPanel | null;
  outline: OutlineItem[];
  directoryTree?: DirectoryTreeState;
  chipsLoading: boolean;
  chipsError?: string;
  onRefreshChipsDirectory: () => void;
  onRevealChipsDirectory: () => void;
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
  chipsLoading,
  chipsError,
  onRefreshChipsDirectory,
  onRevealChipsDirectory,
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
      <button className={panel === "chips" ? "active" : ""} onClick={() => onTogglePanel("chips")} title="Chips 文件" aria-label="Chips 文件" aria-pressed={panel === "chips"}>▦</button>
      <button className={panel === "files" ? "active" : ""} onClick={() => onTogglePanel("files")} title="文件" aria-pressed={panel === "files"}>▱</button>
      <button className={panel === "outline" ? "active" : ""} onClick={() => onTogglePanel("outline")} title="文档大纲" aria-pressed={panel === "outline"}>☷</button>
    </nav>

    <aside className="sidebar">
      {(panel === "chips" || panel === "files") && <>
        <div className="sidebar-heading">
          <span>{panel === "chips" ? "Chips 文件" : "文件"}</span>
          <div className="sidebar-actions">{panel === "chips" ? <>
            <button onClick={onRefreshChipsDirectory} disabled={chipsLoading} title="刷新 Chips 文件">刷新</button>
            <button onClick={onRevealChipsDirectory} title="在文件管理器中打开 Chips 文件目录">打开位置</button>
          </> : <><button onClick={onOpenFile}>打开文件</button><button onClick={onOpenDirectory}>打开目录</button></>}</div>
        </div>
        <div className="file-sidebar-content">
          {panel === "chips" && chipsError && <div className="empty-state" role="alert">{chipsError}<br /><button onClick={onRefreshChipsDirectory}>重新加载</button></div>}
          {panel === "chips" && !directoryTree && !chipsError && <div className="empty-state">{chipsLoading ? "正在加载默认目录…" : "请在桌面应用中使用 Chips 文件"}</div>}
          {directoryTree && <DirectoryTree
            key={`${panel}:${directoryTree.root.path}`}
            tree={directoryTree}
            activePath={activePath}
            onToggleDirectory={onToggleDirectory}
            onOpenFile={onOpenDirectoryFile}
            onClose={panel === "files" ? onCloseDirectory : undefined}
            allowRootRename={panel !== "chips"}
            onCreate={onCreateDirectoryEntry}
            onDelete={onDeleteDirectoryEntry}
            onRename={onRenameDirectoryEntry}
          />}
          {panel === "chips" && directoryTree && <p className="chips-directory-help">文件保存在 Chips 专属目录中。<br />右键目录或点击 ⋯ 新建文件和文件夹。</p>}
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
