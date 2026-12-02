import { definePlugin } from "@chips/plugin";

export default definePlugin({
  id: "example.selection-tools",
  name: "选择内容工具",
  commands: [{
    id: "uppercase-selections",
    label: "选中内容转为大写",
    contextMenu: true,
    isEnabled(context) {
      return Boolean(context.getEditorView()?.state.selection.ranges.some((range) => !range.empty));
    },
    run(context) {
      const view = context.getEditorView();
      if (!view) return;
      const changes = view.state.selection.ranges
        .filter((range) => !range.empty)
        .map((range) => ({
          from: range.from,
          to: range.to,
          insert: view.state.sliceDoc(range.from, range.to).toUpperCase(),
        }));
      view.dispatch({ changes });
      view.focus();
    },
  }],
});
