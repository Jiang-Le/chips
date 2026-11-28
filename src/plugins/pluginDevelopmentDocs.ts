export const pluginDevelopmentDocs = `# Chips 插件开发

Chips 支持在运行时加载 TypeScript、JavaScript 和 ES Module 插件。修改插件入口文件后，应用会自动重新加载插件。也可以在“扩展命令”面板中手动选择“重新加载”。

## 插件目录

点击“扩展命令”面板底部的“打开目录”可进入插件目录。每个插件使用独立文件夹，入口文件支持以下任一种名称。

- \`index.ts\`
- \`index.js\`
- \`index.mjs\`

文件夹名称以 \`.disabled\` 结尾时，插件不会加载。

\`chips-plugin.d.ts\` 是 TypeScript 类型声明文件。它用于编辑器类型提示，不会作为插件加载。

## 最小插件

\`\`\`ts
import { definePlugin } from "@chips/plugin";

export default definePlugin({
  id: "example.hello",
  name: "Hello 插件",
  commands: [
    {
      id: "hello",
      label: "显示问候",
      run(context) {
        context.notify("Hello from Chips");
      },
    },
  ],
});
\`\`\`

保存为 \`hello/index.ts\` 后，命令会出现在“扩展命令”面板中。

## 插件结构

\`definePlugin\` 接收一个插件对象。

\`\`\`ts
interface ChipsPlugin {
  id: string;
  name: string;
  commands?: EditorCommand[];
  editorExtensions?: (document: EditorDocument) => Extension[];
  activate?: (context: PluginContext) => void | (() => void);
}
\`\`\`

- \`id\` 是插件的全局唯一标识。
- \`name\` 会显示在扩展命令面板的命令来源中。
- \`commands\` 注册可执行命令。
- \`editorExtensions\` 为匹配的文档返回 CodeMirror 6 扩展。
- \`activate\` 在插件启用时执行。返回的函数会在插件卸载或重新加载时执行。

## 命令

\`\`\`ts
{
  id: "uppercase",
  label: "选中内容转为大写",
  shortcut: "Mod+Shift+U",
  isEnabled(context) {
    return Boolean(context.getEditorView()?.state.selection.main.empty === false);
  },
  run(context) {
    const view = context.getEditorView();
    if (!view) return;
    const selection = view.state.selection.main;
    view.dispatch({
      changes: {
        from: selection.from,
        to: selection.to,
        insert: view.state.sliceDoc(selection.from, selection.to).toUpperCase(),
      },
    });
    view.focus();
  },
}
\`\`\`

\`isEnabled\` 可以根据当前编辑器状态控制命令是否可用。\`run\` 可以同步执行或返回 Promise。

## PluginContext

- \`getActiveDocument()\` 获取当前文档。
- \`getDocuments()\` 获取全部已打开文档。
- \`getEditorView(documentId?)\` 获取当前或指定文档的 CodeMirror EditorView。
- \`getDocumentExtensions(documentId, options?)\` 获取匹配文档语言和 Chips 主题的 CodeMirror 扩展。
- \`updateDocument(documentId, updater)\` 更新文档内容或元数据。
- \`openDocument({ key, name, content, language? })\` 在编辑器中打开虚拟文档。相同 key 会复用已有标签。
- \`onDocumentsChanged(listener)\` 监听打开文档及内容变化，并返回取消监听函数。
- \`openView({ key, title, subtitle?, mount })\` 打开由插件完全挂载内容的自定义视图。
- \`closeView(key?)\` 关闭当前自定义视图。
- \`notify(message)\` 显示应用内通知。

## 打开虚拟文档

\`\`\`ts
run(context) {
  context.openDocument({
    key: "example.help",
    name: "插件帮助.md",
    content: "# 插件帮助\\n\\n这里是帮助内容。",
    language: "markdown",
  });
}
\`\`\`

## 自定义视图

\`openView\` 只提供视图容器和生命周期。插件可以挂载原生 DOM、Canvas、CodeMirror 或其他前端组件，自行决定数据处理和视觉呈现。\`mount\` 返回的函数会在视图关闭时执行。

\`\`\`ts
run(context) {
  context.openView({
    key: "example.custom-view",
    title: "自定义视图",
    subtitle: "由插件渲染",
    mount(container) {
      const message = document.createElement("div");
      message.textContent = "这个区域完全由插件控制";
      message.style.padding = "24px";
      container.append(message);
      return () => message.remove();
    },
  });
}
\`\`\`

## 自定义标签页比较插件

以下插件自行选择比较对象，使用公开的 CodeMirror MergeView 创建比较界面，并监听文档变化。Chips 宿主不包含专用的比较接口。

\`\`\`ts
import { codemirror, definePlugin } from "@chips/plugin";

export default definePlugin({
  id: "example.compare-tabs",
  name: "自定义文档比较",
  commands: [{
    id: "compare-next",
    label: "比较下一个标签页",
    isEnabled(context) {
      return context.getDocuments().length > 1;
    },
    run(context) {
      const documents = context.getDocuments();
      const left = context.getActiveDocument();
      const index = documents.findIndex((document) => document.id === left.id);
      const right = documents[(index + 1) % documents.length];
      const key = \`example.compare:\${left.id}:\${right.id}\`;

      context.openView({
        key,
        title: "自定义比较",
        subtitle: \`\${left.name} ↔ \${right.name}\`,
        mount(container, viewContext) {
          const merge = new codemirror.MergeView({
            a: {
              doc: left.content,
              extensions: viewContext.getDocumentExtensions(left.id, { readOnly: true }),
            },
            b: {
              doc: right.content,
              extensions: viewContext.getDocumentExtensions(right.id, { readOnly: true }),
            },
            parent: container,
            highlightChanges: true,
            gutter: true,
          });

          const replaceContent = (editor, content) => {
            const current = editor.state.doc.toString();
            if (current !== content) {
              editor.dispatch({ changes: { from: 0, to: current.length, insert: content } });
            }
          };
          const unsubscribe = viewContext.onDocumentsChanged((currentDocuments) => {
            const currentLeft = currentDocuments.find((item) => item.id === left.id);
            const currentRight = currentDocuments.find((item) => item.id === right.id);
            if (!currentLeft || !currentRight) {
              viewContext.closeView(key);
              return;
            }
            replaceContent(merge.a, currentLeft.content);
            replaceContent(merge.b, currentRight.content);
          });

          return () => {
            unsubscribe();
            merge.destroy();
          };
        },
      });
    },
  }],
});
\`\`\`

## CodeMirror 扩展

插件可以从 \`codemirror\` 获取 Chips 暴露的 CodeMirror 6 API。

\`\`\`ts
import { codemirror, definePlugin } from "@chips/plugin";

export default definePlugin({
  id: "example.line-decoration",
  name: "行装饰示例",
  editorExtensions(document) {
    if (document.language !== "markdown") return [];
    return [
      codemirror.EditorView.theme({
        ".cm-content": { fontSize: "15px" },
      }),
    ];
  },
});
\`\`\`

当前暴露的 API 列表以插件目录中的 \`chips-plugin.d.ts\` 为准。

## 重新加载和错误

Chips 会监听插件目录变化。新增、修改或删除入口文件后会自动重新加载。加载失败时，“扩展命令”面板会显示具体插件和错误信息。插件 ID 重复、缺少默认导出、缺少入口文件或 TypeScript 编译失败都会阻止对应插件加载。
`;
