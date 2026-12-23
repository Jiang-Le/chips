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
  if (separator < 0) return undefined;
  if (separator === 0 || (separator === 2 && /^[A-Za-z]:/.test(path))) return path.slice(0, separator + 1);
  return path.slice(0, separator);
}

const shellPrograms = new Set(["sh", "bash", "zsh", "ksh", "dash", "fish"]);

function shebangWords(line: string): string[] | undefined {
  const words: string[] = [];
  let word = "";
  let quote: string | undefined;
  let escaped = false;
  let started = false;
  for (const character of line) {
    if (escaped) {
      word += character;
      escaped = false;
    } else if (character === "\\" && quote !== "'") {
      escaped = true;
      started = true;
    } else if (quote) {
      if (character === quote) quote = undefined;
      else word += character;
    } else if (character === "'" || character === '"') {
      quote = character;
      started = true;
    } else if (/\s/.test(character)) {
      if (started) { words.push(word); word = ""; started = false; }
    } else {
      word += character;
      started = true;
    }
  }
  if (quote || escaped) return undefined;
  if (started) words.push(word);
  return words;
}

function shellRunner(document: EditorDocument): Runner | undefined {
  let program = "sh";
  let arguments_: string[] = [];
  const shebang = /^\uFEFF?#!([^\r\n]*)/.exec(document.content);
  if (shebang) {
    const words = shebangWords(shebang[1]);
    if (!words?.length) return undefined;
    program = words.shift()!;
    if (program.split(/[\\/]/).pop() === "env") {
      if (words[0] === "-S" || words[0] === "--split-string") {
        words.shift();
        const split = shebangWords(words.shift() ?? "");
        if (!split) return undefined;
        words.unshift(...split);
      }
      program = words.shift() ?? "";
    }
    if (!shellPrograms.has(program.split(/[\\/]/).pop() ?? "")) return undefined;
    arguments_ = words;
  } else {
    const name = (document.path ?? document.name).split(/[\\/]/).pop()?.toLowerCase() ?? "";
    const extension = fileExtension(name);
    if (shellPrograms.has(extension)) program = extension;
    else if (/^\.bash(?:rc|_profile|_login|_logout)$/.test(name)) program = "bash";
    else if (/^\.(?:zshrc|zshenv|zprofile|zlogin|zlogout)$/.test(name)) program = "zsh";
    else if (name === ".kshrc") program = "ksh";
  }
  return {
    programs: [program],
    arguments: [...arguments_, document.path ?? "{tempFile}"],
    workingDirectory: document.path ? parentDirectory(document.path) : undefined,
    ...(!document.path ? { temporaryFile: { content: document.content, suffix: ".sh" } } : {}),
  };
}

function runnerFor(document: EditorDocument): Runner | undefined {
  if (document.language === "shell") return shellRunner(document);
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
      if (document.readOnly) return false;
      return Boolean(runnerFor(document));
    },
    async run(context) {
      const source = context.getActiveDocument();
      if (source.path && !await context.saveDocument(source.id)) return;
      const document = context.getDocuments().find((candidate) => candidate.id === source.id);
      const runner = document && runnerFor(document);
      if (!document || !runner) throw new Error("当前文件类型或 Shell 解释器不支持直接运行");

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
