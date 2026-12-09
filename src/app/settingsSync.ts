import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { CommandContextMenuOverrides, CommandShortcutOverrides } from "../plugins/shortcuts";
import type { EditorPreferences } from "../types";
import { isTauri } from "../native";
import { COMMAND_CONTEXT_MENUS_KEY, COMMAND_SHORTCUTS_KEY, PREFS_KEY } from "./config";

const APP_SETTINGS_CHANGED_EVENT = "app-settings-changed";

export type AppSettingsChange =
  | { kind: "preferences"; value: EditorPreferences }
  | { kind: "shortcuts"; value: CommandShortcutOverrides }
  | { kind: "context-menus"; value: CommandContextMenuOverrides };

export function persistAppSettingsChange(change: AppSettingsChange): void {
  const key = change.kind === "preferences"
    ? PREFS_KEY
    : change.kind === "shortcuts"
      ? COMMAND_SHORTCUTS_KEY
      : COMMAND_CONTEXT_MENUS_KEY;
  localStorage.setItem(key, JSON.stringify(change.value));
}

export async function publishAppSettingsChange(change: AppSettingsChange): Promise<void> {
  persistAppSettingsChange(change);
  if (isTauri) await emit(APP_SETTINGS_CHANGED_EVENT, change);
}

export async function onAppSettingsChange(
  callback: (change: AppSettingsChange) => void,
): Promise<UnlistenFn> {
  if (!isTauri) return () => undefined;
  return listen<AppSettingsChange>(APP_SETTINGS_CHANGED_EVENT, (event) => callback(event.payload));
}
