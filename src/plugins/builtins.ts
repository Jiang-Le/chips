import { codemirror, definePlugin, type ChipsPlugin } from "./sdk";
import { pluginDevelopmentDocs } from "./pluginDevelopmentDocs";

const formattingPlugin = definePlugin({
  id: "chips.formatting",
  name: "内置格式化",
  commands: [
    {
      id: "format-document",
      label: "格式化文档",
      shortcut: "⇧⌥F",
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

const comparePlugin = definePlugin({
  id: "chips.compare",
  name: "文档比较",
  commands: [
    {
      id: "compare-with-next-tab",
      label: "与下一个标签页比较",
      isEnabled(context) {
        return context.getDocuments().length > 1;
      },
      run(context) {
        const documents = context.getDocuments();
        const active = context.getActiveDocument();
        const index = documents.findIndex((document) => document.id === active.id);
        const other = documents[(index + 1) % documents.length];
        const viewKey = `chips.compare:${active.id}:${other.id}`;

        context.openView({
          key: viewKey,
          title: "文本比较",
          subtitle: `${active.name} ↔ ${other.name}`,
          mount(container, viewContext) {
            container.classList.add("compare-view");
            const comparison = new codemirror.MergeView({
              a: {
                doc: active.content,
                extensions: viewContext.getDocumentExtensions(active.id, { readOnly: true }),
              },
              b: {
                doc: other.content,
                extensions: viewContext.getDocumentExtensions(other.id, { readOnly: true }),
              },
              parent: container,
              highlightChanges: true,
              gutter: true,
              collapseUnchanged: { margin: 3, minSize: 4 },
            });

            const updateEditor = (editor: typeof comparison.a, content: string) => {
              const current = editor.state.doc.toString();
              if (current === content) return;
              editor.dispatch({ changes: { from: 0, to: current.length, insert: content } });
            };
            const unsubscribe = viewContext.onDocumentsChanged((currentDocuments) => {
              const currentActive = currentDocuments.find((document) => document.id === active.id);
              const currentOther = currentDocuments.find((document) => document.id === other.id);
              if (!currentActive || !currentOther) {
                viewContext.closeView(viewKey);
                return;
              }
              updateEditor(comparison.a, currentActive.content);
              updateEditor(comparison.b, currentOther.content);
            });

            return () => {
              unsubscribe();
              comparison.destroy();
              container.classList.remove("compare-view");
            };
          },
        });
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

export const builtinPlugins: ChipsPlugin[] = [formattingPlugin, comparePlugin, pluginDocumentationPlugin];
