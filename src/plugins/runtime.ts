import { transform } from "sucrase";
import { Compartment, EditorSelection, Facet, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, keymap, ViewPlugin, WidgetType } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import type { ChipsPlugin } from "./sdk";
import { listRuntimePluginSources, type RuntimePluginSource } from "../native";

export interface RuntimePluginError {
  file: string;
  message: string;
}

export interface RuntimePluginResult {
  directory: string;
  plugins: ChipsPlugin[];
  errors: RuntimePluginError[];
  revision: number;
}

const chipsImport = /^\s*import(?:\s+type)?\s*\{[^}]*\}\s*from\s*["']@chips\/plugin["']\s*;?\s*$/gm;
const runtimeApi = {
  definePlugin: (plugin: ChipsPlugin) => plugin,
  codemirror: {
    Compartment,
    Decoration,
    EditorSelection,
    EditorView,
    Facet,
    keymap,
    StateEffect,
    StateField,
    syntaxTree,
    ViewPlugin,
    WidgetType,
  },
};

function compileSource(pluginSource: RuntimePluginSource): string {
  const withoutRuntimeImport = pluginSource.source.replace(chipsImport, "");
  if (!pluginSource.name.endsWith(".ts")) return withoutRuntimeImport;
  return transform(withoutRuntimeImport, {
    transforms: ["typescript"],
    filePath: pluginSource.name,
    preserveDynamicImport: true,
  }).code;
}

function validatePlugin(value: unknown, file: string): ChipsPlugin {
  if (!value || typeof value !== "object") throw new Error(`${file} 没有默认导出插件对象`);
  const plugin = value as Partial<ChipsPlugin>;
  if (!plugin.id || typeof plugin.id !== "string") throw new Error(`${file} 缺少字符串 id`);
  if (!plugin.name || typeof plugin.name !== "string") throw new Error(`${file} 缺少字符串 name`);
  if (plugin.commands && !Array.isArray(plugin.commands)) throw new Error(`${file} 的 commands 必须是数组`);
  return plugin as ChipsPlugin;
}

async function importPlugin(pluginSource: RuntimePluginSource): Promise<ChipsPlugin> {
  const compiled = compileSource(pluginSource);
  const apiKey = `__chips_plugin_${crypto.randomUUID().replaceAll("-", "")}`;
  Object.defineProperty(globalThis, apiKey, { value: runtimeApi, configurable: true });
  const prelude = `const { definePlugin, codemirror } = globalThis[${JSON.stringify(apiKey)}];\n`;
  const sourceUrl = pluginSource.name.replace(/[^a-zA-Z0-9._-]/g, "_");
  const blob = new Blob([prelude, compiled, `\n//# sourceURL=chips-plugin://${sourceUrl}`], { type: "text/javascript" });
  const moduleUrl = URL.createObjectURL(blob);
  try {
    const loaded = await import(/* @vite-ignore */ moduleUrl) as { default?: unknown };
    return validatePlugin(loaded.default, pluginSource.name);
  } finally {
    delete (globalThis as unknown as Record<string, unknown>)[apiKey];
    URL.revokeObjectURL(moduleUrl);
  }
}

let revision = 0;

export async function loadRuntimePlugins(): Promise<RuntimePluginResult> {
  const listing = await listRuntimePluginSources();
  const plugins: ChipsPlugin[] = [];
  const errors: RuntimePluginError[] = [...listing.errors];
  const ids = new Set<string>();

  for (const source of listing.sources) {
    try {
      const plugin = await importPlugin(source);
      if (ids.has(plugin.id)) throw new Error(`插件 id “${plugin.id}”重复`);
      ids.add(plugin.id);
      plugins.push(plugin);
    } catch (error) {
      errors.push({ file: source.name, message: error instanceof Error ? error.message : String(error) });
    }
  }

  revision += 1;
  return { directory: listing.directory, plugins, errors, revision };
}
