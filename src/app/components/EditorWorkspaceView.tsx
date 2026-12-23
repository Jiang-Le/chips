import type { MutableRefObject } from "react";
import type { EditorView } from "@codemirror/view";
import type { EditorWorkspace, GroupLayout } from "../../editor/groups";
import { getEditorGroup } from "../../editor/groups";
import { inferLanguageFromContent, languageFromFile } from "../../editor/languages";
import { EditorSurface } from "../../editor/EditorSurface";
import { PluginViewHost } from "../../plugins/PluginViewHost";
import type { PluginContext, PluginView } from "../../plugins/sdk";
import type { EditorDocument, EditorPreferences, CursorInfo } from "../../types";
import type { DocumentPluginView } from "../types";
import type { PointerDrag, TabDragPreview, TabDropTarget } from "../dragDrop";
import { breadcrumbPath, relativePath } from "../paths";

interface EditorWorkspaceViewProps {
  workspace: EditorWorkspace;
  documents: EditorDocument[];
  preferences: EditorPreferences;
  activePlugins: Array<{ editorExtensions?: (document: EditorDocument) => unknown[] }>;
  runtimePluginRevision: number;
  pluginExtensionRevision: number;
  pluginViews: Map<string, PluginView>;
  documentPluginViews: Map<string, DocumentPluginView>;
  openedDirectoryPath?: string;
  chipsDirectoryPath?: string;
  tabDropTarget?: TabDropTarget;
  tabDragPreview?: TabDragPreview;
  fileDropTargetGroupId?: string;
  editorViews: MutableRefObject<Map<string, EditorView>>;
  pointerDrag: MutableRefObject<PointerDrag | undefined>;
  suppressTabClick: MutableRefObject<boolean>;
  pluginContext: PluginContext;
  onActivateDocument: (id: string, groupId?: string) => void;
  onCloseDocument: (groupId: string, id: string) => void;
  onShowTabMenu: (event: React.MouseEvent, groupId: string, documentId: string) => void;
  onShowEditorMenu: (event: React.MouseEvent, groupId: string, documentId: string) => void;
  onUpdateDocument: (id: string, updater: (document: EditorDocument) => EditorDocument) => void;
  onCursor: (info: CursorInfo) => void;
  onClosePluginView: (key?: string) => void;
  onPluginViewError: (viewKey: string, error: unknown) => void;
}

function Breadcrumb({ document, openedDirectoryPath, chipsDirectoryPath }: {
  document?: EditorDocument;
  openedDirectoryPath?: string;
  chipsDirectoryPath?: string;
}) {
  if (!document?.path) return null;
  const filePath = document.path;
  const directoryPath = [openedDirectoryPath, chipsDirectoryPath].find((path) => path && relativePath(filePath, path) !== undefined);
  const displayPath = breadcrumbPath(filePath, directoryPath);
  const parts = displayPath.split("/").filter(Boolean);
  return <div className="editor-breadcrumb" title={displayPath}>
    {displayPath.startsWith("/") && <span className="breadcrumb-part root">/</span>}
    {parts.map((part, index) => <span className="breadcrumb-section" key={`${part}-${index}`}>
      {(displayPath.startsWith("/") || index > 0) && <span className="breadcrumb-separator">›</span>}
      <span className="breadcrumb-part">{part}</span>
    </span>)}
  </div>;
}

export function EditorWorkspaceView({
  workspace,
  documents,
  preferences,
  activePlugins,
  runtimePluginRevision,
  pluginExtensionRevision,
  pluginViews,
  documentPluginViews,
  openedDirectoryPath,
  chipsDirectoryPath,
  tabDropTarget,
  tabDragPreview,
  fileDropTargetGroupId,
  editorViews,
  pointerDrag,
  suppressTabClick,
  pluginContext,
  onActivateDocument,
  onCloseDocument,
  onShowTabMenu,
  onShowEditorMenu,
  onUpdateDocument,
  onCursor,
  onClosePluginView,
  onPluginViewError,
}: EditorWorkspaceViewProps) {
  const renderLayout = (node: GroupLayout): React.ReactNode => {
    if (node.kind === "split") {
      return <div className={`split-node ${node.orientation}`} key={node.id}>
        {node.children.map(renderLayout)}
      </div>;
    }

    const group = workspace.groups.find((item) => item.id === node.groupId);
    if (!group) return null;
    const groupDocuments = group.documentIds
      .map((id) => documents.find((document) => document.id === id))
      .filter((document): document is EditorDocument => Boolean(document));
    const groupActiveDocument = groupDocuments.find((document) => document.id === group.activeDocumentId);

    return <section
      className={`editor-group ${groupActiveDocument?.path ? "with-breadcrumb" : ""} ${group.id === workspace.activeGroupId ? "active-group" : ""} ${group.id === tabDropTarget?.groupId ? "drop-target" : ""}`}
      key={group.id}
      data-editor-group-id={group.id}
      onMouseDown={() => {
        if (group.activeDocumentId) onActivateDocument(group.activeDocumentId, group.id);
      }}
    >
      <div className="group-tabs" role="tablist" aria-label="编辑器标签页">
        {groupDocuments.map((document) => <div
          className={`group-tab ${document.id === group.activeDocumentId ? "active" : ""} ${tabDragPreview?.sourceGroupId === group.id && tabDragPreview.documentId === document.id ? "dragging" : ""}`}
          key={document.id}
          onContextMenu={(event) => onShowTabMenu(event, group.id, document.id)}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            const bounds = event.currentTarget.getBoundingClientRect();
            pointerDrag.current = {
              groupId: group.id,
              documentId: document.id,
              name: document.name,
              startX: event.clientX,
              startY: event.clientY,
              offsetX: event.clientX - bounds.left,
              offsetY: event.clientY - bounds.top,
              width: bounds.width,
              dragging: false,
            };
          }}
        >
          <button
            type="button"
            role="tab"
            aria-selected={document.id === group.activeDocumentId}
            className="group-tab-select"
            onPointerDown={(event) => {
              if (event.button !== 1) return;
              event.preventDefault();
              event.stopPropagation();
            }}
            onPointerUp={(event) => {
              if (event.button !== 1) return;
              event.preventDefault();
              event.stopPropagation();
              onCloseDocument(group.id, document.id);
            }}
            onClick={(event) => {
              if (event.button !== 0) {
                event.preventDefault();
                event.stopPropagation();
                return;
              }
              if (suppressTabClick.current) {
                suppressTabClick.current = false;
                event.preventDefault();
                return;
              }
              onActivateDocument(document.id, group.id);
            }}
          >
            <span>{document.dirty && <i />} {document.name}</span>
          </button>
          <button type="button" className="group-tab-close" aria-label={`关闭 ${document.name}`} onClick={(event) => { event.stopPropagation(); onCloseDocument(group.id, document.id); }} onPointerDown={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()}>×</button>
        </div>)}
      </div>

      <Breadcrumb document={groupActiveDocument} openedDirectoryPath={openedDirectoryPath} chipsDirectoryPath={chipsDirectoryPath} />

      <div className="group-editor-stack">
        {groupDocuments.map((document) => {
          const visible = document.id === group.activeDocumentId;
          const viewKey = `${group.id}:${document.id}`;
          const pluginView = document.pluginViewKey ? pluginViews.get(document.pluginViewKey) : undefined;
          const documentView = documentPluginViews.get(document.id);
          return <div className={`editor-slot ${visible ? "active" : ""} ${documentView ? `with-document-view document-view-${documentView.placement}` : ""}`} key={document.id} style={documentView ? { "--plugin-view-size": documentView.size ?? "40%" } as React.CSSProperties : undefined}>
            {document.pluginViewKey
              ? pluginView
                ? <PluginViewHost view={pluginView} context={pluginContext} onError={onPluginViewError} />
                : <div className="empty-state">插件视图不可用</div>
              : <>
                <div className="document-editor-pane" onContextMenu={(event) => onShowEditorMenu(event, group.id, document.id)}>
                  <EditorSurface
                    document={document}
                    active={visible}
                    preferences={preferences}
                    extraExtensions={activePlugins.flatMap((plugin) => plugin.editorExtensions?.(document) ?? []) as never[]}
                    extraExtensionsKey={`${runtimePluginRevision}:${pluginExtensionRevision}:${document.language}:${document.readOnly ? 1 : 0}`}
                    onChange={(id, content) => onUpdateDocument(id, (current) => {
                      const languageSource = current.languageSource ?? (current.path ? "filename" : "auto");
                      const language = languageSource === "filename"
                        ? languageFromFile(current.name, content)
                        : !current.path && languageSource === "auto" ? inferLanguageFromContent(content) : current.language;
                      return { ...current, content, language, languageSource, dirty: true };
                    })}
                    onCursor={(info) => {
                      const currentGroup = getEditorGroup(workspace);
                      if (currentGroup.id === group.id && currentGroup.activeDocumentId === document.id) onCursor(info);
                    }}
                    onFocus={(id) => onActivateDocument(id, group.id)}
                    onReady={(_, view) => view ? editorViews.current.set(viewKey, view) : editorViews.current.delete(viewKey)}
                  />
                </div>
                {documentView && <section className="document-plugin-view" aria-label={documentView.view.title} style={documentView.style}>
                  <header><div><strong>{documentView.view.title}</strong>{documentView.view.subtitle && <span>{documentView.view.subtitle}</span>}</div><button type="button" aria-label={`关闭 ${documentView.view.title}`} onClick={() => onClosePluginView(documentView.view.key)}>×</button></header>
                  <div className="document-plugin-view-content"><PluginViewHost view={documentView.view} context={pluginContext} onError={onPluginViewError} /></div>
                </section>}
              </>}
          </div>;
        })}
      </div>

      {fileDropTargetGroupId === group.id && <div className="file-drop-overlay" aria-live="polite"><strong>松开以在此编辑器组打开</strong><span>支持文件和目录</span></div>}
    </section>;
  };

  return <>{renderLayout(workspace.layout)}</>;
}
