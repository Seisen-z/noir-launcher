import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { desktop } from "./native";
import { useToast } from "./Toasts";
import { useAppVersion } from "./WindowControls";

/** "idle" until a check finishes; "ready" once the new version is downloaded and verified. */
type State =
  | { phase: "idle" | "checking" | "current" | "failed"; message?: string }
  | { phase: "available" | "downloading" | "ready"; version: string; percent?: number };

const KEY = "noir-auto-update";
export const autoUpdateEnabled = () => localStorage.getItem(KEY) !== "off";

let pending: Update | null = null;
let state: State = { phase: "idle" };
const listeners = new Set<(s: State) => void>();
const set = (next: State) => {
  state = next;
  listeners.forEach((l) => l(next));
};
const useUpdateState = () => {
  const [s, setS] = useState(state);
  useEffect(() => {
    listeners.add(setS);
    setS(state);
    return () => void listeners.delete(setS);
  }, []);
  return s;
};

/** Looks for a newer GitHub release. The plugin verifies the download's signature before installing. */
export async function checkForUpdate(download: boolean): Promise<void> {
  if (!desktop || state.phase === "checking" || state.phase === "downloading") return;
  set({ phase: "checking" });
  try {
    const update = await check();
    if (!update) return set({ phase: "current" });
    pending = update;
    if (!download) return set({ phase: "available", version: update.version });
    await downloadUpdate();
  } catch (e) {
    set({ phase: "failed", message: e instanceof Error ? e.message : String(e) });
  }
}

export async function downloadUpdate(): Promise<void> {
  const update = pending;
  if (!update) return;
  let total = 0,
    got = 0;
  set({ phase: "downloading", version: update.version, percent: 0 });
  try {
    await update.download((event) => {
      if (event.event === "Started") total = event.data.contentLength ?? 0;
      if (event.event === "Progress") {
        got += event.data.chunkLength;
        set({
          phase: "downloading",
          version: update.version,
          percent: total ? Math.min(99, Math.round((got / total) * 100)) : undefined,
        });
      }
    });
    set({ phase: "ready", version: update.version });
  } catch (e) {
    set({ phase: "failed", message: e instanceof Error ? e.message : String(e) });
  }
}

export async function installUpdate(): Promise<void> {
  if (!pending) return;
  try {
    await pending.install();
    await relaunch();
  } catch (e) {
    set({ phase: "failed", message: e instanceof Error ? e.message : String(e) });
  }
}

/** Mount once: checks shortly after launch and then every few hours, and tells the user when a version is ready. */
export function UpdateWatcher() {
  const notify = useToast();
  const s = useUpdateState();
  useEffect(() => {
    if (!desktop || import.meta.env.DEV) return;
    const run = () => void checkForUpdate(autoUpdateEnabled());
    const first = window.setTimeout(run, 8000);
    const again = window.setInterval(run, 4 * 3600 * 1000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(again);
    };
  }, []);
  const phase = s.phase === "ready" || s.phase === "available" ? s.phase : "";
  const version = "version" in s ? s.version : "";
  useEffect(() => {
    if (phase === "ready")
      notify({
        kind: "success",
        title: `Noir ${version} is ready`,
        body: "Restart to finish updating. Downloads in progress will resume afterwards.",
        action: { label: "Restart now", onClick: () => void installUpdate() },
      });
    if (phase === "available")
      notify({
        kind: "info",
        title: `Noir ${version} is available`,
        body: "Download the update from Settings > General.",
      });
  }, [phase, version, notify]);
  return null;
}

export function UpdateSettings() {
  const s = useUpdateState();
  const version = useAppVersion();
  const [auto, setAuto] = useState(autoUpdateEnabled());
  const busy = s.phase === "checking" || s.phase === "downloading";
  const label =
    s.phase === "checking"
      ? "Checking for updates…"
      : s.phase === "current"
        ? "You're on the latest version."
        : s.phase === "available"
          ? `Version ${s.version} is available.`
          : s.phase === "downloading"
            ? `Downloading ${s.version}${s.percent !== undefined ? ` (${s.percent}%)` : ""}…`
            : s.phase === "ready"
              ? `Version ${s.version} is ready to install.`
              : s.phase === "failed"
                ? `Couldn't check for updates${s.message ? `: ${s.message}` : "."}`
                : "Noir checks for new releases on GitHub.";
  return (
    <section className="update-settings">
      <h2>Updates</h2>
      <p className="muted">
        {version ? `Noir ${version}. ` : ""}
        {label}
      </p>
      <div className="settings-checks">
        <label className="settings-check">
          <input
            type="checkbox"
            checked={auto}
            onChange={(e) => {
              localStorage.setItem(KEY, e.target.checked ? "on" : "off");
              setAuto(e.target.checked);
            }}
          />
          <span>Download updates automatically in the background</span>
        </label>
      </div>
      {s.phase === "ready" ? (
        <button className="button" onClick={() => void installUpdate()}>
          <RefreshCw size={15} /> Restart and update
        </button>
      ) : s.phase === "available" ? (
        <button className="button" onClick={() => void downloadUpdate()}>
          <RefreshCw size={15} /> Download update
        </button>
      ) : (
        <button
          className="button subtle"
          disabled={busy || !desktop}
          onClick={() => void checkForUpdate(auto)}
        >
          <RefreshCw size={15} /> Check for updates
        </button>
      )}
    </section>
  );
}
