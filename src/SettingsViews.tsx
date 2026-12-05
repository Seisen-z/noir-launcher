import { useToast } from "./Toasts";
import { useState } from "react";
import type {
  ContentPreferences,
  NotificationPreferences,
} from "./preferences";
export function ContentSettings({
  value,
  onChange,
  disabled,
}: {
  value: ContentPreferences;
  onChange: (value: ContentPreferences) => void;
  disabled: boolean;
}) {
  const check = (field: keyof ContentPreferences, label: string) => (
    <label className="settings-check">
      <input
        type="checkbox"
        checked={value[field]}
        disabled={disabled}
        onChange={(event) =>
          onChange({ ...value, [field]: event.target.checked })
        }
      />
      {label}
    </label>
  );
  return (
    <section className="content-preferences">
      <h1>Content &amp; gameplay</h1>
      <h2>Content preferences</h2>
      <div className="settings-checks">
        {check(
          "autoplayTrailers",
          "Automatically start muted trailers on the game page",
        )}
        {check(
          "hideMatureWarnings",
          "Hide mature-content warnings on game pages",
        )}
        {check("showNewOptions", "Show new download options badges")}
        {check(
          "rememberFilters",
          "Remember catalogue and library filters after restarting Noir",
        )}
      </div>
      <h2>Library</h2>
      <div className="settings-checks">
        {check("hidePlaytime", "Hide the playtime badge on library cards")}
        {check("hideReady", "Hide the ready badge on library cards")}
        {check("hideClassicsBadge", "Hide Classics platform badges")}
        {check("hideSteamBadge", "Hide Steam platform badges")}
        {check("hideEpicBadge", "Hide Epic Games platform badges")}
        {check("animatedArtwork", "Always play animated artwork")}
      </div>
      <p className="muted">
        Otherwise animated artwork plays when hovered. These preferences follow
        your Noir account when signed in.
      </p>
    </section>
  );
}
export function NotificationSettings({
  value,
  onChange,
  onTest,
  disabled,
}: {
  value: NotificationPreferences;
  onChange: (value: NotificationPreferences) => void;
  onTest: () => Promise<string>;
  disabled: boolean;
}) {
  const [testing, setTesting] = useState(false);
  // Dragging only moves the draft; the setting is saved once, when the drag ends.
  const [draft, setDraft] = useState<number | null>(null);
  const shown = draft ?? Math.round(value.volume * 100);
  const commit = () => {
    if (draft === null) return;
    setDraft(null);
    if (draft !== Math.round(value.volume * 100))
      onChange({ ...value, volume: draft / 100 });
  };
  const notify = useToast();
  const check = (
    field: "downloadComplete" | "gameReady" | "newRelease" | "desktop",
    label: string,
  ) => (
    <label className="settings-check">
      <input
        type="checkbox"
        checked={value[field]}
        disabled={disabled}
        onChange={(event) =>
          onChange({ ...value, [field]: event.target.checked })
        }
      />
      {label}
    </label>
  );
  return (
    <section className="notification-preferences">
      <h1>Notifications</h1>
      <h2>Library notifications</h2>
      <div className="settings-checks">
        {check("downloadComplete", "When a download completes")}
        {check("gameReady", "When a game is ready or setup needs attention")}
        {check("newRelease", "When a source has new releases")}
        {check("desktop", "Send Windows desktop notifications")}
      </div>
      <h2>Notifications in Noir</h2>
      <p className="muted">Notifications appear in the bottom-right corner.</p>
      <button
        className="button subtle"
        disabled={disabled || testing}
        onClick={async () => {
          setTesting(true);
          try {
            const result = await onTest();
            if (result.includes("could not"))
              notify({
                kind: "warning",
                title: "Desktop notification unavailable",
                body: result,
              });
          } catch (error) {
            notify({
              kind: "error",
              title: "Notification failed",
              body: String(error),
            });
          } finally {
            setTesting(false);
          }
        }}
      >
        Test notification
      </button>
      <label className="field">
        <span>Notification sound volume</span>
        <div className="volume-control">
          <input
            type="range"
            min="0"
            max="100"
            step="1"
            value={shown}
            disabled={disabled}
            style={{ "--pct": `${shown}%` } as React.CSSProperties}
            onChange={(event) => setDraft(Number(event.target.value))}
            onPointerUp={commit}
            onKeyUp={commit}
            onBlur={commit}
          />
          <output>{shown}%</output>
        </div>
      </label>
      <p className="muted">
        Volume applies to notifications inside Noir. Windows controls the
        placement and sound of desktop notifications.
      </p>
    </section>
  );
}
