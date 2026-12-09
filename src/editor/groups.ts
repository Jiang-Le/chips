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

export function insertDocumentInGroup(
  workspace: EditorWorkspace,
  groupId: string,
  documentId: string,
  index: number,
): EditorWorkspace {
  if (!workspace.groups.some((group) => group.id === groupId)) return workspace;
  return {
    ...workspace,
    activeGroupId: groupId,
    groups: workspace.groups.map((group) => {
      if (group.id !== groupId) return group;
      const documentIds = group.documentIds.filter((id) => id !== documentId);
      documentIds.splice(Math.max(0, Math.min(index, documentIds.length)), 0, documentId);
      return { ...group, documentIds, activeDocumentId: documentId };
    }),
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
  newGroupId = createId(),
): EditorWorkspace {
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
      ? documentIds[Math.max(0, closedIndex - 1)]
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

export function removeDocumentFromAllGroups(workspace: EditorWorkspace, documentId: string): EditorWorkspace {
  return workspace.groups.reduce((current, group) => {
    const currentGroup = current.groups.find((candidate) => candidate.id === group.id);
    return currentGroup?.documentIds.includes(documentId)
      ? removeDocumentFromGroup(current, group.id, documentId)
      : current;
  }, workspace);
}

export function moveDocumentToGroup(
  workspace: EditorWorkspace,
  sourceGroupId: string,
  targetGroupId: string,
  documentId: string,
  targetIndex?: number,
): EditorWorkspace {
  const targetBeforeMove = getEditorGroup(workspace, targetGroupId);
  const requestedIndex = Math.max(0, Math.min(
    targetIndex ?? targetBeforeMove.documentIds.length,
    targetBeforeMove.documentIds.length,
  ));
  const removedBeforeTarget = targetBeforeMove.documentIds
    .slice(0, requestedIndex)
    .filter((id) => id === documentId)
    .length;
  const insertionIndex = requestedIndex - removedBeforeTarget;
  const withoutSource = sourceGroupId === targetGroupId
    ? workspace
    : removeDocumentFromGroup(workspace, sourceGroupId, documentId);
  const target = getEditorGroup(withoutSource, targetGroupId);
  const documentIds = target.documentIds.filter((id) => id !== documentId);
  documentIds.splice(Math.min(insertionIndex, documentIds.length), 0, documentId);

  return {
    ...withoutSource,
    activeGroupId: targetGroupId,
    groups: withoutSource.groups.map((group) => group.id === targetGroupId ? {
      ...group,
      documentIds,
      activeDocumentId: documentId,
    } : group),
  };
}

export function documentViewCount(workspace: EditorWorkspace, documentId: string): number {
  return workspace.groups.reduce(
    (count, group) => count + (group.documentIds.includes(documentId) ? 1 : 0),
    0,
  );
}
