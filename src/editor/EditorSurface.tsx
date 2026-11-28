import { useEffect, useRef } from "react";
import { autocompletion, closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentLess, insertTab } from "@codemirror/commands";
import { bracketMatching, codeFolding, foldGutter, foldKeymap, indentUnit } from "@codemirror/language";
import { highlightSelectionMatches, search, searchKeymap, selectNextOccurrence } from "@codemirror/search";
import { Compartment, EditorSelection, EditorState, type Extension } from "@codemirror/state";
import {
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
} from "@codemirror/view";
import type { CursorInfo, EditorDocument, EditorPreferences } from "../types";
import { languageExtension } from "./languages";
import { chipsTheme } from "./theme";

interface EditorSurfaceProps {
  document: EditorDocument;
  active: boolean;
  preferences: EditorPreferences;
  extraExtensions?: Extension[];
  extraExtensionsKey: string;
  onChange: (id: string, content: string) => void;
  onCursor: (info: CursorInfo) => void;
  onFocus: (id: string) => void;
  onGotoRequest: () => void;
  onReady: (id: string, view: EditorView | null) => void;
}

export function EditorSurface(props: EditorSurfaceProps) {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const wrap = useRef(new Compartment());
  const tab = useRef(new Compartment());
  const language = useRef(new Compartment());
  const readOnly = useRef(new Compartment());
  const pluginExtensions = useRef(new Compartment());
  const syncingDocument = useRef(false);
  const callbacks = useRef(props);
  callbacks.current = props;

  useEffect(() => {
    if (!host.current) return;

    const updateListener = EditorView.updateListener.of((update) => {
      if (update.docChanged && !syncingDocument.current) {
        callbacks.current.onChange(props.document.id, update.state.doc.toString());
      }
      if (update.selectionSet || update.docChanged) {
        const main = update.state.selection.main;
        const line = update.state.doc.lineAt(main.head);
        const selectedCharacters = update.state.selection.ranges.reduce((total, range) => total + Math.abs(range.to - range.from), 0);
        callbacks.current.onCursor({
          line: line.number,
          column: main.head - line.from + 1,
          selections: update.state.selection.ranges.length,
          selectedCharacters,
        });
      }
    });

    const editorInteractions = EditorView.domEventHandlers({
      focus() {
        callbacks.current.onFocus(props.document.id);
        return false;
      },
      mousedown(event, view) {
        if ((!event.metaKey && !event.ctrlKey) || event.button !== 0) return false;
        const position = view.posAtCoords({ x: event.clientX, y: event.clientY });
        if (position === null) return false;
        const ranges = [...view.state.selection.ranges, EditorSelection.cursor(position)];
        view.dispatch({ selection: EditorSelection.create(ranges, ranges.length - 1) });
        event.preventDefault();
        return true;
      },
    });

    const customKeys = keymap.of([
      { key: "Mod-d", run: selectNextOccurrence },
      { key: "Mod-g", run: () => { callbacks.current.onGotoRequest(); return true; } },
      { key: "Tab", run: insertTab, shift: indentLess },
      ...closeBracketsKeymap,
      ...searchKeymap,
      ...foldKeymap,
      ...historyKeymap,
      ...defaultKeymap,
    ]);

    const extensions: Extension[] = [
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightSpecialChars(),
      history(),
      foldGutter(),
      drawSelection(),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      indentUnit.of(" ".repeat(props.preferences.tabSize)),
      bracketMatching(),
      closeBrackets(),
      autocompletion(),
      rectangularSelection(),
      crosshairCursor(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      codeFolding(),
      search({ top: true }),
      customKeys,
      editorInteractions,
      updateListener,
      wrap.current.of(props.preferences.wordWrap ? EditorView.lineWrapping : []),
      tab.current.of(EditorState.tabSize.of(props.preferences.tabSize)),
      language.current.of(languageExtension(props.document.language)),
      readOnly.current.of([
        EditorState.readOnly.of(Boolean(props.document.readOnly)),
        EditorView.editable.of(!props.document.readOnly),
      ]),
      chipsTheme,
      pluginExtensions.current.of(props.extraExtensions ?? []),
    ];

    const view = new EditorView({
      state: EditorState.create({ doc: props.document.content, extensions }),
      parent: host.current,
    });
    viewRef.current = view;
    props.onReady(props.document.id, view);

    return () => {
      props.onReady(props.document.id, null);
      view.destroy();
    };
  }, [props.document.id]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== props.document.content) {
      syncingDocument.current = true;
      try {
        view.dispatch({ changes: { from: 0, to: current.length, insert: props.document.content } });
      } finally {
        syncingDocument.current = false;
      }
    }
  }, [props.document.content]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: [
        wrap.current.reconfigure(props.preferences.wordWrap ? EditorView.lineWrapping : []),
        tab.current.reconfigure(EditorState.tabSize.of(props.preferences.tabSize)),
        language.current.reconfigure(languageExtension(props.document.language)),
        readOnly.current.reconfigure([
          EditorState.readOnly.of(Boolean(props.document.readOnly)),
          EditorView.editable.of(!props.document.readOnly),
        ]),
      ],
    });
  }, [props.preferences.wordWrap, props.preferences.tabSize, props.document.language, props.document.readOnly]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({ effects: pluginExtensions.current.reconfigure(props.extraExtensions ?? []) });
  }, [props.extraExtensionsKey]);

  useEffect(() => {
    if (props.active) {
      const view = viewRef.current;
      requestAnimationFrame(() => {
        view?.requestMeasure();
        view?.focus();
      });
    }
  }, [props.active]);

  return <div ref={host} className="editor-surface" aria-hidden={!props.active} />;
}
