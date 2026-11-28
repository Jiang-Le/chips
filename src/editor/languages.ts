import type { Extension } from "@codemirror/state";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import type { LanguageId, OutlineItem } from "../types";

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
};

export function languageFromName(name: string): LanguageId {
  const extension = name.split(".").pop()?.toLowerCase() ?? "";
  return extensionLanguage[extension] ?? "text";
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
    default:
      return [];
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

    if (language === "json") {
      const match = /^(\s*)"([^"]+)"\s*:\s*[\[{]/.exec(line);
      if (match) items.push({ label: match[2], detail: "对象", line: index + 1, level: Math.floor(match[1].length / 2) + 1 });
    }
  });

  return items;
}
