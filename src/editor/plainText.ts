import type { Extension } from "@codemirror/state";
import { Decoration, MatchDecorator, ViewPlugin } from "@codemirror/view";

const tokenMatcher = new MatchDecorator({
  regexp: /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|https?:\/\/[^\s<>"']+|<\/?[A-Za-z][^>\n]*>|<[^<>\n]+>|(?<![\p{L}\p{N}_])[-+]?(?:\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)(?![\p{L}\p{N}_])|\b(?:true|false|null|undefined|yes|no|on|off)\b|[\[\]{}()]/giu,
  decoration: (match) => {
    const token = match[0];
    if (token.startsWith('"') || token.startsWith("'")) {
      return Decoration.mark({ class: "cm-plain-string" });
    }
    if (/^https?:\/\//i.test(token)) {
      return Decoration.mark({ class: "cm-plain-url" });
    }
    if (token.startsWith("<")) {
      return Decoration.mark({ class: "cm-plain-angle" });
    }
    if (/^[-+]?\d/.test(token)) {
      return Decoration.mark({ class: "cm-plain-number" });
    }
    if (/^[\[\]{}()]$/.test(token)) {
      return Decoration.mark({ class: "cm-plain-bracket" });
    }
    return Decoration.mark({ class: "cm-plain-literal" });
  },
});

export const plainTextSyntaxHighlighting: Extension = ViewPlugin.define(
  (view) => ({
    decorations: tokenMatcher.createDeco(view),
    update(update) {
      this.decorations = tokenMatcher.updateDeco(update, this.decorations);
    },
  }),
  { decorations: (value) => value.decorations },
);
