export type SplitDirection = "up" | "down" | "left" | "right";

export interface EditorGroupState {
  id: string;
  documentIds: string[];
  activeDocumentId: string | null;
}

export type GroupLayout =
  | { kind: "group"; groupId: string }
  | {
      kind: "split";
      id: string;
      orientation: "horizontal" | "vertical";
      children: GroupLayout[];
    };

export interface EditorWorkspace {
  groups: EditorGroupState[];
  layout: GroupLayout;
  activeGroupId: string;
}

function createId(): string {
  return crypto.randomUUID();
}

function groupLeaf(groupId: string): GroupLayout {
  return { kind: "group", groupId };
}

export function createEditorWorkspace(documentId: string): EditorWorkspace {
  const groupId = createId();
  return {
    groups: [{ id: groupId, documentIds: [documentId], activeDocumentId: documentId }],
    layout: groupLeaf(groupId),
    activeGroupId: groupId,
  };
}

export function getEditorGroup(workspace: EditorWorkspace, groupId = workspace.activeGroupId): EditorGroupState {
  return workspace.groups.find((group) => group.id === groupId) ?? workspace.groups[0];
}

export function activateDocumentInGroup(workspace: EditorWorkspace, groupId: string, documentId: string): EditorWorkspace {
  return {
    ...workspace,
    activeGroupId: groupId,
    groups: workspace.groups.map((group) => group.id === groupId ? {
      ...group,
      documentIds: group.documentIds.includes(documentId) ? group.documentIds : [...group.documentIds, documentId],
      activeDocumentId: documentId,
    } : group),
  };
}

export function replaceDocumentInWorkspace(workspace: EditorWorkspace, previousId: string, documentId: string): EditorWorkspace {
  return {
    ...workspace,
    groups: workspace.groups.map((group) => {
      if (!group.documentIds.includes(previousId)) return group;
      const documentIds = group.documentIds.map((id) => id === previousId ? documentId : id);
      return {
        ...group,
        documentIds: [...new Set(documentIds)],
        activeDocumentId: group.activeDocumentId === previousId ? documentId : group.activeDocumentId,
      };
    }),
  };
}

function insertGroup(
  node: GroupLayout,
  targetGroupId: string,
  newGroupId: string,
  orientation: "horizontal" | "vertical",
  before: boolean,
): GroupLayout {
  if (node.kind === "group") {
    if (node.groupId !== targetGroupId) return node;
    const children = before
      ? [groupLeaf(newGroupId), node]
      : [node, groupLeaf(newGroupId)];
    return { kind: "split", id: createId(), orientation, children };
  }

  const directIndex = node.children.findIndex((child) => child.kind === "group" && child.groupId === targetGroupId);
  if (directIndex >= 0 && node.orientation === orientation) {
    const children = [...node.children];
    children.splice(directIndex + (before ? 0 : 1), 0, groupLeaf(newGroupId));
    return { ...node, children };
  }

  return {
    ...node,
    children: node.children.map((child) => insertGroup(child, targetGroupId, newGroupId, orientation, before)),
  };
}

export function splitEditorGroup(
  workspace: EditorWorkspace,
  groupId: string,
  documentId: string,
  direction: SplitDirection,
): EditorWorkspace {
  const newGroupId = createId();
  const orientation = direction === "left" || direction === "right" ? "horizontal" : "vertical";
  const before = direction === "left" || direction === "up";
  return {
    groups: [
      ...workspace.groups,
      { id: newGroupId, documentIds: [documentId], activeDocumentId: documentId },
    ],
    layout: insertGroup(workspace.layout, groupId, newGroupId, orientation, before),
    activeGroupId: newGroupId,
  };
}

function removeGroup(node: GroupLayout, groupId: string): GroupLayout | null {
  if (node.kind === "group") return node.groupId === groupId ? null : node;
  const children = node.children
    .map((child) => removeGroup(child, groupId))
    .filter((child): child is GroupLayout => child !== null);
  if (children.length === 0) return null;
  if (children.length === 1) return children[0];
  return { ...node, children };
}

function firstGroupId(node: GroupLayout): string {
  return node.kind === "group" ? node.groupId : firstGroupId(node.children[0]);
}

export function removeDocumentFromGroup(workspace: EditorWorkspace, groupId: string, documentId: string): EditorWorkspace {
  const group = getEditorGroup(workspace, groupId);
  const closedIndex = group.documentIds.indexOf(documentId);
  const documentIds = group.documentIds.filter((id) => id !== documentId);

  if (documentIds.length > 0) {
    const activeDocumentId = group.activeDocumentId === documentId
      ? documentIds[Math.min(Math.max(closedIndex, 0), documentIds.length - 1)]
      : group.activeDocumentId;
    return {
      ...workspace,
      activeGroupId: groupId,
      groups: workspace.groups.map((item) => item.id === groupId ? { ...item, documentIds, activeDocumentId } : item),
    };
  }

  if (workspace.groups.length === 1) {
    return {
      ...workspace,
      groups: [{ ...group, documentIds: [], activeDocumentId: null }],
      activeGroupId: groupId,
    };
  }

  const layout = removeGroup(workspace.layout, groupId) ?? workspace.layout;
  const activeGroupId = workspace.activeGroupId === groupId ? firstGroupId(layout) : workspace.activeGroupId;
  return {
    groups: workspace.groups.filter((item) => item.id !== groupId),
    layout,
    activeGroupId,
  };
}

export function moveDocumentToGroup(
  workspace: EditorWorkspace,
  sourceGroupId: string,
  targetGroupId: string,
  documentId: string,
): EditorWorkspace {
  if (sourceGroupId === targetGroupId) {
    return activateDocumentInGroup(workspace, targetGroupId, documentId);
  }

  const withoutSource = removeDocumentFromGroup(workspace, sourceGroupId, documentId);
  return activateDocumentInGroup(withoutSource, targetGroupId, documentId);
}

export function documentViewCount(workspace: EditorWorkspace, documentId: string): number {
  return workspace.groups.reduce(
    (count, group) => count + (group.documentIds.includes(documentId) ? 1 : 0),
    0,
  );
}
