import {
  createEditorWorkspace,
  type EditorGroupState,
  type EditorWorkspace,
  type GroupLayout,
} from "./editor/groups";
import type { EditorDocument, LanguageId, LanguageSource, LineEnding, TextEncoding } from "./types";

export interface WorkspaceSession {
  version: 1;
  documents: EditorDocument[];
  workspace: EditorWorkspace;
}

const encodings = new Set<TextEncoding>(["utf-8", "gb2312", "latin1"]);
const lineEndings = new Set<LineEnding>(["LF", "CRLF"]);
const languages = new Set<LanguageId>(["text", "markdown", "json", "javascript", "python", "go", "shell"]);
const languageSources = new Set<LanguageSource>(["auto", "filename", "manual"]);

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null ? value as Record<string, unknown> : undefined;
}

function parseDocument(value: unknown): EditorDocument | undefined {
  const item = record(value);
  if (!item
    || typeof item.id !== "string"
    || typeof item.name !== "string"
    || typeof item.content !== "string"
    || !encodings.has(item.encoding as TextEncoding)
    || !lineEndings.has(item.lineEnding as LineEnding)
    || !languages.has(item.language as LanguageId)
    || typeof item.dirty !== "boolean"
    || item.pluginViewKey !== undefined) return undefined;

  return {
    id: item.id,
    name: item.name,
    content: item.content,
    encoding: item.encoding as TextEncoding,
    lineEnding: item.lineEnding as LineEnding,
    language: item.language as LanguageId,
    ...(languageSources.has(item.languageSource as LanguageSource)
      ? { languageSource: item.languageSource as LanguageSource }
      : {}),
    dirty: item.dirty,
    ...(typeof item.path === "string" ? { path: item.path } : {}),
    ...(typeof item.readOnly === "boolean" ? { readOnly: item.readOnly } : {}),
    ...(typeof item.lastModified === "number" ? { lastModified: item.lastModified } : {}),
    ...(typeof item.diskRevision === "string" ? { diskRevision: item.diskRevision } : {}),
  };
}

function parseGroup(value: unknown, documentIds: Set<string>): EditorGroupState | undefined {
  const item = record(value);
  if (!item || typeof item.id !== "string" || !Array.isArray(item.documentIds)) return undefined;
  const ids = [...new Set(item.documentIds.filter((id): id is string => (
    typeof id === "string" && documentIds.has(id)
  )))];
  if (ids.length === 0) return undefined;
  return {
    id: item.id,
    documentIds: ids,
    activeDocumentId: typeof item.activeDocumentId === "string" && ids.includes(item.activeDocumentId)
      ? item.activeDocumentId
      : ids[0],
  };
}

function parseLayout(value: unknown, groupIds: Set<string>): GroupLayout | undefined {
  const item = record(value);
  if (!item || typeof item.kind !== "string") return undefined;
  if (item.kind === "group") {
    return typeof item.groupId === "string" && groupIds.has(item.groupId)
      ? { kind: "group", groupId: item.groupId }
      : undefined;
  }
  if (item.kind !== "split"
    || typeof item.id !== "string"
    || (item.orientation !== "horizontal" && item.orientation !== "vertical")
    || !Array.isArray(item.children)) return undefined;
  const children = item.children
    .map((child) => parseLayout(child, groupIds))
    .filter((child): child is GroupLayout => Boolean(child));
  if (children.length === 0) return undefined;
  if (children.length === 1) return children[0];
  return { kind: "split", id: item.id, orientation: item.orientation, children };
}

export function restoreWorkspaceSession(value: unknown): WorkspaceSession | undefined {
  const session = record(value);
  if (!session || session.version !== 1 || !Array.isArray(session.documents)) return undefined;

  const documents = session.documents
    .map(parseDocument)
    .filter((document): document is EditorDocument => Boolean(document));
  const uniqueDocuments = [...new Map(documents.map((document) => [document.id, document])).values()];
  if (uniqueDocuments.length === 0) return undefined;

  const workspaceValue = record(session.workspace);
  const validDocumentIds = new Set(uniqueDocuments.map((document) => document.id));
  const groups = Array.isArray(workspaceValue?.groups)
    ? workspaceValue.groups
      .map((group) => parseGroup(group, validDocumentIds))
      .filter((group): group is EditorGroupState => Boolean(group))
    : [];
  const uniqueGroups = [...new Map(groups.map((group) => [group.id, group])).values()];
  if (uniqueGroups.length === 0) {
    const workspace = createEditorWorkspace(uniqueDocuments[0].id);
    workspace.groups[0].documentIds.push(...uniqueDocuments.slice(1).map((document) => document.id));
    return { version: 1, documents: uniqueDocuments, workspace };
  }

  const validGroupIds = new Set(uniqueGroups.map((group) => group.id));
  const layout = parseLayout(workspaceValue?.layout, validGroupIds);
  const visibleGroupIds = new Set<string>();
  const collectGroups = (node: GroupLayout) => {
    if (node.kind === "group") visibleGroupIds.add(node.groupId);
    else node.children.forEach(collectGroups);
  };
  if (layout) collectGroups(layout);
  const visibleGroups = layout
    ? uniqueGroups.filter((group) => visibleGroupIds.has(group.id))
    : [uniqueGroups[0]];
  const activeGroupId = typeof workspaceValue?.activeGroupId === "string"
    && visibleGroups.some((group) => group.id === workspaceValue.activeGroupId)
    ? workspaceValue.activeGroupId
    : visibleGroups[0].id;
  const groupedDocumentIds = new Set(visibleGroups.flatMap((group) => group.documentIds));
  const missingDocumentIds = uniqueDocuments
    .map((document) => document.id)
    .filter((id) => !groupedDocumentIds.has(id));
  const normalizedGroups = visibleGroups.map((group) => group.id === activeGroupId && missingDocumentIds.length > 0
    ? { ...group, documentIds: [...group.documentIds, ...missingDocumentIds] }
    : group);

  return {
    version: 1,
    documents: uniqueDocuments,
    workspace: {
      groups: normalizedGroups,
      layout: layout ?? { kind: "group", groupId: visibleGroups[0].id },
      activeGroupId,
    },
  };
}

export function createWorkspaceSession(
  documents: readonly EditorDocument[],
  workspace: EditorWorkspace,
): WorkspaceSession {
  const restored = restoreWorkspaceSession({
    version: 1,
    documents: documents.filter((document) => !document.pluginViewKey),
    workspace,
  });
  return restored ?? { version: 1, documents: [], workspace };
}
