import { useEffect, useState } from "react";
import { Copy, Minus, Square, X } from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getVersion } from "@tauri-apps/api/app";
import { desktop } from "./native";

/** Minimise / maximise / close for the frameless window. Renders nothing in a plain browser. */
export function WindowControls() {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    if (!desktop) return;
    let off: (() => void) | undefined;
    try {
      const win = getCurrentWindow();
      const sync = () => void win.isMaximized().then(setMaximized).catch(() => {});
      sync();
      void win.onResized(sync).then((fn) => (off = fn)).catch(() => {});
    } catch {
      /* not a real Tauri window */
    }
    return () => off?.();
  }, []);
  if (!desktop) return null;
  const win = {
    minimize: () => getCurrentWindow().minimize(),
    toggleMaximize: () => getCurrentWindow().toggleMaximize(),
    close: () => getCurrentWindow().close(),
  };
  return (
    <div className="window-controls">
      <button aria-label="Minimize window" onClick={() => void win.minimize()}>
        <Minus size={16} />
      </button>
      <button
        aria-label={maximized ? "Restore window" : "Maximize window"}
        onClick={() => void win.toggleMaximize()}
      >
        {maximized ? <Copy size={13} /> : <Square size={13} />}
      </button>
      <button
        className="close"
        aria-label="Close window"
        onClick={() => void win.close()}
      >
        <X size={17} />
      </button>
    </div>
  );
}

export function useAppVersion() {
  const [version, setVersion] = useState("");
  useEffect(() => {
    if (desktop) void getVersion().then(setVersion).catch(() => {});
  }, []);
  return version;
}
