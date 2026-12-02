import { codemirror, definePlugin, type EditorView } from "@chips/plugin";

interface ComparisonChange {
  fromA: number;
  toA: number;
  fromB: number;
  toB: number;
}

const setDiffDecorations = codemirror.StateEffect.define();

const diffDecorationField = codemirror.StateField.define({
  create: () => codemirror.Decoration.none,
  update(decorations: any, transaction: any) {
    for (const effect of transaction.effects) {
      if (effect.is(setDiffDecorations)) return effect.value;
    }
    return decorations.map(transaction.changes);
  },
  provide: (field: any) => codemirror.EditorView.decorations.from(field),
});

const comparisonTheme = codemirror.EditorView.theme({
  "&": { height: "100%" },
  ".cm-scroller": { overflow: "auto" },
  ".cm-line.chips-compare-line-removed": { backgroundColor: "#5a252870" },
  ".cm-line.chips-compare-line-added": { backgroundColor: "#304d2d70" },
  ".chips-compare-text-removed": {
    backgroundColor: "#a33d4670",
    color: "#ffd5d8",
  },
  ".chips-compare-text-added": {
    backgroundColor: "#517f4270",
    color: "#dfffd5",
  },
});

function calculateChanges(left: string, right: string): ComparisonChange[] {
  return codemirror.diff(left, right, { scanLimit: 500, timeout: 750 });
}

function addChangedLines(
  ranges: any[],
  linePositions: Set<number>,
  document: any,
  from: number,
  to: number,
  className: string,
): void {
  if (to <= from) return;
  const firstLine = document.lineAt(from).number;
  const lastLine = document.lineAt(to - 1).number;
  for (let lineNumber = firstLine; lineNumber <= lastLine; lineNumber += 1) {
    const position = document.line(lineNumber).from;
    if (linePositions.has(position)) continue;
    linePositions.add(position);
    ranges.push(codemirror.Decoration.line({ class: className }).range(position));
  }
}

function buildDecorations(
  editor: EditorView,
  changes: readonly ComparisonChange[],
  side: "left" | "right",
): any {
  const ranges: any[] = [];
  const linePositions = new Set<number>();
  const lineClass = side === "left" ? "chips-compare-line-removed" : "chips-compare-line-added";
  const textClass = side === "left" ? "chips-compare-text-removed" : "chips-compare-text-added";

  for (const change of changes) {
    const from = side === "left" ? change.fromA : change.fromB;
    const to = side === "left" ? change.toA : change.toB;
    addChangedLines(ranges, linePositions, editor.state.doc, from, to, lineClass);
    if (to > from) {
      ranges.push(codemirror.Decoration.mark({ class: textClass }).range(from, to));
    }
  }

  return codemirror.Decoration.set(ranges, true);
}

function updateComparison(leftEditor: EditorView, rightEditor: EditorView): void {
  const leftContent = leftEditor.state.doc.toString();
  const rightContent = rightEditor.state.doc.toString();
  const changes = calculateChanges(leftContent, rightContent);
  leftEditor.dispatch({ effects: setDiffDecorations.of(buildDecorations(leftEditor, changes, "left")) });
  rightEditor.dispatch({ effects: setDiffDecorations.of(buildDecorations(rightEditor, changes, "right")) });
}

function replaceContent(editor: EditorView, content: string): void {
  const current = editor.state.doc.toString();
  if (current === content) return;
  editor.dispatch({ changes: { from: 0, to: current.length, insert: content } });
}

function createEditorContainer(parent: HTMLElement, borderRight = false): HTMLDivElement {
  const container = document.createElement("div");
  container.style.minWidth = "0";
  container.style.minHeight = "0";
  container.style.overflow = "hidden";
  if (borderRight) container.style.borderRight = "1px solid #2b3442";
  parent.append(container);
  return container;
}

export default definePlugin({
  id: "chips.compare",
  name: "文档比较",
  commands: [{
    id: "compare-with-next-tab",
    label: "与下一个标签页比较",
    contextMenu: true,
    isEnabled(context) {
      const editableDocuments = context.getDocuments().filter((document) => !document.readOnly);
      return !context.getActiveDocument().readOnly && editableDocuments.length > 1;
    },
    run(context) {
      const documents = context.getDocuments().filter((document) => !document.readOnly);
      const left = context.getActiveDocument();
      const leftIndex = documents.findIndex((document) => document.id === left.id);
      const right = documents[(leftIndex + 1) % documents.length];
      if (!right || right.id === left.id) return;

      const viewKey = `chips.compare:${left.id}:${right.id}`;
      context.openView({
        key: viewKey,
        title: `${left.name} ↔ ${right.name}`,
        mount(container, viewContext) {
          container.style.height = "100%";
          container.style.overflow = "hidden";

          const comparison = document.createElement("div");
          comparison.style.display = "grid";
          comparison.style.gridTemplateColumns = "minmax(0, 1fr) minmax(0, 1fr)";
          comparison.style.width = "100%";
          comparison.style.height = "100%";
          container.append(comparison);

          const leftContainer = createEditorContainer(comparison, true);
          const rightContainer = createEditorContainer(comparison);
          const leftEditor = new codemirror.EditorView({
            doc: left.content,
            extensions: [
              ...viewContext.getDocumentExtensions(left.id, { readOnly: true }),
              diffDecorationField,
              comparisonTheme,
            ],
            parent: leftContainer,
          });
          const rightEditor = new codemirror.EditorView({
            doc: right.content,
            extensions: [
              ...viewContext.getDocumentExtensions(right.id, { readOnly: true }),
              diffDecorationField,
              comparisonTheme,
            ],
            parent: rightContainer,
          });

          let synchronizingScroll = false;
          const synchronizeScroll = (source: EditorView, target: EditorView) => {
            if (synchronizingScroll) return;
            synchronizingScroll = true;
            target.scrollDOM.scrollTop = source.scrollDOM.scrollTop;
            target.scrollDOM.scrollLeft = source.scrollDOM.scrollLeft;
            requestAnimationFrame(() => { synchronizingScroll = false; });
          };
          const syncLeftToRight = () => synchronizeScroll(leftEditor, rightEditor);
          const syncRightToLeft = () => synchronizeScroll(rightEditor, leftEditor);
          leftEditor.scrollDOM.addEventListener("scroll", syncLeftToRight);
          rightEditor.scrollDOM.addEventListener("scroll", syncRightToLeft);

          updateComparison(leftEditor, rightEditor);
          const unsubscribe = viewContext.onDocumentsChanged((currentDocuments) => {
            const currentLeft = currentDocuments.find((document) => document.id === left.id);
            const currentRight = currentDocuments.find((document) => document.id === right.id);
            if (!currentLeft || !currentRight) {
              viewContext.closeView(viewKey);
              return;
            }
            replaceContent(leftEditor, currentLeft.content);
            replaceContent(rightEditor, currentRight.content);
            updateComparison(leftEditor, rightEditor);
          });

          return () => {
            unsubscribe();
            leftEditor.scrollDOM.removeEventListener("scroll", syncLeftToRight);
            rightEditor.scrollDOM.removeEventListener("scroll", syncRightToLeft);
            leftEditor.destroy();
            rightEditor.destroy();
            comparison.remove();
          };
        },
      });
    },
  }],
});
