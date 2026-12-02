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
- 命令的 \`contextMenu: true\` 会将它默认注册到编辑器右键菜单。
- \`editorExtensions\` 为匹配的文档返回 CodeMirror 6 扩展。
- \`activate\` 在插件启用时执行。返回的函数会在插件卸载或重新加载时执行。

## 命令

\`\`\`ts
{
  id: "uppercase",
  label: "选中内容转为大写",
  contextMenu: true,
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

\`isEnabled\` 可以根据当前编辑器状态控制命令是否可用。\`run\` 可以同步执行或返回 Promise。命令快捷键统一在 Chips 的“设置 → 快捷方式 → 快捷键”中绑定。设置 \`contextMenu: true\` 可让命令默认出现在“设置 → 快捷方式 → 右键菜单”中，用户仍可在设置里关闭或重新启用。

## PluginContext

- \`getActiveDocument()\` 获取当前文档。
- \`getDocuments()\` 获取全部已打开文档。
- \`getEditorView(documentId?)\` 获取当前或指定文档的 CodeMirror EditorView。
- \`getEditorGroups()\` 获取全部编辑器组及其标签页。
- \`getActiveEditorGroup()\` 获取当前编辑器组。
- \`getDocumentExtensions(documentId, options?)\` 获取匹配文档语言和 Chips 主题的 CodeMirror 扩展。
- \`updateDocument(documentId, updater)\` 更新文档内容或元数据。
- \`openDocument({ key, name, content, language?, readOnly? })\` 打开虚拟文档并返回文档 ID。相同 key 会复用已有标签。
- \`showDocument(documentId, groupId?)\` 在指定编辑器组显示文档。
- \`splitEditor(documentId, direction, groupId?)\` 向上下左右拆分编辑器，并返回新编辑器组 ID。
- \`moveDocument(documentId, sourceGroupId, targetGroupId)\` 在编辑器组之间移动标签页。
- \`refreshEditorExtensions()\` 在插件装饰状态改变后重新加载 CodeMirror 扩展。
- \`onDocumentsChanged(listener)\` 监听打开文档及内容变化，并返回取消监听函数。
- \`saveDocument(documentId?)\` 保存指定或当前文档。
- \`executeCommand(program, arguments?, workingDirectory?, temporaryFile?)\` 直接执行程序并返回标准输出、错误输出和退出码，不经过 Shell。temporaryFile 会创建临时源码并替换参数中的 \`{tempFile}\` 占位符。
- \`openView(view, options?)\` 打开插件视图。省略 options 时创建独立标签页；传入 documentId 后嵌入源文档标签页，可通过 placement、size 和 style 控制位置与样式。
- \`closeView(key?)\` 关闭指定或当前插件视图，包括独立标签页和文档内嵌视图。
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

## 自定义标签页

\`openView\` 默认创建一个普通编辑器标签，标签可以关闭、拖拽或拆分到其他编辑器组。传入 \`{ documentId, placement: "right" | "bottom", size?, style? }\` 时，视图会嵌入对应文档标签页。插件可以在视图中挂载原生 DOM、Canvas、CodeMirror 或其他前端组件。\`mount\` 返回的函数会在对应视图卸载时执行。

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

## 单标签双视图比较插件

CodeMirror 的 \`MergeView\` 会自行计算差异并注入行装饰。需要完全控制算法和颜色时，可以在 \`openView\` 容器中创建两个 \`EditorView\`，由插件计算范围并通过 \`Decoration\` 展示结果。应用中的“与下一个标签页比较”采用这种实现。

\`\`\`ts
import { codemirror, definePlugin } from "@chips/plugin";

const setDecorations = codemirror.StateEffect.define();
const decorationField = codemirror.StateField.define({
  create: () => codemirror.Decoration.none,
  update(value, transaction) {
    const effect = transaction.effects.find((item) => item.is(setDecorations));
    return effect ? effect.value : value.map(transaction.changes);
  },
  provide: (field) => codemirror.EditorView.decorations.from(field),
});

const diffTheme = codemirror.EditorView.theme({
  ".example-removed-text": { backgroundColor: "#a33d4670" },
  ".example-added-text": { backgroundColor: "#517f4270" },
});

export default definePlugin({
  id: "example.compare-tabs",
  name: "自定义文档比较",
  commands: [{
    id: "compare-next",
    label: "比较下一个标签页",
    run(context) {
      const documents = context.getDocuments().filter((document) => !document.readOnly);
      const left = context.getActiveDocument();
      const index = documents.findIndex((document) => document.id === left.id);
      const right = documents[(index + 1) % documents.length];
      const key = "example.compare." + left.id + "." + right.id;

      context.openView({
        key,
        title: left.name + " ↔ " + right.name,
        mount(container, viewContext) {
          const leftHost = container.appendChild(document.createElement("div"));
          const rightHost = container.appendChild(document.createElement("div"));
          container.style.display = "grid";
          container.style.gridTemplateColumns = "1fr 1fr";

          const leftEditor = new codemirror.EditorView({
            doc: left.content,
            parent: leftHost,
            extensions: [
              ...viewContext.getDocumentExtensions(left.id, { readOnly: true }),
              decorationField,
              diffTheme,
            ],
          });
          const rightEditor = new codemirror.EditorView({
            doc: right.content,
            parent: rightHost,
            extensions: [
              ...viewContext.getDocumentExtensions(right.id, { readOnly: true }),
              decorationField,
              diffTheme,
            ],
          });

          const changes = codemirror.diff(left.content, right.content);
          const leftRanges = changes
            .filter((change) => change.toA > change.fromA)
            .map((change) => codemirror.Decoration.mark({ class: "example-removed-text" })
              .range(change.fromA, change.toA));
          const rightRanges = changes
            .filter((change) => change.toB > change.fromB)
            .map((change) => codemirror.Decoration.mark({ class: "example-added-text" })
              .range(change.fromB, change.toB));
          leftEditor.dispatch({ effects: setDecorations.of(
            codemirror.Decoration.set(leftRanges, true)) });
          rightEditor.dispatch({ effects: setDecorations.of(
            codemirror.Decoration.set(rightRanges, true)) });

          return () => {
            leftEditor.destroy();
            rightEditor.destroy();
          };
        },
      });
    },
  }],
});
\`\`\`

完整的 \`document-compare/index.ts\` 还计算差异行装饰、同步两侧滚动、通过 \`onDocumentsChanged\` 刷新源文档，并在源文档关闭时调用 \`closeView\`。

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
