import { useCallback, useEffect, useRef, useState } from "react";
import { isTauri, onChipsDirectoryChanged, readChipsDirectory, watchChipsDirectory } from "../native";
import { useDirectoryTree } from "./useDirectoryTree";

export function useChipsDirectory(notify: (message: string) => void) {
  const directory = useDirectoryTree(notify);
  const { refreshTree } = directory;
  const [loading, setLoading] = useState(isTauri);
  const [error, setError] = useState<string>();
  const refreshRequest = useRef(0);

  const refresh = useCallback(async () => {
    if (!isTauri) return;
    const request = ++refreshRequest.current;
    setLoading(true);
    setError(undefined);
    try {
      const listing = await readChipsDirectory();
      if (request !== refreshRequest.current) return;
      await refreshTree(listing);
    } catch (error) {
      if (request === refreshRequest.current) setError(`加载 Chips 文件失败 · ${String(error)}`);
    } finally {
      if (request === refreshRequest.current) setLoading(false);
    }
  }, [refreshTree]);

  useEffect(() => {
    if (!isTauri) return;
    let disposed = false;
    let stop: (() => void) | undefined;
    let timer: number | undefined;
    const scheduleRefresh = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { void refresh(); }, 150);
    };
    void (async () => {
      try {
        stop = await onChipsDirectoryChanged(scheduleRefresh);
        if (disposed) { stop(); return; }
        await watchChipsDirectory();
      } catch (error) {
        if (!disposed) notify(`监听 Chips 文件失败 · ${String(error)}`);
      }
      if (!disposed) await refresh();
    })();
    window.addEventListener("focus", scheduleRefresh);
    return () => {
      disposed = true;
      refreshRequest.current += 1;
      stop?.();
      window.clearTimeout(timer);
      window.removeEventListener("focus", scheduleRefresh);
    };
  }, [notify, refresh]);

  return { ...directory, loading, error, refresh };
}
