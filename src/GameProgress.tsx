import { useEffect, useMemo, useState } from "react";
import { Cloud, Clock3, HardDrive, Trophy } from "lucide-react";
import { native } from "./native";
import { fetchAchievementSchema, listSnapshots } from "./cloud";
import { Modal } from "./components";
import { Fold } from "./GameExtras";
import type { PlaySession, Snapshot } from "./types";

export type StatsAchievement = {
  id: string;
  name: string;
  description: string;
  image: string;
  rarity: number | null;
  unlocked: boolean;
  unlocked_at: number;
  source: string;
};
export type GameStats = {
  status: "installed" | "uninstalled" | "not_installed";
  installed: boolean;
  firstInstalledAt: string;
  lastInstalledAt: string;
  uninstalledAt: string;
  achievements: StatsAchievement[];
  unlockedCount: number;
  totalAchievements: number | null;
};
export type StatsOverview = Record<
  string,
  {
    status: GameStats["status"];
    unlocked: number;
    total: number | null;
    uninstalledAt: string;
  }
>;

export const formatDuration = (s: number) =>
  s >= 3600
    ? `${(s / 3600).toFixed(1)} h`
    : s >= 60
      ? `${Math.floor(s / 60)} min`
      : s > 0
        ? "<1 min"
        : "0 min";
const day = (iso: string) =>
  iso && !Number.isNaN(Date.parse(iso))
    ? new Date(iso).toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
      })
    : "";
const statusLabel = {
  installed: "Installed on this PC",
  uninstalled: "Uninstalled",
  not_installed: "Not installed",
} as const;
const sourceName: Record<string, string> = {
  steam: "Steam",
  codex: "CODEX",
  rune: "RUNE",
  onlinefix: "OnlineFix",
  goldberg: "Goldberg",
  empress: "EMPRESS",
  rld: "RLD",
  skidrow: "SKIDROW",
  creamapi: "CreamAPI",
  razor1911: "Razor1911",
};
export function sessionTotals(sessions: PlaySession[], gameId: string) {
  const mine = sessions.filter((s) => s.game_id === gameId);
  const week = Date.now() - 7 * 86_400_000;
  return {
    total: mine.reduce((n, s) => n + s.seconds, 0),
    recent: mine
      .filter((s) => Date.parse(s.started_at) >= week)
      .reduce((n, s) => n + s.seconds, 0),
    count: mine.filter((s) => s.seconds > 0).length,
    last: mine.reduce((l, s) => (s.started_at > l ? s.started_at : l), ""),
  };
}

export function GameProgress({
  user,
  gameId,
  inLibrary,
  sessions,
  playing,
}: {
  user?: string;
  gameId: string;
  inLibrary: boolean;
  sessions: PlaySession[];
  playing: boolean;
}) {
  const [stats, setStats] = useState<GameStats | null>(null),
    [statsError, setStatsError] = useState(""),
    [versions, setVersions] = useState<Snapshot[] | null>(null),
    [cloudError, setCloudError] = useState(""),
    [filter, setFilter] = useState<"all" | "unlocked" | "locked">("all"),
    [open, setOpen] = useState<StatsAchievement | null>(null),
    [reload, setReload] = useState(0),
    [schema, setSchema] = useState<{
      state: "idle" | "loading" | "error";
      message: string;
    }>({
      state: "idle",
      message: "",
    }),
    [schemaTry, setSchemaTry] = useState(0),
    [seeAll, setSeeAll] = useState(false);
  const time = useMemo(
    () => sessionTotals(sessions, gameId),
    [sessions, gameId],
  );
  useEffect(() => {
    setStats(null);
    setStatsError("");
    setFilter("all");
    setOpen(null);
    if (!user || !inLibrary) return;
    let live = true;
    const load = () =>
      native<GameStats>("stats_game", { user, gameId })
        .then((value) => live && (setStats(value), setStatsError("")))
        .catch((e) => live && setStatsError(String(e?.message ?? e)));
    load();
    // Rescan while playing: games write achievement files as they unlock them.
    const timer = playing ? window.setInterval(load, 30_000) : 0;
    return () => {
      live = false;
      if (timer) window.clearInterval(timer);
    };
  }, [user, gameId, inLibrary, playing, reload]);
  // Icons and descriptions come from Noir's server once per game, then stay on this PC.
  const missingDetails =
    !!stats &&
    stats.totalAchievements !== 0 &&
    (stats.achievements.length === 0 ||
      stats.achievements.some((a) => !a.image));
  useEffect(() => {
    if (!user || !inLibrary || !gameId.startsWith("steam:") || !missingDetails)
      return;
    let live = true;
    setSchema({ state: "loading", message: "" });
    fetchAchievementSchema(gameId.slice("steam:".length))
      .then(async (list) => {
        if (!live) return;
        if (!list.length) {
          setSchema({
            state: "error",
            message: "Steam has no achievement list for this game.",
          });
          return;
        }
        await native("stats_schema_set", { user, gameId, schema: list });
        if (!live) return;
        setSchema({ state: "idle", message: "" });
        setReload((n) => n + 1);
      })
      .catch((e) => {
        if (live)
          setSchema({
            state: "error",
            message: String((e as Error)?.message ?? e),
          });
      });
    return () => {
      live = false;
    };
    // Retry when the game changes, the first scan finishes, or the user presses Retry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, gameId, inLibrary, stats === null, schemaTry]);
  useEffect(() => {
    setVersions(null);
    setCloudError("");
    if (!user || !inLibrary) return;
    let live = true;
    listSnapshots(user, gameId)
      .then((value) => live && setVersions(value))
      .catch((e) => live && setCloudError(String(e?.message ?? e)));
    return () => {
      live = false;
    };
  }, [user, gameId, inLibrary, playing]);

  if (!user || !inLibrary) {
    return (
      <section className="panel progress-panel">
        <h3>Your progress</h3>
        <p>
          {user
            ? "Add this game to your library to record playtime, achievements and private cloud saves. Downloading does not require adding it first."
            : "Sign in and add this game to your library to record playtime, achievements and private cloud saves."}
        </p>
      </section>
    );
  }
  const unlocked = stats?.unlockedCount ?? 0;
  const total = stats?.totalAchievements ?? stats?.achievements.length ?? null;
  const list = stats?.achievements ?? [];
  const filtered = list.filter((a) =>
    filter === "all" ? true : filter === "unlocked" ? a.unlocked : !a.unlocked,
  );
  const row = (a: StatsAchievement) => (
    <li key={a.id}>
      <button
        className={a.unlocked ? "hy-ach-row" : "hy-ach-row locked"}
        onClick={() => setOpen(a)}
        aria-label={`Open achievement ${a.name}`}
      >
        <AchievementIcon item={a} size={56} />
        <span className="hy-ach-name">{a.name}</span>
      </button>
    </li>
  );
  return (
    <>
      <Fold title={`Achievements ${unlocked}/${total ?? "?"}`}>
        {statsError ? (
          <p className="form-error">{statsError}</p>
        ) : !stats || schema.state === "loading" ? (
          <p className="ach-note">Loading achievements...</p>
        ) : (
          <>
            {list.length === 0 && (
              <p className="ach-note">
                {schema.state === "error"
                  ? `Could not load the achievement list: ${schema.message}`
                  : total === 0
                    ? "This game has no achievements."
                    : "No achievement list is available for this game."}
              </p>
            )}
            {schema.state === "error" && list.length === 0 && (
              <button
                className="button subtle small"
                onClick={() => setSchemaTry((n) => n + 1)}
              >
                Retry
              </button>
            )}
            <ul className="hy-ach-list">{list.slice(0, 4).map(row)}</ul>
            {list.length > 4 && (
              <button className="hy-see-all" onClick={() => setSeeAll(true)}>
                See all achievements
              </button>
            )}
          </>
        )}
      </Fold>
      <section className="panel progress-panel" aria-label="Your progress">
        <h3>Your progress</h3>
        <div className="progress-section">
          <h4>
            <HardDrive size={14} /> Install
          </h4>
          <p>
            {stats ? statusLabel[stats.status] : "Checking..."}
            {stats?.status === "uninstalled" && stats.uninstalledAt
              ? ` since ${day(stats.uninstalledAt)}`
              : ""}
          </p>
          {stats?.status === "uninstalled" && (
            <small>
              Your playtime, achievements and cloud saves are kept. Reinstall to
              continue where you left off.
            </small>
          )}
        </div>
        <div className="progress-section">
          <h4>
            <Clock3 size={14} /> Playtime
          </h4>
          <dl className="progress-grid">
            <div>
              <dt>Total</dt>
              <dd>{formatDuration(time.total)}</dd>
            </div>
            <div>
              <dt>Last 7 days</dt>
              <dd>{formatDuration(time.recent)}</dd>
            </div>
            <div>
              <dt>Sessions</dt>
              <dd>{time.count}</dd>
            </div>
            <div>
              <dt>Last played</dt>
              <dd>{time.last ? day(time.last) : "Never"}</dd>
            </div>
          </dl>
        </div>
        <div className="progress-section">
          <h4>
            <Cloud size={14} /> Cloud saves
          </h4>
          {cloudError ? (
            <p className="form-error">{cloudError}</p>
          ) : versions === null ? (
            <p>Checking...</p>
          ) : versions.length === 0 ? (
            <p>No cloud backup yet.</p>
          ) : (
            <p>
              {versions.length} version{versions.length === 1 ? "" : "s"} ·
              latest {day(versions[0].created_at)}
            </p>
          )}
        </div>
      </section>
      {seeAll && (
        <Modal
          title={`Achievements ${unlocked}/${total ?? "?"}`}
          onClose={() => setSeeAll(false)}
        >
          <div className="ach-modal-body">
            <div className="achievement-filters" role="tablist">
              {(["all", "unlocked", "locked"] as const).map((value) => (
                <button
                  key={value}
                  className={filter === value ? "filter active" : "filter"}
                  onClick={() => setFilter(value)}
                >
                  {value[0].toUpperCase() + value.slice(1)}
                </button>
              ))}
            </div>
            <ul className="hy-ach-list hy-ach-scroll">{filtered.map(row)}</ul>
          </div>
        </Modal>
      )}
      {open && (
        <Modal title={open.name} onClose={() => setOpen(null)}>
          <div className="achievement-modal ach-modal-body">
            <AchievementIcon item={open} size={112} />
            <p>
              {open.description ||
                (open.unlocked
                  ? "No description is available for this achievement."
                  : "Hidden or undescribed achievement.")}
            </p>
            <dl className="progress-grid">
              <div>
                <dt>Status</dt>
                <dd>{open.unlocked ? "Unlocked" : "Locked"}</dd>
              </div>
              <div>
                <dt>Unlocked on</dt>
                <dd>
                  {open.unlocked && open.unlocked_at
                    ? new Date(open.unlocked_at).toLocaleString()
                    : "-"}
                </dd>
              </div>
              <div>
                <dt>Global rarity</dt>
                <dd>
                  {open.rarity !== null
                    ? `${open.rarity.toFixed(1)}% of players`
                    : "-"}
                </dd>
              </div>
              <div>
                <dt>Detected from</dt>
                <dd>
                  {open.source ? (sourceName[open.source] ?? open.source) : "-"}
                </dd>
              </div>
            </dl>
            <small>ID: {open.id}</small>
          </div>
        </Modal>
      )}
    </>
  );
}
function AchievementIcon({
  item,
  size,
}: {
  item: StatsAchievement;
  size: number;
}) {
  const [failed, setFailed] = useState(false);
  const style = { width: size, height: size };
  if (!item.image || failed)
    return (
      <span className="achievement-icon placeholder" style={style}>
        <Trophy size={size / 2} />
      </span>
    );
  return (
    <img
      className={item.unlocked ? "achievement-icon" : "achievement-icon dim"}
      style={style}
      src={item.image}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}
