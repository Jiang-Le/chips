import { definePlugin, type ChipsPlugin } from "./sdk";
import { pluginDevelopmentDocs } from "./pluginDevelopmentDocs";

const pluginDocumentationPlugin = definePlugin({
  id: "chips.plugin-documentation",
  name: "插件开发",
  commands: [
    {
      id: "open-plugin-development-docs",
      label: "打开插件开发文档",
      run(context) {
        context.openDocument({
          key: "chips.plugin-development-docs",
          name: "Chips 插件开发.md",
          content: pluginDevelopmentDocs,
          language: "markdown",
        });
      },
    },
  ],
});

export const builtinPlugins: ChipsPlugin[] = [pluginDocumentationPlugin];
