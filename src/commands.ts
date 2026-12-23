import type { ShortcutCommandDefinition } from "./plugins/shortcuts";

export const APP_SHORTCUT_COMMANDS = [
  { key: "app:settings", commandId: "settings", label: "打开设置", source: "应用", defaultShortcut: "Mod+Comma", menuId: "settings" },
  { key: "app:new_file", commandId: "new_file", label: "新建文件", source: "文件", defaultShortcut: "Mod+N", menuId: "new_file" },
  { key: "app:new_window", commandId: "new_window", label: "新建窗口", source: "文件", defaultShortcut: "Mod+Shift+N", menuId: "new_window" },
  { key: "app:open_file", commandId: "open_file", label: "打开文件", source: "文件", defaultShortcut: "Mod+O", menuId: "open_file" },
  { key: "app:open_directory", commandId: "open_directory", label: "打开目录", source: "文件", defaultShortcut: "Mod+Shift+O", menuId: "open_directory" },
  { key: "app:save_file", commandId: "save_file", label: "保存", source: "文件", defaultShortcut: "Mod+S", menuId: "save_file" },
  { key: "app:save_as", commandId: "save_as", label: "另存为", source: "文件", defaultShortcut: "Mod+Shift+S", menuId: "save_as" },
  { key: "app:close_tab", commandId: "close_tab", label: "关闭标签页", source: "文件", defaultShortcut: "Mod+W", menuId: "close_tab" },
  { key: "app:reopen_closed_tab", commandId: "reopen_closed_tab", label: "重新打开已关闭标签页", source: "文件", defaultShortcut: "Mod+Shift+T", menuId: "reopen_closed_tab" },
  { key: "app:undo", commandId: "undo", label: "撤销", source: "编辑", defaultShortcut: "Mod+Z", menuId: "undo" },
  { key: "app:redo", commandId: "redo", label: "重做", source: "编辑", defaultShortcut: "Mod+Shift+Z", menuId: "redo" },
  { key: "app:find", commandId: "find", label: "查找与替换", source: "编辑", defaultShortcut: "Mod+F", menuId: "find" },
  { key: "app:goto_line", commandId: "goto_line", label: "跳转到行", source: "编辑", defaultShortcut: "Mod+G", menuId: "goto_line" },
  { key: "app:select_next_occurrence", commandId: "select_next_occurrence", label: "选择下一个匹配项", source: "编辑器", defaultShortcut: "Mod+D" },
  { key: "app:add_cursor_above", commandId: "add_cursor_above", label: "在上方添加光标", source: "编辑器", defaultShortcut: "Mod+Alt+ArrowUp" },
  { key: "app:add_cursor_below", commandId: "add_cursor_below", label: "在下方添加光标", source: "编辑器", defaultShortcut: "Mod+Alt+ArrowDown" },
  { key: "app:previous_tab", commandId: "previous_tab", label: "切换到上一标签页", source: "编辑器", defaultShortcut: "Ctrl+Shift+Tab" },
  { key: "app:next_tab", commandId: "next_tab", label: "切换到下一标签页", source: "编辑器", defaultShortcut: "Ctrl+Tab" },
  { key: "app:sidebar_chips", commandId: "sidebar_chips", label: "切换 Chips 文件", source: "视图", defaultShortcut: "Mod+Shift+E", menuId: "sidebar_chips" },
  { key: "app:sidebar_files", commandId: "sidebar_files", label: "切换文件侧边栏", source: "视图", menuId: "sidebar_files" },
  { key: "app:sidebar_outline", commandId: "sidebar_outline", label: "切换文档大纲", source: "视图", menuId: "sidebar_outline" },
  { key: "app:sidebar_recovery", commandId: "sidebar_recovery", label: "切换恢复快照", source: "视图", menuId: "sidebar_recovery" },
  { key: "app:toggle_word_wrap", commandId: "toggle_word_wrap", label: "切换自动换行", source: "视图", defaultShortcut: "Alt+Z", menuId: "toggle_word_wrap" },
  { key: "app:toggle_auto_save", commandId: "toggle_auto_save", label: "切换自动保存", source: "视图", menuId: "toggle_auto_save" },
  { key: "app:split_up", commandId: "split_up", label: "向上拆分编辑器", source: "视图", menuId: "split_up" },
  { key: "app:split_down", commandId: "split_down", label: "向下拆分编辑器", source: "视图", menuId: "split_down" },
  { key: "app:split_left", commandId: "split_left", label: "向左拆分编辑器", source: "视图", menuId: "split_left" },
  { key: "app:split_right", commandId: "split_right", label: "向右拆分编辑器", source: "视图", defaultShortcut: "Mod+Backslash", menuId: "split_right" },
  { key: "app:plugin_commands", commandId: "plugin_commands", label: "打开扩展命令", source: "扩展", defaultShortcut: "Mod+Shift+P", menuId: "plugin_commands" },
  { key: "app:create_plugin", commandId: "create_plugin", label: "新建插件", source: "扩展", menuId: "create_plugin" },
  { key: "app:reload_plugins", commandId: "reload_plugins", label: "重新加载插件", source: "扩展", menuId: "reload_plugins" },
  { key: "app:open_plugin_directory", commandId: "open_plugin_directory", label: "打开插件目录", source: "扩展", menuId: "open_plugin_directory" },
] as const satisfies readonly (ShortcutCommandDefinition & { commandId: string; menuId?: string })[];

export type AppCommandId = typeof APP_SHORTCUT_COMMANDS[number]["commandId"];

