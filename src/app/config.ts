import type { CursorInfo, EditorPreferences, LanguageId } from "../types";

export const PREFS_KEY = "chips.preferences.v1";
export const COMMAND_SHORTCUTS_KEY = "chips.command-shortcuts.v1";
export const COMMAND_CONTEXT_MENUS_KEY = "chips.command-context-menus.v1";
export const SIDEBAR_WIDTH_KEY = "chips.sidebar-width.v1";

export const DEFAULT_SIDEBAR_WIDTH = 240;
export const MIN_SIDEBAR_WIDTH = 180;
export const MAX_SIDEBAR_WIDTH = 480;

export const DEFAULT_PREFERENCES: EditorPreferences = {
  theme: "system",
  appFontSize: 12,
  editorFontSize: 14,
  wordWrap: false,
  tabSize: 2,
  insertSpaces: true,
  autoSave: false,
};

export const LANGUAGE_OPTIONS: Array<{ value: LanguageId; label: string }> = [
  { value: "text", label: "纯文本" },
  { value: "markdown", label: "Markdown" },
  { value: "json", label: "JSON" },
  { value: "javascript", label: "JavaScript / TypeScript" },
  { value: "python", label: "Python" },
  { value: "go", label: "Go" },
  { value: "shell", label: "Shell" },
];

export const EMPTY_CURSOR: CursorInfo = {
  line: 1,
  column: 1,
  selections: 1,
  selectedCharacters: 0,
};

export function storedJson<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) as T : fallback;
  } catch {
    return fallback;
  }
}

export function clampSidebarWidth(width: number): number {
  const availableWidth = Math.max(MIN_SIDEBAR_WIDTH, window.innerWidth - 320);
  return Math.round(Math.max(MIN_SIDEBAR_WIDTH, Math.min(width, MAX_SIDEBAR_WIDTH, availableWidth)));
}

export function nativeMenuAccelerator(shortcut?: string): string | null {
  if (!shortcut) return null;
  const aliases: Record<string, string> = {
    Mod: "CmdOrCtrl",
    Meta: "Command",
    Ctrl: "Control",
    ArrowUp: "Up",
    ArrowDown: "Down",
    ArrowLeft: "Left",
    ArrowRight: "Right",
    Equal: "=",
    Minus: "-",
    Comma: ",",
    Period: ".",
    Slash: "/",
    Backslash: "\\",
    Backquote: "`",
    BracketLeft: "[",
    BracketRight: "]",
    Semicolon: ";",
    Quote: "'",
  };
  return shortcut.split("+").map((part) => aliases[part] ?? part).join("+");
}
