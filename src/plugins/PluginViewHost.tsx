import { useEffect, useRef } from "react";
import type { PluginContext, PluginView } from "./sdk";

interface PluginViewHostProps {
  view: PluginView;
  context: PluginContext;
  onClose: () => void;
  onError: (error: unknown) => void;
}

export function PluginViewHost({ view, context, onClose, onError }: PluginViewHostProps) {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!container.current) return;
    const element = container.current;
    let disposed = false;
    let cleanup: (() => void) | undefined;

    try {
      void Promise.resolve(view.mount(element, context))
        .then((result) => {
          if (typeof result !== "function") return;
          if (disposed) result();
          else cleanup = result;
        })
        .catch(onError);
    } catch (error) {
      onError(error);
    }

    return () => {
      disposed = true;
      cleanup?.();
      element.replaceChildren();
    };
  }, [context, onError, view]);

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  return <div className="plugin-view-overlay" role="dialog" aria-label={view.title}>
    <header>
      <div><strong>{view.title}</strong>{view.subtitle && <span>{view.subtitle}</span>}</div>
      <button type="button" onClick={onClose}>关闭</button>
    </header>
    <div className="plugin-view-content" ref={container} />
  </div>;
}
