import { definePlugin } from "@chips/plugin";

export default definePlugin({
  id: "chips.formatting",
  name: "文档格式化",
  commands: [{
    id: "format-document",
    label: "格式化文档",
    contextMenu: true,
    isEnabled(context) {
      return !context.getActiveDocument().readOnly;
    },
    run(context) {
      const document = context.getActiveDocument();
      let content = document.content;
      if (document.language === "json") {
        try {
          content = `${JSON.stringify(JSON.parse(content), null, 2)}\n`;
        } catch {
          context.notify("JSON 无法解析，未执行格式化");
          return;
        }
      } else {
        content = content.split("\n").map((line) => line.replace(/[\t ]+$/g, "")).join("\n");
      }
      context.updateDocument(document.id, (current) => ({ ...current, content, dirty: true }));
      context.notify("文档已格式化");
    },
  }],
});
