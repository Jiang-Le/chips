import { useEffect, useRef } from "react";
import { EditorState } from "@codemirror/state";
import { MergeView } from "@codemirror/merge";
import type { EditorDocument } from "../types";
import { languageExtension } from "./languages";
import { chipsTheme } from "./theme";

interface CompareViewProps {
  left: EditorDocument;
  right: EditorDocument;
}

export function CompareView({ left, right }: CompareViewProps) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!host.current) return;
    const view = new MergeView({
      a: { doc: left.content, extensions: [chipsTheme, languageExtension(left.language), EditorState.readOnly.of(true)] },
      b: { doc: right.content, extensions: [chipsTheme, languageExtension(right.language), EditorState.readOnly.of(true)] },
      parent: host.current,
      highlightChanges: true,
      gutter: true,
      collapseUnchanged: { margin: 3, minSize: 4 },
    });
    return () => view.destroy();
  }, [left.id, right.id, left.content, right.content]);

  return <div className="compare-view" ref={host} />;
}
