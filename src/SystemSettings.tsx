import { useEffect, useState } from "react";
import { native } from "./native";
import type { SystemPreferences } from "./preferences";

const rows: { key: keyof SystemPreferences; title: string; hint: string }[] = [
  {
    key: "closeToTray",
    title: "Keep Noir running in the system tray when closed",
    hint: "Closing the window hides it; downloads, seeding and playtime tracking continue. Use the tray icon to open or quit.",
  },
  {
    key: "launchAtStartup",
    title: "Start Noir when I sign in to Windows",
    hint: "Adds Noir to your Windows startup apps. Only works in the installed version.",
  },
  {
    key: "startMinimized",
    title: "Start minimized to the tray",
    hint: "When Noir starts with Windows, open it in the background instead of showing the window.",
  },
  {
    key: "discordPresence",
    title: "Show what I'm playing on Discord",
    hint: "Shows the game you're playing and \"Using Noir Launcher\" with a download link. Needs the Discord desktop app open.",
  },
  {
    key: "reduceMotion",
    title: "Reduce animations",
    hint: "Turns off transitions and entrance effects to use less CPU and GPU.",
  },
];

export function SystemSettings({
  value,
  onChange,
}: {
  value: SystemPreferences;
  onChange: (value: SystemPreferences) => void;
}) {
  const [discord, setDiscord] = useState<{ configured: boolean; connected: boolean } | null>(null);
  useEffect(() => {
    let live = true;
    const read = () =>
      native<{ configured: boolean; connected: boolean }>("discord_status")
        .then((v) => live && setDiscord(v))
        .catch(() => undefined);
    read();
    const timer = setInterval(read, 4000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);
  return (
    <section className="update-settings system-settings">
      <h2>System</h2>
      <div className="settings-checks">
        {rows.map((row) => (
          <label className="settings-check" key={row.key}>
            <input
              type="checkbox"
              checked={value[row.key]}
              disabled={row.key === "startMinimized" && !value.launchAtStartup}
              onChange={(e) => onChange({ ...value, [row.key]: e.target.checked })}
            />
            <span>
              {row.title}
              <small className="muted"> {row.hint}</small>
              {row.key === "discordPresence" && discord && (
                <small className="muted">
                  {" "}
                  Status:{" "}
                  {!discord.configured
                    ? "not set up in this build (no Discord application ID)."
                    : discord.connected
                      ? "linked to Discord."
                      : "waiting for a game to start."}
                </small>
              )}
            </span>
          </label>
        ))}
      </div>
    </section>
  );
}
