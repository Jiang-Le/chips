import { useEffect, useRef } from "react";
import type { PluginContext, PluginView } from "./sdk";

interface PluginViewHostProps {
  view: PluginView;
  context: PluginContext;
  onError: (viewKey: string, error: unknown) => void;
}

export function PluginViewHost({ view, context, onError }: PluginViewHostProps) {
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
        .catch((error) => onError(view.key, error));
    } catch (error) {
      onError(view.key, error);
    }

    return () => {
      disposed = true;
      cleanup?.();
      element.replaceChildren();
    };
  }, [context, onError, view]);

  return <div className="plugin-tab-view" role="tabpanel" aria-label={view.title} title={view.subtitle}>
    <div className="plugin-view-content" ref={container} />
  </div>;
}
