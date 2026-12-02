import {
  codemirror,
  definePlugin,
  type EditorDocument,
  type PluginCommandResult,
  type PluginContext,
  type PluginTemporaryFile,
} from "@chips/plugin";

const outputTheme = codemirror.EditorView.theme({
  "&": { height: "100%", backgroundColor: "var(--editor-bg)" },
  ".cm-scroller": { overflow: "auto" },
  ".cm-content": { padding: "10px 0" },
  ".cm-line": { padding: "0 12px" },
});

interface Runner {
  programs: string[];
  arguments: string[];
  workingDirectory?: string;
  temporaryFile?: PluginTemporaryFile;
}

function fileExtension(path?: string): string {
  return path?.split(".").pop()?.toLowerCase() ?? "";
}

function parentDirectory(path: string): string | undefined {
  const separator = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return separator > 0 ? path.slice(0, separator) : undefined;
}

function runnerFor(document: EditorDocument): Runner | undefined {
  if (!document.path) {
    if (document.language === "python") {
      return {
        programs: ["python3", "python"],
        arguments: ["{tempFile}"],
        temporaryFile: { content: document.content, suffix: ".py" },
      };
    }
    if (document.language === "javascript") {
      return {
        programs: ["node"],
        arguments: ["{tempFile}"],
        temporaryFile: { content: document.content, suffix: ".js" },
      };
    }
    if (document.language === "go") {
      return {
        programs: ["go"],
        arguments: ["run", "{tempFile}"],
        temporaryFile: { content: document.content, suffix: ".go" },
      };
    }
    return undefined;
  }
  const extension = fileExtension(document.path);
  const workingDirectory = parentDirectory(document.path);
  if (document.language === "python" && ["py", "pyw"].includes(extension)) {
    return { programs: ["python3", "python"], arguments: [document.path], workingDirectory };
  }
  if (document.language === "javascript" && ["js", "mjs", "cjs"].includes(extension)) {
    return { programs: ["node"], arguments: [document.path], workingDirectory };
  }
  if (document.language === "go" && extension === "go") {
    return { programs: ["go"], arguments: ["run", document.path], workingDirectory };
  }
  return undefined;
}

async function execute(context: PluginContext, runner: Runner): Promise<PluginCommandResult> {
  let missingProgramError: unknown;
  for (const program of runner.programs) {
    try {
      return await context.executeCommand(
        program,
        runner.arguments,
        runner.workingDirectory,
        runner.temporaryFile,
      );
    } catch (error) {
      if (!String(error).includes("找不到命令")) throw error;
      missingProgramError = error;
    }
  }
  throw missingProgramError ?? new Error("没有可用的运行程序");
}

function outputText(result: PluginCommandResult): string {
  const exit = result.exitCode === null ? "未知" : String(result.exitCode);
  const sections = [`$ ${result.command}`, `退出码 ${exit} · ${result.succeeded ? "运行成功" : "运行失败"}`];
  if (result.stdout) sections.push(result.stdout.replace(/\s+$/g, ""));
  if (result.stderr) sections.push(`[stderr]\n${result.stderr.replace(/\s+$/g, "")}`);
  if (!result.stdout && !result.stderr) sections.push("（程序没有输出）");
  return `${sections.join("\n\n")}\n`;
}

export default definePlugin({
  id: "chips.file-runner",
  name: "文件运行",
  commands: [{
    id: "run-current-file",
    label: "运行当前文件",
    contextMenu: true,
    isEnabled(context) {
      const document = context.getActiveDocument();
      if (document.readOnly || !["python", "javascript", "go"].includes(document.language)) return false;
      return !document.path || Boolean(runnerFor(document));
    },
    async run(context) {
      const source = context.getActiveDocument();
      if (source.path && !await context.saveDocument(source.id)) return;
      const document = context.getDocuments().find((candidate) => candidate.id === source.id);
      const runner = document && runnerFor(document);
      if (!document || !runner) throw new Error("当前文件扩展名不支持直接运行");

      context.notify(`正在运行 ${document.name}`);
      const result = await execute(context, runner);
      context.openView({
        key: `chips.file-runner:${document.id}`,
        title: "运行结果",
        subtitle: result.command,
        mount(container, viewContext) {
          const editor = new codemirror.EditorView({
            doc: outputText(result),
            extensions: [
              ...viewContext.getDocumentExtensions(document.id, { readOnly: true, language: "text" }),
              outputTheme,
            ],
            parent: container,
          });
          return () => editor.destroy();
        },
      }, {
        documentId: document.id,
        placement: "bottom",
        size: "38%",
        style: { background: "var(--editor-bg)" },
      });
    },
  }],
});
