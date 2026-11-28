import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { EditorCommand, PluginContext } from "./sdk";
import {
  effectiveCommandShortcut,
  formatShortcut,
  isSafeCommandShortcut,
  shortcutFromKeyboardEvent,
  type CommandShortcutOverrides,
} from "./shortcuts";

export interface PluginCommandEntry {
  key: string;
  pluginId: string;
  pluginName: string;
  command: EditorCommand;
}

interface CommandPaletteProps {
  commands: PluginCommandEntry[];
  context: PluginContext;
  shortcutOverrides: CommandShortcutOverrides;
  runtimePluginCount: number;
  errors: Array<{ file: string; message: string }>;
  pluginDirectoryAvailable: boolean;
  searchRequest: number;
  onRun(command: EditorCommand): void;
  onClose(): void;
  onCreatePlugin(): void;
  onReloadPlugins(): void;
  onOpenPluginDirectory(): void;
  onBindShortcut(commandKey: string, shortcut: string | null): boolean;
  onMessage(message: string): void;
}

export function CommandPalette(props: CommandPaletteProps) {
  const [searchMode, setSearchMode] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [numberBuffer, setNumberBuffer] = useState("");
  const [capturingCommandKey, setCapturingCommandKey] = useState<string>();
  const paletteRef = useRef<HTMLElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const numberBufferRef = useRef("");
  const numberTimerRef = useRef<number | undefined>(undefined);

  const filteredCommands = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return props.commands;
    return props.commands.filter((entry) => {
      const shortcut = effectiveCommandShortcut(entry.command, entry.key, props.shortcutOverrides);
      return [entry.command.label, entry.command.id, entry.pluginName, entry.pluginId, shortcut]
        .filter(Boolean)
        .some((value) => value!.toLocaleLowerCase().includes(needle));
    });
  }, [props.commands, props.shortcutOverrides, query]);

  const commandEnabled = (entry: PluginCommandEntry) => (
    entry.command.isEnabled ? entry.command.isEnabled(props.context) : true
  );

  const focusPalette = () => requestAnimationFrame(() => paletteRef.current?.focus());
  const enterSearchMode = () => {
    setSearchMode(true);
    requestAnimationFrame(() => searchRef.current?.focus());
  };

  useEffect(() => {
    focusPalette();
    return () => window.clearTimeout(numberTimerRef.current);
  }, []);

  useEffect(() => {
    if (props.searchRequest > 0) enterSearchMode();
  }, [props.searchRequest]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    if (filteredCommands.length === 0) {
      setSelectedIndex(0);
      return;
    }
    if (selectedIndex >= filteredCommands.length) setSelectedIndex(filteredCommands.length - 1);
  }, [filteredCommands.length, selectedIndex]);

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-command-index="${selectedIndex}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

  const moveSelection = (direction: -1 | 1) => {
    if (filteredCommands.length === 0) return;
    for (let offset = 1; offset <= filteredCommands.length; offset += 1) {
      const index = (selectedIndex + direction * offset + filteredCommands.length) % filteredCommands.length;
      if (commandEnabled(filteredCommands[index])) {
        setSelectedIndex(index);
        return;
      }
    }
  };

  const selectByNumber = (digit: string) => {
    let nextBuffer = `${numberBufferRef.current}${digit}`;
    let number = Number.parseInt(nextBuffer, 10);
    if (number < 1 || number > filteredCommands.length) {
      nextBuffer = digit;
      number = Number.parseInt(nextBuffer, 10);
    }
    if (number >= 1 && number <= filteredCommands.length) setSelectedIndex(number - 1);
    numberBufferRef.current = nextBuffer;
    setNumberBuffer(nextBuffer);
    window.clearTimeout(numberTimerRef.current);
    numberTimerRef.current = window.setTimeout(() => {
      numberBufferRef.current = "";
      setNumberBuffer("");
    }, 850);
  };

  const handleShortcutCapture = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (!capturingCommandKey) return false;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") {
      setCapturingCommandKey(undefined);
      return true;
    }
    if (event.key === "Backspace" || event.key === "Delete") {
      if (props.onBindShortcut(capturingCommandKey, null)) setCapturingCommandKey(undefined);
      return true;
    }
    const shortcut = shortcutFromKeyboardEvent(event.nativeEvent);
    if (!shortcut) return true;
    if (!isSafeCommandShortcut(shortcut)) {
      props.onMessage("快捷键需包含 Command/Ctrl、Option/Alt、Shift，或使用功能键");
      return true;
    }
    if (props.onBindShortcut(capturingCommandKey, shortcut)) setCapturingCommandKey(undefined);
    return true;
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (handleShortcutCapture(event)) return;
    const mod = event.metaKey || event.ctrlKey;
    if (mod && event.key.toLowerCase() === "f") {
      event.preventDefault();
      event.stopPropagation();
      enterSearchMode();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      if (searchMode) {
        setSearchMode(false);
        setQuery("");
        focusPalette();
      } else {
        props.onClose();
      }
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      moveSelection(event.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const entry = filteredCommands[selectedIndex];
      if (entry && commandEnabled(entry)) props.onRun(entry.command);
      return;
    }
    if (!searchMode && !mod && !event.altKey && /^\d$/.test(event.key)) {
      event.preventDefault();
      selectByNumber(event.key);
    }
  };

  return <section
    ref={paletteRef}
    className={`command-palette ${searchMode ? "searching" : ""}`}
    role="dialog"
    aria-modal="true"
    aria-label="扩展命令"
    tabIndex={-1}
    onKeyDown={handleKeyDown}
    onMouseDown={(event) => event.stopPropagation()}
  >
    <header>
      <div><strong>扩展命令</strong><span>{props.runtimePluginCount} 个动态插件 · {props.commands.length} 个命令</span></div>
      <button onClick={props.onClose} aria-label="关闭扩展命令">×</button>
    </header>

    {searchMode && <div className="command-search">
      <span aria-hidden="true">⌕</span>
      <input
        ref={searchRef}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="搜索命令、插件或快捷键"
        aria-label="搜索扩展命令"
      />
      {query && <button onClick={() => setQuery("")} aria-label="清空搜索">×</button>}
    </div>}

    <div className="command-list" ref={listRef} role="listbox" aria-label="可用命令">
      {filteredCommands.length === 0 && <div className="command-empty">没有匹配的命令</div>}
      {filteredCommands.map((entry, index) => {
        const enabled = commandEnabled(entry);
        const shortcut = effectiveCommandShortcut(entry.command, entry.key, props.shortcutOverrides);
        const capturing = capturingCommandKey === entry.key;
        return <div
          className={`command-row ${index === selectedIndex ? "selected" : ""} ${enabled ? "" : "disabled"}`}
          data-command-index={index}
          key={entry.key}
          role="option"
          aria-selected={index === selectedIndex}
          onMouseEnter={() => setSelectedIndex(index)}
        >
          <button className="command-action" disabled={!enabled} onClick={() => props.onRun(entry.command)}>
            <kbd>{index + 1}</kbd>
            <span><strong>{entry.command.label}</strong><small>{entry.pluginName}</small></span>
          </button>
          <button
            className={`command-shortcut ${capturing ? "capturing" : ""}`}
            onClick={() => {
              setCapturingCommandKey(entry.key);
              focusPalette();
            }}
            aria-label={`为“${entry.command.label}”绑定快捷键`}
            title="点击后按下快捷键，Delete 清除，Esc 取消"
          >
            {capturing ? "按下快捷键" : formatShortcut(shortcut) || "绑定"}
          </button>
        </div>;
      })}
    </div>

    {props.errors.length > 0 && <div className="plugin-errors">
      {props.errors.map((error) => <small key={`${error.file}:${error.message}`}><b>{error.file}</b>{error.message}</small>)}
    </div>}

    <footer>
      <div className="command-help">
        <span>↑↓ 选择</span><span>输入编号</span><span>Enter 执行</span><span>{formatShortcut("Mod+F")} 搜索</span>
        {numberBuffer && <b>编号 {numberBuffer}</b>}
      </div>
      <div className="command-footer-actions">
        <button onClick={props.onCreatePlugin}>新建插件</button>
        <button onClick={props.onReloadPlugins}>重新加载</button>
        <button disabled={!props.pluginDirectoryAvailable} onClick={props.onOpenPluginDirectory}>打开目录</button>
      </div>
    </footer>
  </section>;
}
