import type { Extension } from "@codemirror/state";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { go } from "@codemirror/lang-go";
import { StreamLanguage } from "@codemirror/language";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import type { LanguageId, OutlineItem } from "../types";
import { plainTextSyntaxHighlighting } from "./plainText";

const extensionLanguage: Record<string, LanguageId> = {
  txt: "text",
  text: "text",
  md: "markdown",
  markdown: "markdown",
  json: "json",
  jsonc: "json",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  ts: "javascript",
  tsx: "javascript",
  py: "python",
  pyw: "python",
  go: "go",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  ksh: "shell",
  dash: "shell",
  fish: "shell",
  command: "shell",
};

const shellNames = new Set([
  ".profile", ".bashrc", ".bash_profile", ".bash_login", ".bash_logout",
  ".zshrc", ".zshenv", ".zprofile", ".zlogin", ".zlogout", ".kshrc",
]);
const shellShebang = /^\uFEFF?#![ \t]*(?:(?:\S*\/)?env[ \t]+(?:(?:-S|--split-string)[ \t]+)?['"]?)?(?:\S*\/)?(?:sh|bash|zsh|ksh|dash|fish)(?=[ \t'"\r\n]|$)/;

export function languageFromName(name: string): LanguageId {
  const basename = name.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  if (shellNames.has(basename)) return "shell";
  const extension = basename.split(".").pop() ?? "";
  return extensionLanguage[extension] ?? "text";
}

export function languageFromFile(name: string, content: string): LanguageId {
  const language = languageFromName(name);
  return language === "text" && shellShebang.test(content) ? "shell" : language;
}

function matches(content: string, pattern: RegExp): number {
  return content.match(pattern)?.length ?? 0;
}

export function inferLanguageFromContent(content: string): LanguageId {
  const sample = content.slice(0, 50_000);
  const trimmed = sample.trim();
  if (!trimmed) return "text";
  if (shellShebang.test(sample)) return "shell";

  if ((trimmed.startsWith("{") && trimmed.endsWith("}"))
    || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
    try {
      JSON.parse(trimmed);
      return "json";
    } catch {}
  }

  const scores: Record<Exclude<LanguageId, "text" | "json">, number> = {
    markdown: 0,
    javascript: 0,
    python: 0,
    go: 0,
    shell: 0,
  };

  scores.shell += matches(sample, /^\s*(?:echo|printf|source)\s+[^\n]+/gm) * 3;
  scores.shell += matches(sample, /^\s*(?:export|readonly|local|declare|typeset)\s+[A-Za-z_]\w*=/gm) * 5;
  scores.shell += matches(sample, /^\s*set\s+-[a-zA-Z]*[eux][a-zA-Z]*(?:\s|$)/gm) * 4;
  scores.shell += matches(sample, /^\s*(?:if|elif)\s+\[.+\]\s*;?\s*then\b/gm) * 5;
  scores.shell += matches(sample, /^\s*(?:for|while|until)\s+.+;\s*do\b/gm) * 5;
  scores.shell += matches(sample, /^\s*(?:function\s+[A-Za-z_]\w*(?:\s*\(\s*\))?|[A-Za-z_]\w*\s*\(\s*\))\s*\{/gm) * 4;

  scores.go += matches(sample, /^\s*package\s+[A-Za-z_]\w*\s*$/gm) * 6;
  scores.go += matches(sample, /^\s*func\s+(?:\([^)]*\)\s*)?[A-Za-z_]\w*\s*\(/gm) * 5;
  scores.go += matches(sample, /^\s*import\s*(?:\(|["`])/gm) * 4;
  scores.go += matches(sample, /^\s*type\s+[A-Za-z_]\w*\s+(?:struct|interface)\s*\{/gm) * 5;
  scores.go += matches(sample, /\b(?:fmt\.(?:Print|Printf|Println)|go\s+func|defer\s+\w+|:=)/g) * 3;

  if (/^#!.*\b(?:python|python3)\b/m.test(sample)) scores.python += 10;
  scores.python += matches(sample, /^\s*(?:async\s+)?def\s+[A-Za-z_]\w*\s*\(/gm) * 5;
  scores.python += matches(sample, /^\s*class\s+[A-Za-z_]\w*(?:\([^)]*\))?\s*:/gm) * 5;
  scores.python += matches(sample, /^\s*(?:from\s+[\w.]+\s+import|import\s+[\w.]+)/gm) * 3;
  scores.python += matches(sample, /^\s*if\s+__name__\s*==\s*["']__main__["']\s*:/gm) * 6;
  scores.python += matches(sample, /^\s*(?:print|len|range)\s*\(/gm) * 3;

  if (/^#!.*\bnode\b/m.test(sample)) scores.javascript += 10;
  scores.javascript += matches(sample, /^\s*(?:const|let|var)\s+[$A-Za-z_]\w*/gm) * 3;
  scores.javascript += matches(sample, /^\s*(?:export\s+)?(?:async\s+)?function\s+[$A-Za-z_]\w*\s*\(/gm) * 5;
  scores.javascript += matches(sample, /^\s*(?:import|export)\b.+(?:from\s+)?["'][^"']+["']/gm) * 4;
  scores.javascript += matches(sample, /(?:=>|\bconsole\.(?:log|warn|error)\s*\()/g) * 4;
  scores.javascript += matches(sample, /^\s*(?:interface|type|enum)\s+[$A-Za-z_]\w*/gm) * 5;

  scores.markdown += matches(sample, /^#{1,6}\s+\S.+$/gm) * 4;
  scores.markdown += matches(sample, /^```[\w-]*\s*$/gm) * 4;
  scores.markdown += matches(sample, /^>\s+\S.+$/gm) * 2;
  scores.markdown += matches(sample, /\[[^\]\n]+\]\([^\s)]+\)/g) * 3;
  scores.markdown += matches(sample, /(?:\*\*|__)[^\n]+?(?:\*\*|__)/g) * 2;
  if (matches(sample, /^\s*(?:[-*+] |\d+\. )\S.+$/gm) >= 2) scores.markdown += 3;

  const ranked = Object.entries(scores)
    .sort((left, right) => right[1] - left[1]) as Array<[Exclude<LanguageId, "text" | "json">, number]>;
  return ranked[0][1] >= 3 && ranked[0][1] > ranked[1][1] ? ranked[0][0] : "text";
}

export function languageExtension(language: LanguageId): Extension {
  switch (language) {
    case "markdown":
      return markdown();
    case "json":
      return json();
    case "javascript":
      return javascript({ typescript: true, jsx: true });
    case "python":
      return python();
    case "go":
      return go();
    case "shell":
      return StreamLanguage.define(shell);
    default:
      return plainTextSyntaxHighlighting;
  }
}

export function buildOutline(content: string, language: LanguageId): OutlineItem[] {
  const lines = content.split("\n");
  const items: OutlineItem[] = [];

  lines.forEach((line, index) => {
    if (language === "markdown") {
      const match = /^(#{1,6})\s+(.+)$/.exec(line);
      if (match) items.push({ label: match[2].trim(), detail: "标题", line: index + 1, level: match[1].length });
      return;
    }

    if (language === "javascript") {
      const match = /^\s*(?:export\s+)?(?:async\s+)?(?:function|class)\s+([\w$]+)/.exec(line)
        ?? /^\s*(?:export\s+)?(?:const|let|var)\s+([\w$]+)\s*=\s*(?:async\s*)?\(/.exec(line);
      if (match) items.push({ label: match[1], detail: line.includes("class ") ? "类" : "函数", line: index + 1, level: 1 });
      return;
    }

    if (language === "python") {
      const match = /^(\s*)(?:async\s+)?(def|class)\s+([\w_]+)/.exec(line);
      if (match) items.push({ label: match[3], detail: match[2] === "class" ? "类" : "函数", line: index + 1, level: Math.floor(match[1].length / 4) + 1 });
      return;
    }

    if (language === "go") {
      const match = /^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*\(/.exec(line)
        ?? /^\s*type\s+([A-Za-z_]\w*)\s+(struct|interface)\b/.exec(line);
      if (match) items.push({ label: match[1], detail: line.trimStart().startsWith("type ") ? "类型" : "函数", line: index + 1, level: 1 });
      return;
    }

    if (language === "shell") {
      const match = /^\s*(?:function\s+([A-Za-z_]\w*)\b|([A-Za-z_]\w*)\s*\(\s*\))/.exec(line);
      if (match) items.push({ label: match[1] ?? match[2], detail: "函数", line: index + 1, level: 1 });
      return;
    }

    if (language === "json") {
      const match = /^(\s*)"([^"]+)"\s*:\s*[\[{]/.exec(line);
      if (match) items.push({ label: match[2], detail: "对象", line: index + 1, level: Math.floor(match[1].length / 2) + 1 });
    }
  });

  return items;
}
