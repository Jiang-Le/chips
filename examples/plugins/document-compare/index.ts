import { codemirror, definePlugin, type EditorView } from "@chips/plugin";

const comparisonTheme = codemirror.EditorView.theme({
  "&.cm-merge-a .cm-changedLine": { backgroundColor: "#5a252870" },
  "&.cm-merge-b .cm-changedLine": { backgroundColor: "#304d2d70" },
  "&.cm-merge-a .cm-changedText": { backgroundColor: "#a33d4670" },
  "&.cm-merge-b .cm-changedText": { backgroundColor: "#517f4270" },
  ".cm-collapsedLines": { backgroundColor: "#1a2029", color: "#6f7b8e" },
});

function replaceContent(editor: EditorView, content: string): void {
  const current = editor.state.doc.toString();
  if (current === content) return;
  editor.dispatch({ changes: { from: 0, to: current.length, insert: content } });
}

export default definePlugin({
  id: "chips.compare",
  name: "文档比较",
  commands: [{
    id: "compare-with-next-tab",
    label: "与下一个标签页比较",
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

          const comparison = new codemirror.MergeView({
            a: {
              doc: left.content,
              extensions: [
                ...viewContext.getDocumentExtensions(left.id, { readOnly: true }),
                comparisonTheme,
              ],
            },
            b: {
              doc: right.content,
              extensions: [
                ...viewContext.getDocumentExtensions(right.id, { readOnly: true }),
                comparisonTheme,
              ],
            },
            parent: container,
            highlightChanges: true,
            gutter: true,
            collapseUnchanged: { margin: 3, minSize: 4 },
            diffConfig: { scanLimit: 500, timeout: 750 },
          });
          comparison.dom.style.height = "100%";
          comparison.dom.style.overflow = "auto";

          const unsubscribe = viewContext.onDocumentsChanged((currentDocuments) => {
            const currentLeft = currentDocuments.find((document) => document.id === left.id);
            const currentRight = currentDocuments.find((document) => document.id === right.id);
            if (!currentLeft || !currentRight) {
              viewContext.closeView(viewKey);
              return;
            }
            replaceContent(comparison.a, currentLeft.content);
            replaceContent(comparison.b, currentRight.content);
          });

          return () => {
            unsubscribe();
            comparison.destroy();
          };
        },
      });
    },
  }],
});
