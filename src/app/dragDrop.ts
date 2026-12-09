import type { EditorWorkspace } from "../editor/groups";

export interface TabDropTarget {
  groupId: string;
  index: number;
  indicator?: { left: number; top: number; height: number };
}

export interface TabDragPreview {
  sourceGroupId: string;
  documentId: string;
  name: string;
  x: number;
  y: number;
  width: number;
}

export interface PointerDrag {
  groupId: string;
  documentId: string;
  name: string;
  startX: number;
  startY: number;
  offsetX: number;
  offsetY: number;
  width: number;
  dragging: boolean;
}

export function editorGroupAtPoint(x: number, y: number): string | undefined {
  return document
    .elementFromPoint(x, y)
    ?.closest<HTMLElement>("[data-editor-group-id]")
    ?.dataset.editorGroupId;
}

export function tabDropTargetAtPoint(x: number, y: number, workspace: EditorWorkspace): TabDropTarget | undefined {
  const element = document.elementFromPoint(x, y);
  const groupElement = element?.closest<HTMLElement>("[data-editor-group-id]");
  const groupId = groupElement?.dataset.editorGroupId;
  const group = workspace.groups.find((candidate) => candidate.id === groupId);
  if (!groupElement || !groupId || !group) return undefined;

  const tabBar = groupElement.querySelector<HTMLElement>(".group-tabs");
  const tabBarBounds = tabBar?.getBoundingClientRect();
  if (!tabBar || !tabBarBounds || y < tabBarBounds.top || y > tabBarBounds.bottom) {
    return { groupId, index: group.documentIds.length };
  }

  const tabs = [...tabBar.querySelectorAll<HTMLElement>(".group-tab")];
  const index = tabs.findIndex((tab) => x < tab.getBoundingClientRect().left + tab.getBoundingClientRect().width / 2);
  const insertionIndex = index < 0 ? tabs.length : index;
  const indicatorLeft = insertionIndex < tabs.length
    ? tabs[insertionIndex].getBoundingClientRect().left
    : tabs.at(-1)?.getBoundingClientRect().right ?? tabBarBounds.left;
  return {
    groupId,
    index: insertionIndex,
    indicator: { left: indicatorLeft, top: tabBarBounds.top + 4, height: tabBarBounds.height - 8 },
  };
}

export function fileDropClientPoint(position: { x: number; y: number }): { x: number; y: number } {
  const scale = /Windows/i.test(navigator.userAgent) ? window.devicePixelRatio || 1 : 1;
  return { x: position.x / scale, y: position.y / scale };
}
