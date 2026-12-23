# Chips

Chips 是一个基于 Tauri 2、CodeMirror 6、React 和 TypeScript 的桌面文本编辑器原型。当前版本覆盖从打开文件、编辑、查找替换到原子保存、外部变更提醒和崩溃恢复的完整工作流。

## 已实现

- CodeMirror 原生光标、选区、双击选词、三击选行、Shift 扩选和多级撤销重做
- `Option/Alt + 单击` 添加光标，`Cmd/Ctrl + Option/Alt + ↑/↓` 向上下行添加光标，`Cmd/Ctrl + D` 选择下一个相同内容，Alt 拖动列选择
- 查找与替换、正则、大小写、全词、全部替换和匹配高亮
- 自动换行、UTF-8、GB2312/GBK、Latin1 读写和编码切换
- LF、CRLF 检测、显示和保存时统一
- txt、Markdown、JSON、JavaScript/TypeScript、Python、Go 识别与高亮
- 行号、当前行、括号匹配、自动配对、折叠、`Cmd/Ctrl + G` 跳行和文档大纲
- 任意扩展名文本文件、目录树浏览、拖放打开文件或目录、编辑器组面包屑和系统文件对话框
- 多标签页、多窗口、标签页拖拽与编辑器组拆分，支持 `Ctrl + Tab` / `Ctrl + Shift + Tab` 切换标签页和 `Cmd/Ctrl + Shift + T` 恢复已关闭标签页
- 8 秒恢复快照，可开关的已命名文件自动保存
- 原子文件写入和目录级原生文件监听
- 双栏文本差异视图
- 动态 TypeScript 插件 SDK、热加载、插件命令和 CodeMirror Extension 注入点
- Shell 文件识别、语法高亮和函数大纲，支持扩展名、启动配置文件名和首行 shebang
- 当前文件运行插件，支持 Python、Node.js、Go 和 Shell，并在源文件标签页内显示只读输出

系统剪切、复制和粘贴由 WebView 与 CodeMirror 接入系统剪贴板。系统剪贴板历史没有统一的跨平台 API，当前版本没有读取各平台的历史记录。

## 运行

需要 Node.js 20+ 和 Rust stable 1.90+。

```bash
npm install
npm run tauri:dev
```

前端生产构建和 Rust 检查分别使用以下命令。

```bash
npm run build
cd src-tauri && cargo check
```

## 动态 TypeScript 插件

每个动态插件使用一个独立目录，入口文件为 `index.ts`、`index.js` 或 `index.mjs`。应用启动时加载插件，目录中的文件保存、创建或删除后会自动热重载，也可以在菜单中手动点击“重新加载”。应用无需重新构建。

在“扩展”菜单或扩展命令面板中点击“新建插件”，输入名称后，Chips 会创建插件目录及 `index.ts`，并直接在编辑器标签页中打开。首次打开插件目录还会生成 `chips-plugin.d.ts` 和禁用的 `selection-tools.disabled` 示例目录。移除目录名末尾的 `.disabled` 即可启用示例。插件默认导出 `definePlugin()` 的结果。

```text
plugins/
  chips-plugin.d.ts
  my-plugin/
    index.ts
```

使用 `Cmd/Ctrl + Shift + P` 打开扩展命令面板。上下键移动选择，输入编号定位命令，Enter 执行，`Cmd/Ctrl + F` 搜索。应用功能和插件命令的快捷键统一在“设置 → 快捷方式 → 快捷键”中绑定，Delete 清除绑定，Esc 取消录入。插件命令可以通过 `contextMenu: true` 注册到编辑器右键菜单，并在“设置 → 快捷方式 → 右键菜单”中管理。

```ts
import { definePlugin } from "../sdk";

export default definePlugin({
  id: "example.my-plugin",
  name: "My Plugin",
  commands: [{
    id: "my-command",
    label: "执行命令",
    run(context) {
      const document = context.getActiveDocument();
      context.updateDocument(document.id, current => ({
        ...current,
        content: current.content.trim(),
        dirty: true,
      }));
    },
  }],
  editorExtensions(document) {
    return [];
  },
});
```

插件上下文提供当前文档、全部标签页、对应的 `EditorView`、只读虚拟文档、编辑器组拆分与标签移动、文档事务更新、文件运行、文档内附属视图、自定义标签页和通知接口。文本比较由动态 TypeScript 插件在单个标签中挂载左右两个只读 CodeMirror 视图，插件自行计算差异并生成行级和字符级装饰。

文件运行插件负责识别文件类型、选择 Python、Node.js、Go 或 Shell、保存已有文件和组织输出视图。Shell 支持 `.sh`、`.bash`、`.zsh`、`.ksh`、`.dash`、`.fish`、`.command` 和常见配置文件（如 `.bashrc`、`.zshrc`、`.profile`）；无扩展名脚本可通过首行 shebang 识别。运行时优先采用 shebang 中的解释器和参数（包括 `#!/usr/bin/env bash` 和 `#!/usr/bin/env -S bash -eu`），否则按文件名选择解释器，普通 `.sh` 和未命名 Shell 文档默认使用 `sh`。指定解释器需已安装，不会自动换用其他 Shell。已命名文件先保存，再以文件所在目录为工作目录执行，无需可执行权限。未命名文档通过临时源码文件执行。Rust 原生层只通过 `executeCommand` 提供程序、参数、工作目录和临时文件分离的通用命令执行能力。

运行时插件可以使用 `@chips/plugin` 提供的类型和 `definePlugin`。当前加载器不会解析其他 npm 包的运行时导入。需要第三方库时，可以把依赖打包进单个 `.js` 或 `.mjs` 插件文件。

## 代码结构

- `src/editor/` 包含 CodeMirror 状态、语言支持、主题和差异视图
- `src/plugins/` 包含插件 SDK、内置插件和运行时加载器
- `examples/plugins/` 包含目录式动态插件示例和类型声明
- `src/native.ts` 是前端原生命令边界
- `src-tauri/src/lib.rs` 负责编码、保存、监听、恢复和窗口管理
