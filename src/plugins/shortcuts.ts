export type CommandShortcutOverrides = Record<string, string | null>;
export type CommandContextMenuOverrides = Record<string, boolean>;

export interface ShortcutCommandDefinition {
  key: string;
  label: string;
  source: string;
  defaultShortcut?: string;
}

const modifierOrder = ["Mod", "Meta", "Ctrl", "Alt", "Shift"] as const;

function isMacPlatform(): boolean {
  return typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
}

function normalizeKeyName(value: string): string | undefined {
  const symbolAliases: Record<string, string> = {
    "+": "Equal",
    "=": "Equal",
    "-": "Minus",
    ",": "Comma",
    ".": "Period",
    "/": "Slash",
    "\\": "Backslash",
    "`": "Backquote",
    "[": "BracketLeft",
    "]": "BracketRight",
    ";": "Semicolon",
    "'": "Quote",
  };
  if (symbolAliases[value]) return symbolAliases[value];
  const aliases: Record<string, string> = {
    " ": "Space",
    spacebar: "Space",
    esc: "Escape",
    return: "Enter",
    up: "ArrowUp",
    down: "ArrowDown",
    left: "ArrowLeft",
    right: "ArrowRight",
    del: "Delete",
    plus: "Equal",
    minus: "Minus",
  };
  const lower = value.toLowerCase();
  if (aliases[lower]) return aliases[lower];
  if (["meta", "control", "ctrl", "alt", "option", "shift"].includes(lower)) return undefined;
  if (value.length === 1) return value.toUpperCase();
  if (/^f\d{1,2}$/i.test(value)) return value.toUpperCase();
  if (/^arrow(?:up|down|left|right)$/i.test(value)) {
    return `Arrow${value.slice(5, 6).toUpperCase()}${value.slice(6).toLowerCase()}`;
  }
  return `${value.slice(0, 1).toUpperCase()}${value.slice(1)}`;
}

export function canonicalizeShortcut(shortcut?: string): string | undefined {
  if (!shortcut?.trim()) return undefined;
  const expanded = shortcut
    .replaceAll("⌘", "Mod+")
    .replaceAll("⌃", "Ctrl+")
    .replaceAll("⌥", "Alt+")
    .replaceAll("⇧", "Shift+")
    .replace(/commandorcontrol|cmdorctrl/gi, "Mod")
    .replace(/command|cmd/gi, "Mod")
    .replace(/control/gi, "Ctrl")
    .replace(/option/gi, "Alt");
  const tokens = expanded.split(/[+\s-]+/).filter(Boolean);
  const modifiers = new Set<string>();
  let key: string | undefined;
  for (const token of tokens) {
    const lower = token.toLowerCase();
    if (lower === "mod") modifiers.add("Mod");
    else if (lower === "meta") modifiers.add("Meta");
    else if (lower === "ctrl") modifiers.add("Ctrl");
    else if (lower === "alt") modifiers.add("Alt");
    else if (lower === "shift") modifiers.add("Shift");
    else key = normalizeKeyName(token);
  }
  if (!key) return undefined;
  return [...modifierOrder.filter((modifier) => modifiers.has(modifier)), key].join("+");
}

export function shortcutFromKeyboardEvent(event: KeyboardEvent): string | undefined {
  const key = normalizeKeyName(event.key);
  if (!key) return undefined;
  const modifiers: string[] = [];
  if (event.metaKey) modifiers.push(isMacPlatform() ? "Mod" : "Meta");
  if (event.ctrlKey) modifiers.push(isMacPlatform() ? "Ctrl" : "Mod");
  if (event.altKey) modifiers.push("Alt");
  if (event.shiftKey) modifiers.push("Shift");
  return [...modifierOrder.filter((modifier) => modifiers.includes(modifier)), key].join("+");
}

export function isSafeCommandShortcut(shortcut: string): boolean {
  const parts = shortcut.split("+");
  const key = parts.at(-1) ?? "";
  return parts.length > 1 || /^F(?:[1-9]|1\d|2[0-4])$/.test(key);
}

export function formatShortcut(shortcut?: string): string {
  const canonical = canonicalizeShortcut(shortcut);
  if (!canonical) return "";
  const parts = canonical.split("+");
  if (!isMacPlatform()) return parts.join("+");
  const glyphs: Record<string, string> = {
    Mod: "⌘",
    Meta: "◆",
    Ctrl: "⌃",
    Alt: "⌥",
    Shift: "⇧",
    ArrowUp: "↑",
    ArrowDown: "↓",
    ArrowLeft: "←",
    ArrowRight: "→",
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
  return parts.map((part) => glyphs[part] ?? part).join("");
}

export function effectiveCommandShortcut(
  command: ShortcutCommandDefinition,
  overrides: CommandShortcutOverrides,
): string | undefined {
  if (Object.prototype.hasOwnProperty.call(overrides, command.key)) {
    return canonicalizeShortcut(overrides[command.key] ?? undefined);
  }
  return canonicalizeShortcut(command.defaultShortcut);
}

export function effectiveCommandContextMenu(
  command: Pick<ShortcutCommandDefinition, "key"> & { contextMenu?: boolean },
  overrides: CommandContextMenuOverrides,
): boolean {
  if (Object.prototype.hasOwnProperty.call(overrides, command.key)) {
    return overrides[command.key];
  }
  return command.contextMenu === true;
}
