import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  effectiveCommandContextMenu,
  effectiveCommandShortcut,
  formatShortcut,
  isSafeCommandShortcut,
  shortcutFromKeyboardEvent,
  type CommandShortcutOverrides,
  type CommandContextMenuOverrides,
  type ShortcutCommandDefinition,
} from "../plugins/shortcuts";
import type { AppTheme, EditorPreferences } from "../types";

type SettingsSection = "appearance" | "editor" | "shortcuts";
type ShortcutPane = "keyboard" | "context-menu";

interface SettingsPanelProps {
  preferences: EditorPreferences;
  commands: ShortcutCommandDefinition[];
  shortcutOverrides: CommandShortcutOverrides;
  contextMenuCommands: Array<ShortcutCommandDefinition & { contextMenu?: boolean }>;
  contextMenuOverrides: CommandContextMenuOverrides;
  onChangePreferences(update: Partial<EditorPreferences>): void;
  onBindShortcut(commandKey: string, shortcut: string | null): boolean;
  onResetShortcut(commandKey: string): void;
  onToggleContextMenu(commandKey: string, enabled: boolean): void;
  onMessage(message: string): void;
  onClose(): void;
}

const sections: Array<{ id: SettingsSection; label: string; detail: string }> = [
  { id: "appearance", label: "应用", detail: "外观与界面" },
  { id: "editor", label: "编辑器", detail: "文本与编辑体验" },
  { id: "shortcuts", label: "快捷方式", detail: "快捷键与右键菜单" },
];

export function SettingsPanel(props: SettingsPanelProps) {
  const [section, setSection] = useState<SettingsSection>("appearance");
  const [shortcutQuery, setShortcutQuery] = useState("");
  const [shortcutPane, setShortcutPane] = useState<ShortcutPane>("keyboard");
  const [capturingCommandKey, setCapturingCommandKey] = useState<string>();
  const panelRef = useRef<HTMLElement>(null);

  const filteredCommands = useMemo(() => {
    const needle = shortcutQuery.trim().toLocaleLowerCase();
    if (!needle) return props.commands;
    return props.commands.filter((entry) => [entry.label, entry.source, entry.key]
      .some((value) => value.toLocaleLowerCase().includes(needle)));
  }, [props.commands, shortcutQuery]);

  useEffect(() => {
    requestAnimationFrame(() => panelRef.current?.focus());
  }, []);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (!capturingCommandKey) {
      if (event.key === "Escape") {
        event.preventDefault();
        props.onClose();
      }
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") {
      setCapturingCommandKey(undefined);
      return;
    }
    if (event.key === "Backspace" || event.key === "Delete") {
      if (props.onBindShortcut(capturingCommandKey, null)) setCapturingCommandKey(undefined);
      return;
    }
    const shortcut = shortcutFromKeyboardEvent(event.nativeEvent);
    if (!shortcut) return;
    if (!isSafeCommandShortcut(shortcut)) {
      props.onMessage("快捷键需包含 Command/Ctrl、Option/Alt、Shift，或使用功能键");
      return;
    }
    if (props.onBindShortcut(capturingCommandKey, shortcut)) setCapturingCommandKey(undefined);
  };

  return <section
    ref={panelRef}
    className="settings-panel"
    role="dialog"
    aria-modal="true"
    aria-label="设置"
    tabIndex={-1}
    onKeyDown={handleKeyDown}
    onMouseDown={(event) => event.stopPropagation()}
  >
    <header className="settings-header">
      <div><strong>设置</strong><span>更改会自动保存</span></div>
      <button type="button" onClick={props.onClose} aria-label="关闭设置">×</button>
    </header>
    <div className="settings-layout">
      <nav className="settings-navigation" aria-label="设置分类">
        {sections.map((item) => <button
          type="button"
          className={section === item.id ? "active" : ""}
          key={item.id}
          onClick={() => setSection(item.id)}
        >
          <strong>{item.label}</strong>
          <span>{item.detail}</span>
        </button>)}
      </nav>
      <div className="settings-content">
        {section === "appearance" && <>
          <div className="settings-section-heading"><h2>应用外观</h2><p>调整 Chips 界面的显示方式。</p></div>
          <label className="settings-row">
            <span><strong>颜色主题</strong><small>切换应用和编辑器的明暗外观</small></span>
            <select
              value={props.preferences.theme}
              onChange={(event) => props.onChangePreferences({ theme: event.target.value as AppTheme })}
            >
              <option value="system">跟随系统</option>
              <option value="dark">深色</option>
              <option value="light">浅色</option>
            </select>
          </label>
          <label className="settings-row settings-range-row">
            <span><strong>界面字体大小</strong><small>标签、侧边栏和应用内面板文字</small></span>
            <span className="settings-range-control">
              <input
                type="range"
                min="10"
                max="16"
                step="1"
                value={props.preferences.appFontSize}
                onChange={(event) => props.onChangePreferences({ appFontSize: Number(event.target.value) })}
              />
              <output>{props.preferences.appFontSize}px</output>
            </span>
          </label>
        </>}

        {section === "editor" && <>
          <div className="settings-section-heading"><h2>编辑器</h2><p>控制文本显示和编辑行为。</p></div>
          <label className="settings-row settings-range-row">
            <span><strong>文本字体大小</strong><small>代码和纯文本编辑区域</small></span>
            <span className="settings-range-control">
              <input
                type="range"
                min="11"
                max="24"
                step="1"
                value={props.preferences.editorFontSize}
                onChange={(event) => props.onChangePreferences({ editorFontSize: Number(event.target.value) })}
              />
              <output>{props.preferences.editorFontSize}px</output>
            </span>
          </label>
          <label className="settings-row">
            <span><strong>制表符宽度</strong><small>Tab 在编辑器中的显示宽度</small></span>
            <select value={props.preferences.tabSize} onChange={(event) => props.onChangePreferences({ tabSize: Number(event.target.value) })}>
              <option value="2">2</option><option value="4">4</option><option value="8">8</option>
            </select>
          </label>
          <label className="settings-row">
            <span><strong>自动换行</strong><small>较长内容自动折行显示</small></span>
            <input type="checkbox" checked={props.preferences.wordWrap} onChange={(event) => props.onChangePreferences({ wordWrap: event.target.checked })} />
          </label>
          <label className="settings-row">
            <span><strong>自动保存</strong><small>自动保存已有文件的更改</small></span>
            <input type="checkbox" checked={props.preferences.autoSave} onChange={(event) => props.onChangePreferences({ autoSave: event.target.checked })} />
          </label>
        </>}

        {section === "shortcuts" && <>
          <div className="settings-section-heading"><h2>快捷方式</h2><p>管理快捷键和编辑器右键菜单中的插件命令。</p></div>
          <div className="settings-shortcut-tabs" role="tablist" aria-label="快捷方式类型">
            <button type="button" role="tab" aria-selected={shortcutPane === "keyboard"} className={shortcutPane === "keyboard" ? "active" : ""} onClick={() => setShortcutPane("keyboard")}>快捷键</button>
            <button type="button" role="tab" aria-selected={shortcutPane === "context-menu"} className={shortcutPane === "context-menu" ? "active" : ""} onClick={() => setShortcutPane("context-menu")}>右键菜单</button>
          </div>
          {shortcutPane === "keyboard" && <>
          <input
            className="settings-shortcut-search"
            value={shortcutQuery}
            onChange={(event) => setShortcutQuery(event.target.value)}
            placeholder="搜索命令或来源"
            aria-label="搜索快捷键"
          />
          <div className="settings-shortcut-list">
            {filteredCommands.length === 0 && <div className="settings-empty">没有匹配的命令</div>}
            {filteredCommands.map((entry) => {
              const shortcut = effectiveCommandShortcut(entry, props.shortcutOverrides);
              const capturing = capturingCommandKey === entry.key;
              const overridden = Object.prototype.hasOwnProperty.call(props.shortcutOverrides, entry.key);
              return <div className="settings-shortcut-row" key={entry.key}>
                <span><strong>{entry.label}</strong><small>{entry.source}</small></span>
                <div>
                  <button
                    type="button"
                    className={capturing ? "capturing" : ""}
                    onClick={() => setCapturingCommandKey(entry.key)}
                  >{capturing ? "请按快捷键" : formatShortcut(shortcut) || "未绑定"}</button>
                  <button type="button" disabled={!overridden} onClick={() => props.onResetShortcut(entry.key)}>恢复默认</button>
                </div>
              </div>;
            })}
          </div>
          {capturingCommandKey && <p className="settings-capture-help">按 Delete 清除绑定，按 Esc 取消录入</p>}
          </>}
          {shortcutPane === "context-menu" && <>
            <input
              className="settings-shortcut-search"
              value={shortcutQuery}
              onChange={(event) => setShortcutQuery(event.target.value)}
              placeholder="搜索插件命令或来源"
              aria-label="搜索右键菜单命令"
            />
            <div className="settings-shortcut-list">
              {props.contextMenuCommands.length === 0 && <div className="settings-empty">没有可注册的插件命令</div>}
              {props.contextMenuCommands
                .filter((entry) => {
                  const needle = shortcutQuery.trim().toLocaleLowerCase();
                  return !needle || [entry.label, entry.source, entry.key].some((value) => value.toLocaleLowerCase().includes(needle));
                })
                .map((entry) => <label className="settings-shortcut-row settings-context-menu-row" key={entry.key}>
                  <span><strong>{entry.label}</strong><small>{entry.source}</small></span>
                  <input
                    type="checkbox"
                    checked={effectiveCommandContextMenu(entry, props.contextMenuOverrides)}
                    onChange={(event) => props.onToggleContextMenu(entry.key, event.target.checked)}
                    aria-label={`将${entry.label}加入右键菜单`}
                  />
                </label>)}
            </div>
          </>}
        </>}
      </div>
    </div>
  </section>;
}
