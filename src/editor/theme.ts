import { Decoration, EditorView } from "@codemirror/view";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags } from "@lezer/highlight";

const highlight = HighlightStyle.define([
  { tag: tags.keyword, color: "#c792ea" },
  { tag: [tags.name, tags.deleted, tags.character, tags.propertyName], color: "#d7deef" },
  { tag: [tags.function(tags.variableName), tags.labelName], color: "#82aaff" },
  { tag: [tags.color, tags.constant(tags.name), tags.standard(tags.name)], color: "#f78c6c" },
  { tag: [tags.definition(tags.name), tags.separator], color: "#addb67" },
  { tag: [tags.typeName, tags.className, tags.number, tags.changed, tags.annotation, tags.modifier], color: "#ffcb6b" },
  { tag: [tags.operator, tags.operatorKeyword, tags.url, tags.escape, tags.regexp, tags.link], color: "#89ddff" },
  { tag: [tags.meta, tags.comment], color: "#71809a", fontStyle: "italic" },
  { tag: [tags.string, tags.inserted], color: "#c3e88d" },
  { tag: tags.heading, color: "#82aaff", fontWeight: "700" },
  { tag: [tags.emphasis], fontStyle: "italic" },
  { tag: [tags.strong], fontWeight: "700" },
]);

const activeLineDecoration = Decoration.line({ class: "cm-activeLine" });
const highlightCursorLine = EditorView.decorations.compute(["selection"], (state) => {
  const lineStarts = new Set<number>();
  for (const range of state.selection.ranges) {
    if (range.empty) lineStarts.add(state.doc.lineAt(range.head).from);
  }
  return Decoration.set([...lineStarts].map((position) => activeLineDecoration.range(position)), true);
});

export const chipsTheme = [
  EditorView.theme({
    "&": { height: "100%", color: "#d7deef", backgroundColor: "#11151d", fontSize: "14px" },
    ".cm-scroller": { overflow: "auto", fontFamily: "'IBM Plex Mono', 'SFMono-Regular', Consolas, monospace", lineHeight: "1.65" },
    ".cm-content": { padding: "16px 0 120px" },
    ".cm-line": { padding: "0 18px 0 10px" },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: "#f4bb56", borderLeftWidth: "2px" },
    ".cm-selectionBackground, ::selection": { backgroundColor: "#344566 !important" },
    ".cm-activeLine": { backgroundColor: "#1a202c" },
    ".cm-gutters": { backgroundColor: "#11151d", color: "#4f5b70", border: "none", paddingLeft: "8px" },
    ".cm-activeLineGutter": { backgroundColor: "#1a202c", color: "#aab7cc" },
    ".cm-foldPlaceholder": { backgroundColor: "#232b39", border: "none", color: "#8996ab" },
    ".cm-matchingBracket": { backgroundColor: "#33425e", color: "#fff" },
    ".cm-searchMatch": { backgroundColor: "#735d2b99", outline: "1px solid #c99a3e" },
    ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "#8e6426" },
    ".cm-panels": { backgroundColor: "#191f2a", color: "#d7deef" },
    ".cm-panels.cm-panels-top": { borderBottom: "1px solid #2a3342" },
    ".cm-search": { padding: "8px 12px" },
    ".cm-search input": { background: "#0f131a", border: "1px solid #394457", color: "#eef2f8", borderRadius: "6px", padding: "5px 8px" },
    ".cm-search button": { background: "#252e3c", border: "1px solid #394457", color: "#cbd5e4", borderRadius: "6px", padding: "4px 8px" },
    ".cm-plain-number": { color: "#f3a83b" },
    ".cm-plain-string": { color: "#ff4f87" },
    ".cm-plain-angle": { color: "#2dd4bf" },
    ".cm-plain-url": { color: "#82aaff", textDecoration: "underline", textUnderlineOffset: "2px" },
    ".cm-plain-literal": { color: "#c792ea" },
    ".cm-plain-bracket": { color: "#eef2f8" },
  }, { dark: true }),
  highlightCursorLine,
  syntaxHighlighting(highlight),
];
