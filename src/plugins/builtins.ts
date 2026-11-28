import { definePlugin, type ChipsPlugin } from "./sdk";
import { pluginDevelopmentDocs } from "./pluginDevelopmentDocs";

const formattingPlugin = definePlugin({
  id: "chips.formatting",
  name: "内置格式化",
  commands: [
    {
      id: "format-document",
      label: "格式化文档",
      shortcut: "⇧⌥F",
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
    },
    {
      id: "convert-tabs-to-spaces",
      label: "制表符转为空格",
      isEnabled(context) {
        return !context.getActiveDocument().readOnly;
      },
      run(context) {
        const document = context.getActiveDocument();
        context.updateDocument(document.id, (current) => ({
          ...current,
          content: current.content.replace(/\t/g, "  "),
          dirty: true,
        }));
      },
    },
    {
      id: "convert-spaces-to-tabs",
      label: "行首空格转为制表符",
      isEnabled(context) {
        return !context.getActiveDocument().readOnly;
      },
      run(context) {
        const document = context.getActiveDocument();
        context.updateDocument(document.id, (current) => ({
          ...current,
          content: current.content.replace(/^(?: {2})+/gm, (spaces) => "\t".repeat(spaces.length / 2)),
          dirty: true,
        }));
      },
    },
  ],
});

const pluginDocumentationPlugin = definePlugin({
  id: "chips.plugin-documentation",
  name: "插件开发",
  commands: [
    {
      id: "open-plugin-development-docs",
      label: "打开插件开发文档",
      run(context) {
        context.openDocument({
          key: "chips.plugin-development-docs",
          name: "Chips 插件开发.md",
          content: pluginDevelopmentDocs,
          language: "markdown",
        });
      },
    },
  ],
});

export const builtinPlugins: ChipsPlugin[] = [formattingPlugin, pluginDocumentationPlugin];
