import { codemirror, definePlugin, type PluginContext } from "@chips/plugin";

type DiffLineKind = "removed" | "added";

interface ComparisonSession {
  key: string;
  sourceLeftId: string;
  sourceRightId: string;
  resultLeftId: string;
  resultRightId: string;
  leftGroupId: string;
  rightGroupId: string;
}

const comparisonLines = new Map<string, Map<number, DiffLineKind>>();
const comparisonSessions = new Map<string, ComparisonSession>();

function lineNumberAt(text: string, position: number): number {
  let line = 1;
  const limit = Math.min(Math.max(position, 0), text.length);
  for (let index = 0; index < limit; index += 1) {
    if (text.charCodeAt(index) === 10) line += 1;
  }
  return line;
}

function markChangedLines(
  target: Map<number, DiffLineKind>,
  content: string,
  from: number,
  to: number,
  kind: DiffLineKind,
): void {
  if (to <= from) return;
  const first = lineNumberAt(content, from);
  const last = lineNumberAt(content, to - 1);
  for (let line = first; line <= last; line += 1) target.set(line, kind);
}

function lineMapsEqual(
  left: Map<number, DiffLineKind> | undefined,
  right: Map<number, DiffLineKind>,
): boolean {
  if (!left || left.size !== right.size) return false;
  return [...right].every(([line, kind]) => left.get(line) === kind);
}

function clearComparison(context: PluginContext, session: ComparisonSession): void {
  comparisonSessions.delete(session.key);
  const removedLeft = comparisonLines.delete(session.resultLeftId);
  const removedRight = comparisonLines.delete(session.resultRightId);
  if (removedLeft || removedRight) context.refreshEditorExtensions();
}

function updateComparisonResults(context: PluginContext, session: ComparisonSession): boolean {
  const documents = context.getDocuments();
  const left = documents.find((document) => document.id === session.sourceLeftId);
  const right = documents.find((document) => document.id === session.sourceRightId);
  const resultLeft = documents.find((document) => document.id === session.resultLeftId);
  const resultRight = documents.find((document) => document.id === session.resultRightId);
  if (!left || !right || !resultLeft || !resultRight) {
    clearComparison(context, session);
    return false;
  }

  const leftLines = new Map<number, DiffLineKind>();
  const rightLines = new Map<number, DiffLineKind>();
  codemirror.diff(left.content, right.content, { scanLimit: 500, timeout: 750 }).forEach((change) => {
    markChangedLines(leftLines, left.content, change.fromA, change.toA, "removed");
    markChangedLines(rightLines, right.content, change.fromB, change.toB, "added");
  });

  const decorationsChanged = !lineMapsEqual(comparisonLines.get(resultLeft.id), leftLines)
    || !lineMapsEqual(comparisonLines.get(resultRight.id), rightLines);
  comparisonLines.set(resultLeft.id, leftLines);
  comparisonLines.set(resultRight.id, rightLines);

  const leftName = `${left.name} · 对比左侧`;
  if (resultLeft.name !== leftName || resultLeft.content !== left.content || resultLeft.language !== left.language || !resultLeft.readOnly) {
    context.updateDocument(resultLeft.id, (current) => ({
      ...current,
      name: leftName,
      content: left.content,
      language: left.language,
      dirty: false,
      readOnly: true,
    }));
  }

  const rightName = `${right.name} · 对比右侧`;
  if (resultRight.name !== rightName || resultRight.content !== right.content || resultRight.language !== right.language || !resultRight.readOnly) {
    context.updateDocument(resultRight.id, (current) => ({
      ...current,
      name: rightName,
      content: right.content,
      language: right.language,
      dirty: false,
      readOnly: true,
    }));
  }

  if (decorationsChanged) context.refreshEditorExtensions();
  return true;
}

function groupContaining(context: PluginContext, documentId: string, preferredGroupId?: string): string | undefined {
  const groups = context.getEditorGroups();
  const preferred = groups.find((group) => group.id === preferredGroupId && group.documentIds.includes(documentId));
  return preferred?.id ?? groups.find((group) => group.documentIds.includes(documentId))?.id;
}

function showComparison(context: PluginContext, session: ComparisonSession): void {
  const leftGroupId = groupContaining(context, session.resultLeftId, session.leftGroupId);
  const rightGroupId = groupContaining(context, session.resultRightId, session.rightGroupId);
  if (!leftGroupId || !rightGroupId) return;

  if (leftGroupId === rightGroupId) {
    const newRightGroupId = context.splitEditor(session.resultRightId, "right", leftGroupId);
    context.moveDocument(session.resultRightId, rightGroupId, newRightGroupId);
    session.leftGroupId = leftGroupId;
    session.rightGroupId = newRightGroupId;
  } else {
    session.leftGroupId = leftGroupId;
    session.rightGroupId = rightGroupId;
  }
  context.showDocument(session.resultLeftId, session.leftGroupId);
  context.showDocument(session.resultRightId, session.rightGroupId);
}

const comparisonTheme = codemirror.EditorView.baseTheme({
  ".cm-line.chips-diff-line-removed": { backgroundColor: "#6b2f3a80" },
  ".cm-line.chips-diff-line-added": { backgroundColor: "#28563b80" },
});

export default definePlugin({
  id: "chips.compare",
  name: "文档比较",
  editorExtensions(document) {
    if (!comparisonLines.has(document.id)) return [];
    return [
      codemirror.EditorView.decorations.of((view) => {
        const lines = comparisonLines.get(document.id);
        if (!lines) return codemirror.Decoration.none;
        const ranges = [...lines.entries()]
          .filter(([line]) => line <= view.state.doc.lines)
          .sort(([left], [right]) => left - right)
          .map(([line, kind]) => codemirror.Decoration.line({
            class: kind === "removed" ? "chips-diff-line-removed" : "chips-diff-line-added",
          }).range(view.state.doc.line(line).from));
        return codemirror.Decoration.set(ranges, true);
      }),
      comparisonTheme,
    ];
  },
  activate(context) {
    return context.onDocumentsChanged(() => {
      [...comparisonSessions.values()].forEach((session) => updateComparisonResults(context, session));
    });
  },
  commands: [{
    id: "compare-with-next-tab",
    label: "与下一个标签页比较",
    isEnabled(context) {
      return !context.getActiveDocument().readOnly
        && context.getDocuments().filter((document) => !document.readOnly).length > 1;
    },
    run(context) {
      const documents = context.getDocuments().filter((document) => !document.readOnly);
      const active = context.getActiveDocument();
      const index = documents.findIndex((document) => document.id === active.id);
      const other = documents[(index + 1) % documents.length];
      if (!other || other.id === active.id) return;

      const sessionKey = `${active.id}:${other.id}`;
      const existing = comparisonSessions.get(sessionKey);
      if (existing && updateComparisonResults(context, existing)) {
        showComparison(context, existing);
        return;
      }

      const sourceGroupId = context.getActiveEditorGroup().id;
      const resultLeftId = context.openDocument({
        key: `chips.compare:${sessionKey}:left`,
        name: `${active.name} · 对比左侧`,
        content: active.content,
        language: active.language,
        readOnly: true,
      });
      const resultRightId = context.openDocument({
        key: `chips.compare:${sessionKey}:right`,
        name: `${other.name} · 对比右侧`,
        content: other.content,
        language: other.language,
        readOnly: true,
      });
      const leftGroupId = groupContaining(context, resultLeftId) ?? sourceGroupId;
      const currentRightGroupId = groupContaining(context, resultRightId);
      const rightGroupId = currentRightGroupId && currentRightGroupId !== leftGroupId
        ? currentRightGroupId
        : context.splitEditor(resultRightId, "right", leftGroupId);
      if (!currentRightGroupId || currentRightGroupId === leftGroupId) {
        context.moveDocument(resultRightId, currentRightGroupId ?? sourceGroupId, rightGroupId);
      }
      context.showDocument(resultLeftId, leftGroupId);
      context.showDocument(resultRightId, rightGroupId);

      const session: ComparisonSession = {
        key: sessionKey,
        sourceLeftId: active.id,
        sourceRightId: other.id,
        resultLeftId,
        resultRightId,
        leftGroupId,
        rightGroupId,
      };
      comparisonSessions.set(sessionKey, session);
    },
  }],
});
