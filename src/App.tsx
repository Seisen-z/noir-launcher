import noirGlyph from "./assets/brand/noir-glyph.png";
import { startPeriodicBackups } from "./periodic-backups.mjs";
import {
  backupPlayingSaves,
  restoreSnapshot,
  uploadSnapshot,
  syncGameSaves,
  scanSaves,
  SaveConflict,
  markSavePending,
  retryPendingSaves,
} from "./cloud-sync";
import type { SaveChoice } from "./cloud-sync";
import { DownloadStrip } from "./Downloads";
import { useToastMessage, useToast } from "./Toasts";
import { DownloadSettings } from "./DownloadSettings";
import { ContentSettings, NotificationSettings } from "./SettingsViews";
import { UpdateSettings, UpdateWatcher } from "./Updates";
import {
  ContentContext,
  defaultContent,
  defaultNotifications,
  defaultDevice,
  defaultSystem,
  notificationSound,
} from "./preferences";
import type {
  DeviceSettings,
  ContentPreferences,
  NotificationPreferences,
} from "./preferences";
import { AuthDialog } from "./AuthDialog";
import { Integrations } from "./Integrations";
import { SystemSettings } from "./SystemSettings";
import { emptyExtra, type ExtraFilters } from "./CatalogueFilters";
import { Modal, Art } from "./components";
import {
  CatalogueView,
  GameView,
  SourcesPanel,
  DownloadPreferences,
  DownloadsView,
} from "./HydraViews";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { Session } from "@supabase/supabase-js";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import {
  Search,
  Library as LibraryIcon,
  Compass,
  Cloud,
  Settings,
  Plus,
  Play,
  Heart,
  Clock3,
  RefreshCw,
  LogOut,
  X,
  FolderOpen,
  Download,
  Upload,
  Check,
  Gamepad2,
  ShieldCheck,
  Monitor,
  SlidersHorizontal,
  AlertCircle,
  Trophy,
  Bird,
  Bot,
  Cat,
  Crown,
  Dog,
  Fish,
  Flame,
  Gem,
  Ghost,
  Rabbit,
  Rocket,
  Skull,
  Smile,
  Squirrel,
  Swords,
} from "lucide-react";
import {
  cloud,
  listSnapshots,
  keepAlive,
  fetchAchievementSchema,
  syncLibrary,
  cleanupSaveArchives,
} from "./cloud";
import { desktop, native } from "./native";
import { WindowControls, useAppVersion } from "./WindowControls";
import type { StatsOverview } from "./GameProgress";
import { HydraHome } from "./HydraHome";
import { CloudSaves } from "./CloudSaves";
import { LibraryCard, LibraryToolbar } from "./HydraLibrary";
import {
  CollectionBar,
  CollectionGames,
  ScanResults,
  type ScanResult,
} from "./LibraryExtras";
import { emptyLibrary } from "./types";
import type {
  Catalogue,
  CatalogueGame,
  DownloadJob,
  Game,
  Install,
  Library,
  Snapshot,
  Source,
} from "./types";
type Page =
  | "discover"
  | "catalogue"
  | "game"
  | "downloads"
  | "library"
  | "cloud"
  | "settings";
const stamp = () => new Date().toISOString();
/** Splits "-a \"b c\" -d" into ["-a", "b c", "-d"]. */
const splitArguments = (text: string) =>
  [...text.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);
const joinArguments = (args: string[]) =>
  args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(" ");
const duration = (s: number) =>
  s >= 3600 ? `${(s / 3600).toFixed(1)} h` : `${Math.floor(s / 60)} min`;
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const image = (g: CatalogueGame | Game) =>
  "image" in g ? g.image : g.libraryImageUrl || g.coverImageUrl || "";
/* A random-looking but stable character for each account (picked from its id). */
const CHARACTERS = [
  Ghost, Bot, Skull, Cat, Dog, Rabbit, Bird, Fish, Squirrel, Rocket, Crown,
  Swords, Smile, Gem, Flame,
];
const CHARACTER_COLORS = [
  "#e8a15a", "#6ea8fe", "#7ad19a", "#d98cd9", "#f0707a", "#e0c35a", "#5fd0d0",
  "#9b8cff",
];
function CharacterAvatar({ seed }: { seed: string }) {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const Icon = CHARACTERS[h % CHARACTERS.length];
  const color = CHARACTER_COLORS[(h >>> 8) % CHARACTER_COLORS.length];
  return (
    <span
      className="avatar-character"
      style={{ background: `${color}26`, color }}
      aria-hidden="true"
    >
      <Icon size="62%" strokeWidth={2} />
    </span>
  );
}
function Mark() {
  return (
    <img
      className="noir-mark"
      src={noirGlyph}
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  );
}
export default function App() {
  // Profile picture when the account has one; otherwise Noir's own mark.
  const AccountAvatar = () => {
    const meta = (session?.user.user_metadata ?? {}) as Record<string, unknown>;
    const url = String(meta.avatar_url ?? meta.picture ?? "");
    return url.startsWith("https://") ? (
      <img className="avatar-img" src={url} alt="" draggable={false} />
    ) : (
      <CharacterAvatar seed={session?.user.id ?? ""} />
    );
  };
  const [session, setSession] = useState<Session | null>(null),
    [authReady, setAuthReady] = useState(false);
  const [library, setLibrary] = useState<Library>(emptyLibrary),
    [page, setPage] = useState<Page>("discover");
  const [query, setQuery] = useState(""),
    [catalogue, setCatalogue] = useState<Catalogue>({
      edges: [],
      count: 0,
      cached: false,
    }),
    [cataloguePage, setCataloguePage] = useState(1);
  const [catalogueLoading, setCatalogueLoading] = useState(true),
    [catalogueError, setCatalogueError] = useToastMessage("error");
  const [busy, setBusy] = useState(false),
    [notice, setNotice] = useToastMessage("success"),
    [problem, setProblem] = useToastMessage("error"),
    [syncTime, setSyncTime] = useState("");
  const [authModal, setAuthModal] = useState(false);
  const [selected, setSelected] = useState<Game | null>(null),
    [custom, setCustom] = useState(false),
    [customTitle, setCustomTitle] = useState(""),
    [linked, setLinked] = useState<CatalogueGame | null>(null),
    [matches, setMatches] = useState<CatalogueGame[]>([]),
    [sideFilter, setSideFilter] = useState("");
  const [paths, setPaths] = useState<Install>({
      executable: "",
      save_dir: "",
      arguments: [],
    }),
    [argumentText, setArgumentText] = useState(""),
    [collectionId, setCollectionId] = useState<string | null>(null),
    [editCollection, setEditCollection] = useState<string | null>(null),
    [scan, setScan] = useState<{ folder: string; results: ScanResult[] } | null>(null);
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]),
    [snapshotGame, setSnapshotGame] = useState(""),
    [snapshotLoading, setSnapshotLoading] = useState(false),
    [restore, setRestore] = useState<Snapshot | null>(null),
    [remove, setRemove] = useState<Game | null>(null);
  const [cloudDecision, setCloudDecision] = useState<{
    game: Game;
    launch: boolean;
    conflict?: SaveConflict;
    error: string;
  } | null>(null);
  const [onlyFavorites, setOnlyFavorites] = useState(false),
    [onlyInstalled, setOnlyInstalled] = useState(false),
    [info, setInfo] = useState<{
      deviceId: string;
      dataPath: string;
      version: string;
    } | null>(null);
  const [sources, setSources] = useState<Source[]>([]);
  const [device, setDevice] = useState<DeviceSettings>(defaultDevice);
  const [deviceReady, setDeviceReady] = useState(!desktop);
  const [preferencesUser, setPreferencesUser] = useState<string>();
  const notify = useToast();
  useEffect(() => {
    if (!desktop) return;
    let active = true;
    native<Partial<DeviceSettings>>("settings_get")
      .then((value) => {
        if (active)
          setDevice({
            content: { ...defaultContent, ...value.content },
            notifications: { ...defaultNotifications, ...value.notifications },
            system: { ...defaultSystem, ...value.system },
          });
        if (active) setDeviceReady(true);
      })
      .catch((error) => {
        if (active) setProblem(errorText(error));
      });
    return () => {
      active = false;
    };
  }, []);

  const [genres, setGenres] = useState<string[]>([]);
  const [extra, setExtra] = useState<ExtraFilters>(emptyExtra);
  const [classics, setClassics] = useState(false);
  const [detail, setDetail] = useState<CatalogueGame | null>(null);
  const [detailOrigin, setDetailOrigin] = useState<Page>("catalogue");
  const [settingsTab, setSettingsTab] = useState<
    | "general"
    | "downloads"
    | "notifications"
    | "content"
    | "sources"
    | "account"
    | "integrations"
  >("general");
  const sourceKey = sources
    .filter((s) => s.enabled && s.id)
    .map((s) => s.id)
    .join(",");
  useEffect(() => {
    if (!desktop) return;
    let active = true;
    (async () => {
      try {
        const existing = await native<Source[]>("source_list");
        if (active) setSources(existing);
        const synced = await native<Source[]>("source_sync", { force: false });
        if (active) setSources(synced);
      } catch (e) {
        if (active) setProblem(errorText(e));
      }
    })();
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    document.documentElement.classList.toggle(
      "reduce-motion",
      device.system.reduceMotion,
    );
  }, [device.system.reduceMotion]);
  const user = session?.user.id;
  const content = user
    ? (library.preferences.content ?? device.content)
    : device.content;
  const notifications = user
    ? (library.preferences.notifications ?? device.notifications)
    : device.notifications;
  const notificationRef = useRef(notifications);
  notificationRef.current = notifications;

  const userRef = useRef(user);
  userRef.current = user;
  const libraryRef = useRef(library);
  libraryRef.current = library;
  const snapshotGameRef = useRef(snapshotGame);
  snapshotGameRef.current = snapshotGame;
  const refreshSaveVersions = useCallback(async (id: string, game: string) => {
    if (userRef.current !== id || snapshotGameRef.current !== game) return;
    const versions = await listSnapshots(id, game);
    if (userRef.current === id && snapshotGameRef.current === game)
      setSnapshots(versions);
  }, []);
  const saveProblem = useCallback(
    (id: string, error: unknown, launch = false) => {
      const game = libraryRef.current.games.find((game) => game.id === id);
      if (!game) return;
      const decision = {
        game,
        launch,
        conflict: error instanceof SaveConflict ? error : undefined,
        error: errorText(error),
      };
      if (launch) setCloudDecision(decision);
      else
        notify({
          kind: error instanceof SaveConflict ? "warning" : "error",
          title:
            error instanceof SaveConflict
              ? "Cloud save conflict"
              : "Cloud save sync pending",
          body: `${game.title}: ${errorText(error)}`,
          action: {
            label: "Review saves",
            onClick: () => setCloudDecision(decision),
          },
        });
    },
    [notify],
  );
  const busyRef = useRef(false),
    loadedUser = useRef<string>();
  useEffect(() => {
    const text = customTitle.trim();
    if (!custom || selected || linked || text.length < 2 || !desktop) {
      setMatches([]);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      native<Catalogue>("catalogue", {
        query: text,
        page: 1,
        genres: [],
        classics: false,
      })
        .then((v) => live && setMatches(v.edges.slice(0, 6)))
        .catch(() => live && setMatches([]));
    }, 350);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [custom, selected, linked, customTitle]);
  const clearModal = useCallback(() => {
    if (!busyRef.current) {
      setSelected(null);
      setCustom(false);
    }
  }, []);
  const clearRestore = useCallback(() => {
    if (!busyRef.current) setRestore(null);
  }, []);
  const clearRemove = useCallback(() => {
    if (!busyRef.current) setRemove(null);
  }, []);
  const apply = useCallback((v: Library) => {
    libraryRef.current = v;
    setLibrary(v);
  }, []);
  const operation = useCallback(async (task: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setProblem("");
    setNotice("");
    try {
      await task();
    } catch (e) {
      setProblem(errorText(e));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, []);
  const sync = useCallback(
    async (id: string) => {
      const local = await native<Library>("library", { user: id });
      const result = await syncLibrary(id, local);
      if (userRef.current === id) {
        apply(result);
        setSyncTime(
          new Date().toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          }),
        );
      }
    },
    [apply],
  );
  const persist = async (value: Library) => {
    if (!user) throw new Error("Sign in to save your library.");
    const saved = await native<Library>("save_library", {
      user,
      library: value,
    });
    if (userRef.current !== user) return;
    apply(saved);
    try {
      await sync(user);
    } catch (e) {
      setProblem(`Saved on this PC. ${errorText(e)}`);
    }
  };
  const changeContent = (value: ContentPreferences) =>
    operation(async () => {
      if (user)
        await persist({
          ...libraryRef.current,
          preferences: {
            ...libraryRef.current.preferences,
            content: value,
            updated_at: stamp(),
          },
        });
      else {
        const previous = device;
        const next = { ...device, content: value };
        setDevice(next);
        try {
          await native<DeviceSettings>("settings_update", { settings: next });
        } catch (error) {
          setDevice(previous);
          throw error;
        }
      }
    });
  const changeNotifications = (value: NotificationPreferences) =>
    operation(async () => {
      if (user)
        await persist({
          ...libraryRef.current,
          preferences: {
            ...libraryRef.current.preferences,
            notifications: value,
            updated_at: stamp(),
          },
        });
      else {
        const previous = device;
        const next = { ...device, notifications: value };
        setDevice(next);
        try {
          await native<DeviceSettings>("settings_update", { settings: next });
        } catch (error) {
          setDevice(previous);
          throw error;
        }
      }
    });
  const deliverNotification = useCallback(
    async (value: { kind?: string; title: string; body: string }) => {
      const prefs = notificationRef.current;
      if (
        (value.kind === "download_complete" && !prefs.downloadComplete) ||
        (value.kind === "game_ready" && !prefs.gameReady) ||
        (value.kind === "new_release" && !prefs.newRelease)
      )
        return "Notification disabled.";
      notify({
        kind:
          value.kind === "game_ready" && /attention/i.test(value.title)
            ? "warning"
            : value.kind === "new_release"
              ? "info"
              : "success",
        title: value.title,
        body: value.body,
        action:
          value.kind === "download_complete" || value.kind === "game_ready"
            ? { label: "View downloads", onClick: () => setPage("downloads") }
            : undefined,
      });
      void notificationSound(prefs.volume).catch(() => {});
      if (prefs.desktop) {
        try {
          await native("settings_notify", {
            title: value.title,
            body: value.body,
          });
        } catch (error) {
          return `Notification shown in Noir. Windows notification could not be sent: ${errorText(error)}`;
        }
      }
      return "Test notification shown.";
    },
    [notify],
  );
  const preferencesReady = deviceReady && (!user || preferencesUser === user);
  const skipFilterWrite = useRef(true);
  const filterOwner = useRef<string>();
  useEffect(() => {
    if (!authReady || !preferencesReady) return;
    const key = `panther-filters-${user || "guest"}`;
    if (filterOwner.current === key) {
      if (!content.rememberFilters) localStorage.removeItem(key);
      return;
    }
    filterOwner.current = key;
    skipFilterWrite.current = true;
    try {
      const saved = content.rememberFilters
        ? JSON.parse(localStorage.getItem(key) || "null")
        : null;
      setQuery(typeof saved?.query === "string" ? saved.query : "");
      setOnlyFavorites(saved?.favorites === true);
      setOnlyInstalled(saved?.installed === true);
      setGenres(
        Array.isArray(saved?.genres)
          ? saved.genres
              .filter((g: unknown) => typeof g === "string")
              .slice(0, 50)
          : [],
      );
      setClassics(saved?.classics === true);
      if (!content.rememberFilters) localStorage.removeItem(key);
    } catch {
      localStorage.removeItem(key);
    }
  }, [content.rememberFilters, user, authReady, preferencesReady]);
  useEffect(() => {
    if (!authReady || !preferencesReady || !content.rememberFilters) return;
    if (skipFilterWrite.current) {
      skipFilterWrite.current = false;
      return;
    }
    try {
      localStorage.setItem(
        `panther-filters-${user || "guest"}`,
        JSON.stringify({
          query,
          favorites: onlyFavorites,
          installed: onlyInstalled,
          genres,
          classics,
        }),
      );
    } catch {
      /* A full browser cache does not prevent using the current filters. */
    }
  }, [
    query,
    onlyFavorites,
    onlyInstalled,
    genres,
    classics,
    content.rememberFilters,
    preferencesReady,
    user,
    authReady,
  ]);
  useEffect(() => {
    let live = true;
    cloud.auth
      .getSession()
      .then(({ data, error }) => {
        if (live) {
          if (error) setProblem(error.message);
          setSession(data.session);
          setAuthReady(true);
        }
      })
      .catch((e) => {
        if (live) {
          setProblem(errorText(e));
          setAuthReady(true);
        }
      });
    const { data } = cloud.auth.onAuthStateChange((_event, value) => {
      if (live) {
        userRef.current = value?.user.id;
        setSession(value);
        setAuthReady(true);
      }
    });
    if (desktop)
      native<typeof info>("info")
        .then(setInfo)
        .catch((e) => setProblem(errorText(e)));
    return () => {
      live = false;
      data.subscription.unsubscribe();
    };
  }, []);
  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      loadedUser.current = undefined;
      apply(emptyLibrary());
      setSyncTime("");
      return;
    }
    if (loadedUser.current === user || busy) return;
    loadedUser.current = user;
    const id = user;
    operation(async () => {
      const local = await native<Library>("library", { user: id });
      if (userRef.current !== id) return;
      apply(local);
      setPreferencesUser(id);
      if (
        ["discover", "library", "cloud"].includes(local.preferences.start_page)
      )
        setPage(local.preferences.start_page as Page);
      await sync(id);
      const savedStores = libraryRef.current.preferences.integrations;
      if (savedStores?.length)
        await native("integration_restore", {
          user: id,
          connections: savedStores,
        }).catch(() => {});
      await retryPendingSaves(id, libraryRef.current, saveProblem);
      await cleanupSaveArchives(id).catch(() => {});
    });
  }, [user, authReady, busy, apply, operation, sync, saveProblem]);
  useEffect(() => {
    let active = true;
    setCatalogueLoading(true);
    setCatalogueError("");
    const timer = setTimeout(() => {
      native<Catalogue>("catalogue", {
        query,
        page: cataloguePage,
        genres,
        tags: extra.tags,
        developers: extra.developers,
        publishers: extra.publishers,
        sources: extra.sources,
        years: extra.years,
        classics,
      })
        .then((v) => {
          if (!active) return;
          setCatalogue(v);
        })
        .catch((e) => {
          if (active) {
            setCatalogueError(errorText(e));
            setCatalogue({ edges: [], count: 0, cached: false });
          }
        })
        .finally(() => {
          if (active) setCatalogueLoading(false);
        });
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    query,
    cataloguePage,
    genres,
    extra.tags,
    extra.developers,
    extra.publishers,
    extra.sources,
    extra.years,
    sourceKey,
    classics,
  ]);
  useEffect(() => {
    if (!desktop) return;
    const handlers = [
      listen<{
        user: string;
        library: Library;
        ended: boolean;
        endedGames?: string[];
        autoPrepared?: boolean;
      }>("panther-library", (e) => {
        if (e.payload.user === userRef.current) {
          const ended =
            e.payload.endedGames ||
            libraryRef.current.active
              .filter(
                (game) =>
                  !e.payload.library.active.some(
                    (current) => current.game_id === game.game_id,
                  ),
              )
              .map((game) => game.game_id);
          apply(e.payload.library);
          for (const id of ended)
            if (e.payload.library.installs[id]?.auto_cloud !== false) {
              void syncGameSaves(e.payload.user, id)
                .then(async (result) => {
                  await refreshSaveVersions(e.payload.user, id);
                  if (
                    userRef.current === e.payload.user &&
                    result.action === "upload"
                  )
                    notify({
                      kind: "success",
                      title: "Game progress backed up",
                      body:
                        e.payload.library.games.find((game) => game.id === id)
                          ?.title || id,
                    });
                })
                .catch((error) => {
                  if (userRef.current === e.payload.user)
                    saveProblem(id, error);
                });
            }
          if ((e.payload.ended || e.payload.autoPrepared) && !busyRef.current)
            operation(() => sync(e.payload.user));
        }
      }),
      listen<{ user?: string; kind: string; title: string; body: string }>(
        "panther-notification",
        (event) => {
          if (event.payload.user && event.payload.user !== userRef.current)
            return;
          void deliverNotification(event.payload);
        },
      ),
      listen<string>("panther-error", (e) => setProblem(e.payload)),
    ];
    return () => {
      for (const promise of handlers)
        promise.then((fn) => fn()).catch(() => {});
    };
  }, [
    apply,
    operation,
    sync,
    deliverNotification,
    saveProblem,
    notify,
    refreshSaveVersions,
  ]);
  useEffect(() => {
    if (!user || !desktop) return;
    const id = user;
    const online = () => {
      if (!busyRef.current)
        operation(async () => {
          await sync(id);
          await retryPendingSaves(id, libraryRef.current, saveProblem);
          await cleanupSaveArchives(id).catch(() => {});
        });
    };
    const timer = setInterval(() => {
      if (navigator.onLine) online();
    }, 60000);
    window.addEventListener("online", online);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", online);
    };
  }, [user, operation, sync, saveProblem]);
  useEffect(() => {
    if (!user || !desktop) return;
    const id = user;
    return startPeriodicBackups({
      running: async () => {
        const playing = await native<string[]>("save_running", { user: id });
        return userRef.current === id
          ? playing.filter(
              (game) => libraryRef.current.installs[game]?.auto_cloud !== false,
            )
          : [];
      },
      backup: async (game: string) => {
        if (
          userRef.current !== id ||
          libraryRef.current.installs[game]?.auto_cloud === false
        )
          return;
        return backupPlayingSaves(id, game);
      },
      onSaved: async (game: string) => {
        await refreshSaveVersions(id, game);
        if (userRef.current === id)
          notify({
            kind: "success",
            title: "Automatic game backup saved",
            body: `${libraryRef.current.games.find((value) => value.id === game)?.title || game} - keeping the newest 2 saves.`,
          });
      },
      onError: (game: string | null, error: unknown) => {
        if (userRef.current !== id) return;
        if (String(error).includes("SAVE_LOCAL_CHANGED"))
          notify({
            kind: "warning",
            title: "Backup delayed while saves are changing",
            body: "Noir will try again at the next five-minute backup or when the game closes.",
          });
        else if (game) saveProblem(game, error);
        else
          notify({
            kind: "error",
            title: "Automatic backup check failed",
            body: errorText(error),
          });
      },
    });
  }, [user, notify, saveProblem, refreshSaveVersions]);
  useEffect(() => {
    if (!user || !snapshotGame) {
      setSnapshots([]);
      return;
    }
    let active = true;
    setSnapshotLoading(true);
    setSnapshots([]);
    listSnapshots(user, snapshotGame)
      .then((v) => {
        if (active) setSnapshots(v);
      })
      .catch((e) => {
        if (active) setProblem(errorText(e));
      })
      .finally(() => {
        if (active) setSnapshotLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user, snapshotGame]);
  useEffect(() => {
    // Errors are ignored: a failed ping only means the next one will retry.
    const ping = () => void keepAlive().catch(() => undefined);
    ping();
    const timer = window.setInterval(ping, 6 * 60 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);
  const [overview, setOverview] = useState<StatsOverview>({});
  useEffect(() => {
    if (!user || page !== "library") {
      setOverview({});
      return;
    }
    let live = true;
    native<StatsOverview>("stats_overview", { user })
      .then((value) => live && setOverview(value))
      .catch(() => live && setOverview({}));
    return () => {
      live = false;
    };
  }, [user, page, library.games, library.active.length]);
  // Fill in achievement totals for library cards once per game (server caches each game).
  const totalsTried = useRef(new Set<string>());
  useEffect(() => {
    if (!user || page !== "library") return;
    const todo = library.games.filter(
      (g) =>
        g.shop === "steam" &&
        !g.deleted &&
        overview[g.id] &&
        overview[g.id].total == null &&
        !totalsTried.current.has(`${user}:${g.id}`),
    );
    if (!todo.length) return;
    let live = true;
    (async () => {
      for (const g of todo) {
        if (!live) return;
        totalsTried.current.add(`${user}:${g.id}`);
        try {
          const schema = await fetchAchievementSchema(g.object_id);
          if (schema.length)
            await native("stats_schema_set", { user, gameId: g.id, schema });
        } catch {
          /* offline or server unavailable: try again next session */
        }
      }
      if (live)
        native<StatsOverview>("stats_overview", { user })
          .then((value) => live && setOverview(value))
          .catch(() => undefined);
    })();
    return () => {
      live = false;
    };
  }, [user, page, library.games, overview]);
  const games = library.games.filter((g) => !g.deleted);
  const seconds = (id: string) =>
    library.sessions
      .filter((s) => s.game_id === id)
      .reduce((n, s) => n + s.seconds, 0);
  const latest = (id: string) =>
    library.sessions
      .filter((s) => s.game_id === id)
      .reduce((last, s) => (s.started_at > last ? s.started_at : last), "");
  const totalSeconds = library.sessions.reduce((n, s) => n + s.seconds, 0);
  const history = library.games
    .filter(
      (g) =>
        (g.deleted || overview[g.id]?.status === "uninstalled") &&
        (seconds(g.id) > 0 || (overview[g.id]?.unlocked ?? 0) > 0),
    )
    .sort((a, b) => latest(b.id).localeCompare(latest(a.id)));
  const featured =
    page === "library" && games.length
      ? (games.find((g) => g.favorite) ?? games[0])
      : catalogue.edges[0];
  const featuredId = featured
    ? "object_id" in featured
      ? featured.id
      : `${featured.shop}:${featured.objectId}`
    : "";
  const isMember = (id: string) => games.some((g) => g.id === id);
  const askAccount = () => {
    setAuthModal(true);
  };
  const add = (source: CatalogueGame) => {
    if (!user) {
      askAccount();
      return;
    }
    operation(async () => {
      const id = `${source.shop}:${source.objectId}`;
      if (isMember(id)) {
        setPage("library");
        return;
      }
      const game: Game = {
        id,
        shop: source.shop,
        object_id: source.objectId,
        title: source.title,
        image: image(source),
        favorite: false,
        deleted: false,
        updated_at: stamp(),
      };
      await persist({
        ...libraryRef.current,
        games: [...libraryRef.current.games.filter((g) => g.id !== id), game],
      });
      setNotice(`${source.title} added to your library.`);
    });
  };
  const launchNow = async (game: Game, offline = false) => {
    if (!user || userRef.current !== user)
      throw Error("Sign in again before launching.");
    if (libraryRef.current.installs[game.id]?.auto_cloud !== false)
      await markSavePending(user, game.id);
    apply(await native<Library>("launch", { user, gameId: game.id }));
    setNotice(
      offline
        ? `${game.title} launched offline. Save changes will sync when the connection returns.`
        : `${game.title} launched. Playtime is being recorded.`,
    );
  };
  const launch = (game: Game) => {
    if (!user) return;
    if (!library.installs[game.id]?.executable) {
      setNotice("Install this game first. Noir detects it automatically.");
      return;
    }
    operation(async () => {
      if (libraryRef.current.installs[game.id]?.auto_cloud !== false) {
        try {
          const result = await syncGameSaves(user, game.id);
          if (!result.preview.supported)
            notify({
              kind: "warning",
              title: "Automatic saves need a location",
              body: `${game.title}: choose a manual save folder in Cloud saves to protect your progress.`,
            });
          else if (result.action === "restore")
            notify({
              kind: "success",
              title: "Cloud progress restored",
              body: game.title,
            });
        } catch (error) {
          saveProblem(game.id, error, true);
          return;
        }
      }
      await launchNow(game);
    });
  };
  const resolveCloud = (choice?: SaveChoice | "offline") => {
    const decision = cloudDecision;
    if (!user || !decision) return;
    operation(async () => {
      try {
        if (choice !== "offline")
          await syncGameSaves(
            user,
            decision.game.id,
            choice,
            decision.conflict?.remote.id,
          );
        setCloudDecision(null);
        if (decision.launch)
          await launchNow(decision.game, choice === "offline");
        else setNotice("Cloud saves synchronized.");
      } catch (error) {
        setCloudDecision({
          ...decision,
          conflict: error instanceof SaveConflict ? error : undefined,
          error: errorText(error),
        });
      }
    });
  };
  const choose = async (field: "executable" | "save_dir") => {
    try {
      const value = await open({
        directory: field === "save_dir",
        multiple: false,
        title:
          field === "save_dir"
            ? "Choose a dedicated game-save folder"
            : "Choose the game executable",
        filters:
          field === "executable"
            ? [{ name: "Game executable", extensions: ["exe"] }]
            : undefined,
      });
      if (typeof value === "string") {
        setPaths((p) => ({ ...p, [field]: value }));
        if (field === "executable" && custom && !customTitle.trim()) {
          const base = value.split(/[\\/]/).pop() ?? "";
          setCustomTitle(
            base
              .replace(/\.exe$/i, "")
              .replace(/[_-]+/g, " ")
              .replace(/([a-z])([A-Z])/g, "$1 $2")
              .trim(),
          );
        }
      }
    } catch (e) {
      setProblem(errorText(e));
    }
  };
  const submitPaths = (e: FormEvent) => {
    e.preventDefault();
    operation(async () => {
      if (!user) return;
      const args = splitArguments(argumentText);
      let game = selected;
      if (custom && !selected) {
        if (!customTitle.trim()) throw new Error("Enter a game title.");
        const object_id = linked ? linked.objectId : crypto.randomUUID();
        const shop = linked ? linked.shop : "custom";
        game = {
          id: `${shop}:${object_id}`,
          shop,
          object_id,
          title: linked ? linked.title : customTitle.trim(),
          image: linked ? image(linked) : "",
          favorite: false,
          deleted: false,
          updated_at: stamp(),
        };
      }
      if (!game) throw new Error("Select a game.");
      apply(
        await native<Library>("install", {
          user,
          gameId: game.id,
          install: { ...paths, arguments: args },
          game: custom && !selected ? game : null,
        }),
      );
      if (custom) {
        try {
          await sync(user);
        } catch (e) {
          setProblem(`Saved on this PC. ${errorText(e)}`);
        }
      }
      setSelected(null);
      setCustom(false);
      setNotice("Game paths saved for this PC.");
    });
  };
  /** Point a library game at an install that already exists on this PC. */
  const locate = (g: Game) => {
    if (!user) {
      askAccount();
      return;
    }
    const current = libraryRef.current.installs[g.id];
    setLinked(null);
    setMatches([]);
    setCustomTitle(g.title);
    setPaths({
      executable: current?.executable ?? "",
      save_dir: current?.save_dir ?? "",
      save_dirs: current?.save_dirs,
      arguments: current?.arguments ?? [],
    });
    setArgumentText(joinArguments(current?.arguments ?? []));
    setSelected(g);
    setCustom(true);
  };
  const pickLocation = async (game: Game, folder: boolean) => {
    let value: string | string[] | null;
    try {
      value = await open({
        directory: folder,
        multiple: false,
        title: folder ? "Choose the game's folder" : "Choose the game executable",
        filters: folder ? undefined : [{ name: "Game executable", extensions: ["exe"] }],
      });
    } catch (e) {
      setProblem(errorText(e));
      return;
    }
    if (typeof value !== "string" || !user) return;
    operation(async () => {
      apply(
        await native<Library>("locate", {
          user,
          gameId: game.id,
          path: value,
        }),
      );
      setSelected(null);
      setCustom(false);
      setNotice(`${game.title} found. Press Play to start tracking it.`);
    });
  };
  const openGame = (game: CatalogueGame) => {
    if (page !== "game") setDetailOrigin(page);
    setDetail(game);
    setPage("game");
  };
  const openLibraryGame = (game: Game) =>
    openGame({
      shop: game.shop,
      objectId: game.object_id,
      title: game.title,
      libraryImageUrl: game.image,
    });
  const openDownloadGame = (job: DownloadJob) => {
    const game = libraryRef.current.games.find(
      (g) => g.id === job.gameId && !g.deleted,
    );
    if (game) return openLibraryGame(game);
    const separator = job.gameId.indexOf(":");
    if (separator < 1) {
      setProblem("This download has no game identity to open.");
      return;
    }
    openGame({
      shop: job.gameId.slice(0, separator),
      objectId: job.gameId.slice(separator + 1),
      title: job.title,
      libraryImageUrl: job.image || job.preparation?.image,
    });
  };
  const collections = library.preferences.collections ?? [];
  const saveCollections = (next: NonNullable<Library["preferences"]["collections"]>) =>
    operation(() =>
      persist({
        ...libraryRef.current,
        preferences: {
          ...libraryRef.current.preferences,
          collections: next,
          updated_at: stamp(),
        },
      }),
    );
  const scanFolder = async () => {
    if (!user) {
      askAccount();
      return;
    }
    try {
      const folder = await open({
        directory: true,
        multiple: false,
        title: "Choose the folder that contains your games",
      });
      if (typeof folder !== "string") return;
      await operation(async () => {
        const results = await native<ScanResult[]>("scan_folder", { user, path: folder });
        setScan({ folder, results });
      });
    } catch (e) {
      setProblem(errorText(e));
    }
  };
  const addScanned = (items: ScanResult[]) =>
    operation(async () => {
      if (!user) return;
      const key = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, "");
      let latest: Library | null = null;
      let linkedCount = 0;
      for (const item of items) {
        // Link to the catalogue when the title matches, so the game gets its artwork, page and stats.
        let match: CatalogueGame | undefined;
        try {
          const found = await native<Catalogue>("catalogue", {
            query: item.title,
            page: 1,
            genres: [],
          });
          const wanted = key(item.title);
          match = found.edges.find((g) => key(g.title) === wanted);
        } catch {
          match = undefined;
        }
        const shop = match ? match.shop : "custom";
        const object_id = match ? match.objectId : crypto.randomUUID();
        const id = `${shop}:${object_id}`;
        if (match) linkedCount += 1;
        latest = await native<Library>("install", {
          user,
          gameId: id,
          install: { executable: item.executable, save_dir: "", arguments: [] },
          game: {
            id,
            shop,
            object_id,
            title: match ? match.title : item.title.replace(/[_-]+/g, " ").trim(),
            image: match ? image(match) : "",
            favorite: false,
            deleted: false,
            updated_at: stamp(),
          },
        });
      }
      if (latest) apply(latest);
      try {
        await sync(user);
      } catch (e) {
        setProblem(`Saved on this PC. ${errorText(e)}`);
      }
      setScan(null);
      setNotice(
        `Added ${items.length} ${items.length === 1 ? "game" : "games"}; ${linkedCount} matched the catalogue with artwork and details.`,
      );
    });
  const visibleGames = games
    .filter(
      (g) =>
        (!onlyFavorites || g.favorite) &&
        (!collectionId ||
          !!collections
            .find((c) => c.id === collectionId)
            ?.game_ids.includes(g.id)) &&
        (!onlyInstalled || !!library.installs[g.id]?.executable) &&
        g.title.toLowerCase().includes(query.toLowerCase()),
    )
    .sort((a, b) =>
      library.preferences.sort === "title"
        ? a.title.localeCompare(b.title)
        : library.preferences.sort === "playtime"
          ? seconds(b.id) - seconds(a.id)
          : latest(b.id).localeCompare(latest(a.id)) ||
            b.updated_at.localeCompare(a.updated_at),
    );
  const appVersion = useAppVersion();
  const active = library.active.map((g) => g.game_id),
    saveGames = games,
    accountName = session?.user.email?.split("@")[0] ?? "Your space";
  return (
    <ContentContext.Provider value={content}>
      <div className="app-shell hydra-layout">
        <aside className="sidebar">
          <a
            className="brand"
            href="#"
            onClick={(e) => {
              e.preventDefault();
              setPage("discover");
            }}
          >
            <div className="brand-mark">
              <Mark />
            </div>
            <div>
              Noir
              {appVersion && (
                <span className="brand-version">v{appVersion}</span>
              )}
            </div>
          </a>
          <div className="nav-label">WORKSPACE</div>
          <nav>
            {(
              [
                { id: "discover", label: "Home", icon: Compass },
                { id: "catalogue", label: "Catalogue", icon: Search },
                { id: "downloads", label: "Downloads", icon: Download },
                { id: "library", label: "Library", icon: LibraryIcon },
                { id: "cloud", label: "Cloud saves", icon: Cloud },
                { id: "settings", label: "Settings", icon: Settings },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                aria-label={item.label}
                className={page === item.id ? "nav-item selected" : "nav-item"}
                onClick={() => {
                  setPage(item.id);
                  setQuery("");
                  setCataloguePage(1);
                }}
              >
                <item.icon size={19} />
                {item.label}
                {item.id === "library" && (
                  <span className="nav-count">{games.length}</span>
                )}
              </button>
            ))}
          </nav>
          <div className="sidebar-line" />
          <div className="side-library">
            <div className="side-library__head">
              <span>Library</span>
              <small>{games.length}</small>
            </div>
            <label className="sidebar-filter">
              <Search size={15} />
              <input
                value={sideFilter}
                onChange={(e) => setSideFilter(e.target.value)}
                placeholder="Filter library"
                aria-label="Filter library"
              />
            </label>
            <div className="sidebar-recent">
              {[...games]
                .filter((g) =>
                  g.title
                    .toLowerCase()
                    .includes(sideFilter.trim().toLowerCase()),
                )
                .sort(
                  (a, b) =>
                    Number(active.includes(b.id)) -
                      Number(active.includes(a.id)) ||
                    a.title.localeCompare(b.title),
                )
                .map((g) => {
                  const playing = active.includes(g.id);
                  const installed = !!library.installs[g.id]?.executable;
                  const current =
                    page === "game" &&
                    detail &&
                    g.id === `${detail.shop}:${detail.objectId}`;
                  return (
                    <div
                      className={
                        (current ? "sidebar-game current" : "sidebar-game") +
                        (playing ? " is-playing" : "")
                      }
                      key={g.id}
                    >
                      <button
                        className="sidebar-game-page"
                        aria-label={`Open ${g.title} game page`}
                        onClick={() => openLibraryGame(g)}
                      >
                        <span className="mini-art">
                          <Art src={g.image} title={g.title} portrait />
                        </span>
                        <span className="side-game__text">
                          <span className="side-game__title">{g.title}</span>
                          <small
                            className={
                              playing
                                ? "side-game__state playing"
                                : "side-game__state"
                            }
                          >
                            {playing ? (
                              <>
                                <i className="live-dot" />
                                Playing
                              </>
                            ) : installed
                                ? "Installed"
                                : "Not installed"}
                          </small>
                        </span>
                      </button>
                      {installed && (
                        <button
                          className="sidebar-game-play"
                          disabled={busy || playing}
                          aria-label={`${playing ? "Playing" : "Play"} ${g.title}`}
                          title={
                            playing ? "Already playing" : `Play ${g.title}`
                          }
                          onClick={() => launch(g)}
                        >
                          <Play size={13} fill="currentColor" />
                        </button>
                      )}
                    </div>
                  );
                })}
              {!games.length && <p>Games you add or download appear here.</p>}
              {!!games.length &&
                !games.some((g) =>
                  g.title
                    .toLowerCase()
                    .includes(sideFilter.trim().toLowerCase()),
                ) && <p>No games match "{sideFilter}".</p>}
            </div>
          </div>
          <div className="sidebar-bottom">
            <div className="private-card">
              <ShieldCheck size={19} />
              <div>
                Your games. Your cloud.<span>Private by design.</span>
              </div>
            </div>

            <button
              className="account"
              onClick={() => (user ? setPage("settings") : askAccount())}
            >
              <span className="avatar">
                {user ? <AccountAvatar /> : <Gamepad2 size={20} />}
              </span>
              <span>
                {user ? accountName : "Make it yours"}
                <small>
                  {user ? "Personal account" : "Sign in to sync your games"}
                </small>
              </span>
              <span className="account-indicator">
                {user ? <Check size={14} /> : <Plus size={16} />}
              </span>
            </button>
          </div>
        </aside>
        <main>
          <header className="topbar" data-tauri-drag-region>
            <div className="breadcrumb" hidden>
              Your workspace <span>/</span>
              <strong>
                {
                  {
                    discover: "Home",
                    catalogue: "Catalogue",
                    game: detail?.title ?? "Game",
                    downloads: "Downloads",
                    library: "My library",
                    cloud: "Cloud saves",
                    settings: "Settings",
                  }[page]
                }
              </strong>
            </div>
            <label className="global-search">
              <Search size={15} />
              <input
                aria-label="Search catalogue"
                placeholder="Search games"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setCataloguePage(1);
                  setPage("catalogue");
                }}
              />
              {query && (
                <button
                  aria-label="Clear catalogue search"
                  onClick={() => setQuery("")}
                >
                  <X size={14} />
                </button>
              )}
            </label>
            <div className="topbar-right" data-tauri-drag-region>
              <span className="connection">
                <Cloud size={15} />
                {busy
                  ? "Working..."
                  : syncTime
                    ? `Synced ${syncTime}`
                    : user
                      ? "Stored on this PC"
                      : "Cloud ready when you are"}
              </span>
              {user ? (
                <button
                  className="icon-button"
                  disabled={busy}
                  title="Sync library, settings, and playtime"
                  aria-label="Sync now"
                  onClick={() =>
                    operation(async () => {
                      await sync(user);
                      setNotice("Library, settings, and playtime synced.");
                    })
                  }
                >
                  <RefreshCw size={17} className={busy ? "spin" : ""} />
                </button>
              ) : (
                <button className="button small subtle" onClick={askAccount}>
                  Sign in
                </button>
              )}
            </div>
            <WindowControls />
          </header>
          <div
            className="content"
            key={
              page === "game" && detail
                ? `game:${detail.shop}:${detail.objectId}`
                : page
            }
          >
            {!desktop && (
              <div className="banner">
                <Monitor size={18} />
                Desktop preview - run Noir to connect your catalogue and
                games.
              </div>
            )}

            {page === "discover" && (
              <HydraHome
                sourceKey={sourceKey}
                onGame={openGame}
                onSearch={() => setPage("catalogue")}
              />
            )}
            {page === "catalogue" && (
              <CatalogueView
                mode="catalogue"
                data={catalogue}
                loading={catalogueLoading}
                error={catalogueError}
                page={cataloguePage}
                classics={classics}
                onClassics={(value) => {
                  setClassics(value);
                  setGenres([]);
                  setCataloguePage(1);
                }}
                genres={genres}
                onGenres={(value) => {
                  setGenres(value);
                  setCataloguePage(1);
                }}
                extra={extra}
                onExtra={(value) => {
                  setExtra(value);
                  setCataloguePage(1);
                }}
                sources={sources}
                onPage={setCataloguePage}
                onGame={openGame}
                onLibrary={() => setPage("library")}
              />
            )}
            {page === "game" && detail && (
              <GameView
                key={`${detail.shop}:${detail.objectId}`}
                game={detail}
                onPlay={(() => {
                  const game = games.find(
                    (g) => g.id === `${detail.shop}:${detail.objectId}`,
                  );
                  return game ? () => launch(game) : undefined;
                })()}
                installed={
                  !!library.installs[`${detail.shop}:${detail.objectId}`]
                    ?.executable
                }
                playing={active.includes(`${detail.shop}:${detail.objectId}`)}
                playPending={busy}
                sessions={library.sessions}
                tracked={library.games.some(
                  (g) => g.id === `${detail.shop}:${detail.objectId}`,
                )}
                user={user}
                sources={sources}
                member={isMember(`${detail.shop}:${detail.objectId}`)}
                onOpenGame={openGame}
                onAdd={() => add(detail)}
                onLocate={() => {
                  const g = games.find(
                    (x) => x.id === `${detail.shop}:${detail.objectId}`,
                  );
                  if (g) locate(g);
                }}
                onRemove={() => {
                  const g = games.find(
                    (x) => x.id === `${detail.shop}:${detail.objectId}`,
                  );
                  if (g) setRemove(g);
                }}
                onStarted={() => {
                  if (user && !isMember(`${detail.shop}:${detail.objectId}`))
                    add(detail);
                  setPage("downloads");
                }}
                onSources={() => {
                  setSettingsTab("sources");
                  setPage("settings");
                }}
                onBack={() => setPage(detailOrigin)}
              />
            )}
            {page === "downloads" && (
              <DownloadsView
                onOpen={openDownloadGame}
                isPlaying={(id) => active.includes(id)}
                playPending={busy}
                onPlay={(id) => {
                  const game = libraryRef.current.games.find(
                    (g) => g.id === id && !g.deleted,
                  );
                  if (game) launch(game);
                  else askAccount();
                }}
                onSettings={() => {
                  setSettingsTab("downloads");
                  setPage("settings");
                }}
                onConnect={(id) => {
                  const game = games.find((g) => g.id === id);
                  if (game) {
                    setPage("library");
                    setNotice("Noir detects installed games automatically.");
                  } else if (!user) askAccount();
                  else {
                    setPage("library");
                    setNotice(
                      "Add the game to your library, then choose its installed executable.",
                    );
                  }
                }}
              />
            )}
            {page === "library" && (
              <section className="library__content">
                <LibraryToolbar
                  installedOnly={onlyInstalled}
                  favoritesOnly={onlyFavorites}
                  sort={library.preferences.sort}
                  busy={busy}
                  canSort={!!user}
                  onInstalledOnly={setOnlyInstalled}
                  onFavoritesOnly={setOnlyFavorites}
                  onSort={(value) =>
                    operation(() =>
                      persist({
                        ...libraryRef.current,
                        preferences: {
                          ...libraryRef.current.preferences,
                          sort: value,
                          updated_at: stamp(),
                        },
                      }),
                    )
                  }
                  onAdd={() => {
                    if (!user) {
                      askAccount();
                      return;
                    }
                    setCustomTitle("");
                    setLinked(null);
                    setMatches([]);
                    setPaths({ executable: "", save_dir: "", arguments: [] });
                    setArgumentText("");
                    setCustom(true);
                  }}
                />
                <CollectionBar
                  collections={collections}
                  selected={collectionId}
                  busy={busy}
                  onSelect={setCollectionId}
                  onCreate={(name) => {
                    const id = crypto.randomUUID();
                    saveCollections([...collections, { id, name, game_ids: [] }]);
                    setCollectionId(id);
                    setEditCollection(id);
                  }}
                  onDelete={(id) => {
                    saveCollections(collections.filter((c) => c.id !== id));
                    setCollectionId(null);
                  }}
                  onEdit={setEditCollection}
                  onScan={scanFolder}
                />
                {visibleGames.length ? (
                  <div className="library__games-scroll">
                    <div className="library__grid">
                      {visibleGames.map((g, index) => (
                        <LibraryCard
                          key={g.id}
                          game={g}
                          index={index}
                          busy={busy}
                          installed={!!library.installs[g.id]?.executable}
                          playing={active.includes(g.id)}
                          seconds={seconds(g.id)}
                          showPlaytime={!content.hidePlaytime}
                          stats={overview[g.id]}
                          onOpen={() => openLibraryGame(g)}
                          onPlay={() => launch(g)}
                          onRemove={() => setRemove(g)}
                          onFavorite={() =>
                            operation(() =>
                              persist({
                                ...libraryRef.current,
                                games: libraryRef.current.games.map((item) =>
                                  item.id === g.id
                                    ? {
                                        ...item,
                                        favorite: !item.favorite,
                                        updated_at: stamp(),
                                      }
                                    : item,
                                ),
                              }),
                            )
                          }
                        />
                      ))}
                    </div>
                    {history.length > 0 && (
                      <section
                        className="history-section"
                        aria-label="Previously played"
                      >
                        <h2>Previously played</h2>
                        <p>
                          Uninstalled or removed games keep their playtime,
                          achievements and cloud saves.
                        </p>
                        {history.map((g) => {
                          const info = overview[g.id];
                          return (
                            <button
                              key={g.id}
                              className="history-row"
                              onClick={() => openLibraryGame(g)}
                            >
                              {g.image && <img src={g.image} alt="" />}
                              <span>
                                <strong>{g.title}</strong>
                                {duration(seconds(g.id))} played
                                {info && info.unlocked > 0
                                  ? ` · ${info.unlocked}${info.total ? ` / ${info.total}` : ""} achievements`
                                  : ""}
                                {" · "}
                                {g.deleted
                                  ? "Removed from library"
                                  : "Uninstalled"}
                              </span>
                            </button>
                          );
                        })}
                      </section>
                    )}
                  </div>
                ) : (
                  <div className="library__no-games">
                    <div className="library__telescope-icon">
                      <LibraryIcon size={30} />
                    </div>
                    <h3>
                      {user
                        ? "A little empty. Full of possibilities."
                        : "Your collection starts with you."}
                    </h3>
                    <p>
                      {user
                        ? "Add games from Discover, or connect a game already on this PC."
                        : "Sign in to keep your library, playtime, and progress together."}
                    </p>
                    <button
                      className="library__action library__action--primary"
                      onClick={() =>
                        user ? setPage("discover") : askAccount()
                      }
                    >
                      {user ? "Discover games" : "Sign in to Noir"}
                    </button>
                  </div>
                )}
              </section>
            )}
            {page === "cloud" && (
              <>
                <div className="page-heading">
                  <div className="eyebrow">PICK UP WHERE YOU LEFT OFF</div>
                  <h1>Your progress, preserved.</h1>
                  <p>Private save snapshots, kept in your own cloud.</p>
                </div>
                <div className="stats-row">
                  <div>
                    <Cloud size={24} />
                    <strong>Private storage</strong>
                    <span>Only your account can access your saves.</span>
                  </div>
                  <div>
                    <ShieldCheck size={24} />
                    <strong>Restore with confidence</strong>
                    <span>A local recovery copy is kept before restoring.</span>
                  </div>
                  <div>
                    <Monitor size={24} />
                    <strong>Made for your devices</strong>
                    <span>
                      Save locations are detected automatically on each PC.
                    </span>
                  </div>
                </div>
                {!user ? (
                  <div className="empty">
                    <Cloud size={34} />
                    <h3>Keep every hard-earned moment.</h3>
                    <p>Sign in to back up your game saves.</p>
                    <button className="button primary" onClick={askAccount}>
                      Sign in
                    </button>
                  </div>
                ) : games.length ? (
                  <CloudSaves
                    user={user}
                    games={games}
                    playing={active}
                    autoSync={(id) =>
                      library.installs[id]?.auto_cloud !== false
                    }
                    busy={busy}
                    onRestore={setRestore}
                    onToggle={(gameId, enabled) =>
                      operation(async () => {
                        apply(
                          await native<Library>("save_settings", {
                            user,
                            gameId,
                            enabled,
                          }),
                        );
                      })
                    }
                  />
                ) : (
                  <div className="inline-empty">
                    <FolderOpen size={24} />
                    <p>
                      Add a game to your library and its saves will back up
                      automatically.
                    </p>
                    <button
                      className="button subtle"
                      onClick={() => setPage("library")}
                    >
                      Open library
                    </button>
                  </div>
                )}
              </>
            )}
            {page === "settings" && (
              <div className="settings-layout">
                <aside className="settings-nav">
                  <button
                    className={settingsTab === "general" ? "selected" : ""}
                    onClick={() => setSettingsTab("general")}
                  >
                    <Settings size={16} />
                    General
                  </button>
                  <button
                    className={settingsTab === "downloads" ? "selected" : ""}
                    onClick={() => setSettingsTab("downloads")}
                  >
                    <Download size={16} />
                    Downloads
                  </button>
                  <button
                    className={
                      settingsTab === "notifications" ? "selected" : ""
                    }
                    onClick={() => setSettingsTab("notifications")}
                  >
                    <AlertCircle size={16} />
                    Notifications
                  </button>
                  <button
                    className={settingsTab === "content" ? "selected" : ""}
                    onClick={() => setSettingsTab("content")}
                  >
                    <Play size={16} />
                    Content &amp; gameplay
                  </button>
                  <button
                    className={settingsTab === "sources" ? "selected" : ""}
                    onClick={() => setSettingsTab("sources")}
                  >
                    <Download size={16} />
                    Download sources
                  </button>
                  <button
                    className={settingsTab === "account" ? "selected" : ""}
                    onClick={() => setSettingsTab("account")}
                  >
                    <ShieldCheck size={16} />
                    Account and sync
                  </button>
                  <button
                    className={settingsTab === "integrations" ? "selected" : ""}
                    onClick={() => setSettingsTab("integrations")}
                  >
                    <Gamepad2 size={16} />
                    Integrations
                  </button>
                  <button onClick={() => setPage("cloud")}>
                    <Cloud size={16} />
                    Cloud saves
                  </button>
                </aside>
                <div className="settings-main">
                  {settingsTab === "sources" ? (
                    <SourcesPanel sources={sources} onChange={setSources} />
                  ) : settingsTab === "downloads" ? (
                    <DownloadSettings />
                  ) : settingsTab === "notifications" ? (
                    <NotificationSettings
                      value={notifications}
                      onChange={changeNotifications}
                      disabled={busy}
                      onTest={() =>
                        deliverNotification({
                          title: "Noir notification",
                          body: "Your notification settings are working.",
                        })
                      }
                    />
                  ) : settingsTab === "content" ? (
                    <ContentSettings
                      value={content}
                      onChange={changeContent}
                      disabled={busy}
                    />
                  ) : settingsTab === "integrations" ? (
                    <Integrations
                      key={user || "guest"}
                      user={user || undefined}
                      onSignIn={askAccount}
                      onChanged={(list) => {
                        const steam = list.filter(
                          (c) => c.provider === "steam",
                        );
                        persist({
                          ...libraryRef.current,
                          preferences: {
                            ...libraryRef.current.preferences,
                            integrations: steam,
                            updated_at: stamp(),
                          },
                        }).catch((e) => setProblem(errorText(e)));
                      }}
                      onImport={async (incoming) => {
                        if (!user) {
                          askAccount();
                          return;
                        }
                        const current = libraryRef.current;
                        const merged = new Map(
                          current.games.map((g) => [g.id, g]),
                        );
                        for (const game of incoming) {
                          const existing = merged.get(game.id);
                          merged.set(
                            game.id,
                            existing
                              ? {
                                  ...existing,
                                  deleted: false,
                                  updated_at: stamp(),
                                }
                              : game,
                          );
                        }
                        await persist({
                          ...current,
                          games: [...merged.values()],
                        });
                      }}
                    />
                  ) : settingsTab === "general" ? (
                    <>
                      <DownloadPreferences />
                      {desktop && (
                        <SystemSettings
                          value={device.system}
                          onChange={async (system) => {
                            const previous = device;
                            const next = { ...device, system };
                            setDevice(next);
                            try {
                              await native<DeviceSettings>("settings_update", {
                                settings: next,
                              });
                            } catch (error) {
                              setDevice(previous);
                              setProblem(errorText(error));
                            }
                          }}
                        />
                      )}
                      <UpdateSettings />
                    </>
                  ) : (
                    <>
                      <div className="page-heading">
                        <div className="eyebrow">A SPACE THAT FITS YOU</div>
                        <h1>Make yourself at home.</h1>
                        <p>
                          Your account, your preferences, your personal
                          collection.
                        </p>
                      </div>
                      <section className="panel">
                        <div className="panel-heading">
                          <div>
                            <h2>Noir account</h2>
                            <p>
                              Library, settings, playtime, and private cloud
                              saves. Nothing social.
                            </p>
                          </div>
                          <span className="pill">
                            {user ? "CONNECTED" : "NOT SIGNED IN"}
                          </span>
                        </div>
                        {user ? (
                          <>
                            <div className="account-detail">
                              <span className="avatar large">
                                <AccountAvatar />
                              </span>
                              <div>
                                <strong>{session?.user.email}</strong>
                                <p>
                                  {games.length} games in your collection ?{" "}
                                  {duration(totalSeconds)} played
                                </p>
                              </div>
                              <button
                                className="button subtle"
                                disabled={busy}
                                onClick={() =>
                                  operation(async () => {
                                    await native("can_sign_out", { user });
                                    let pending = false;
                                    try {
                                      await sync(user);
                                    } catch {
                                      pending = true;
                                    }
                                    const { error } = await cloud.auth.signOut({
                                      scope: "local",
                                    });
                                    if (error) throw error;
                                    apply(emptyLibrary());
                                    setNotice(
                                      pending
                                        ? "Signed out. Unsynced changes are kept on this PC for your next sign-in."
                                        : "Signed out on this PC.",
                                    );
                                  })
                                }
                              >
                                <LogOut size={16} />
                                Sign out
                              </button>
                            </div>
                            <p className="muted">
                              Syncs after changes, when a game closes, and every
                              minute while Noir is open.
                            </p>
                          </>
                        ) : (
                          <button
                            className="button primary"
                            onClick={askAccount}
                          >
                            Sign in or create account
                          </button>
                        )}
                      </section>
                      <section className="panel">
                        <div className="panel-heading">
                          <div>
                            <h2>Preferences</h2>
                            <p>
                              These preferences follow your account across
                              devices.
                            </p>
                          </div>
                        </div>
                        <label className="setting">
                          <div>
                            <strong>Start page</strong>
                            <span>Where Noir opens after signing in.</span>
                          </div>
                          <select
                            disabled={!user || busy}
                            value={library.preferences.start_page}
                            onChange={(e) => {
                              const v = e.target.value;
                              operation(() =>
                                persist({
                                  ...libraryRef.current,
                                  preferences: {
                                    ...libraryRef.current.preferences,
                                    start_page: v,
                                    updated_at: stamp(),
                                  },
                                }),
                              );
                            }}
                          >
                            <option value="discover">Discover</option>
                            <option value="library">My library</option>
                            <option value="cloud">Cloud saves</option>
                          </select>
                        </label>
                      </section>
                    </>
                  )}
                </div>
              </div>
            )}
            <footer className="footer">
              <span>
                <Mark />
                NOIR
              </span>
              <span>Your games. Your cloud. Your rules.</span>
              <span>PERSONAL LAUNCHER / {info?.version || "development"}</span>
            </footer>
          </div>
        </main>
        <UpdateWatcher />
        <DownloadStrip
          hidden={page === "downloads"}
          onOpen={() => setPage("downloads")}
        />

        {authModal && (
          <AuthDialog
            onClose={() => setAuthModal(false)}
            onAuthenticated={(notice) => {
              setAuthModal(false);
              setProblem("");
              setNotice(notice);
            }}
          />
        )}
        {selected && custom && (
          <Modal title={`Locate ${selected.title}`} onClose={clearModal}>
            <p className="modal-intro">
              Already have this game on your PC? Choose the folder it is
              installed in and Noir will find the game and track it from there.
            </p>
            {problem && (
              <p className="form-error" role="alert">
                {problem}
              </p>
            )}
            <div className="locate-actions">
              <button
                className="button primary"
                disabled={busy}
                onClick={() => pickLocation(selected, true)}
              >
                <FolderOpen size={17} /> {busy ? "Looking..." : "Choose game folder"}
              </button>
              <button
                className="button subtle"
                disabled={busy}
                onClick={() => pickLocation(selected, false)}
              >
                Choose the .exe instead
              </button>
            </div>
          </Modal>
        )}
        {custom && !selected && (
          <Modal
            title="Connect a game"
            onClose={clearModal}
          >
            <form onSubmit={submitPaths}>
              {custom && !selected && (
                <label className="field">
                  <span>Game title</span>
                  <input
                    required
                    value={customTitle}
                    onChange={(e) => {
                      setCustomTitle(e.target.value);
                      setLinked(null);
                    }}
                    disabled={busy}
                    autoComplete="off"
                  />
                  {linked ? (
                    <small className="muted">
                      Matched to the catalogue: artwork, achievements and save
                      detection will work for this game.
                    </small>
                  ) : matches.length ? (
                    <div className="match-list" role="listbox">
                      <small className="muted">
                        Pick the catalogue entry to enable achievements and
                        save detection:
                      </small>
                      {matches.map((m) => (
                        <button
                          type="button"
                          role="option"
                          aria-selected="false"
                          key={`${m.shop}:${m.objectId}`}
                          className="match-item"
                          onClick={() => {
                            setLinked(m);
                            setCustomTitle(m.title);
                            setMatches([]);
                          }}
                        >
                          {image(m) && <img src={image(m)} alt="" />}
                          <span>{m.title}</span>
                        </button>
                      ))}
                    </div>
                  ) : null}
                </label>
              )}
              {custom ? (
                <>
                  <p className="modal-intro">
                    Noir finds the game executable and save folder
                    automatically after installing. Only fill these in if
                    detection missed something or you added the game by hand.
                  </p>
                  <label className="field">
                    <span>Game executable</span>
                    <div className="input-action">
                      <input
                        value={paths.executable}
                        onChange={(e) =>
                          setPaths((p) => ({
                            ...p,
                            executable: e.target.value,
                          }))
                        }
                        placeholder="Detected automatically after install"
                        disabled={busy}
                      />
                      <button
                        type="button"
                        className="icon-button"
                        disabled={busy}
                        aria-label="Browse game executable"
                        onClick={() => choose("executable")}
                      >
                        <FolderOpen size={19} />
                      </button>
                    </div>
                  </label>
                  <label className="field">
                    <span>Save folder</span>
                    <div className="input-action">
                      <input
                        value={paths.save_dir}
                        onChange={(e) =>
                          setPaths((p) => ({ ...p, save_dir: e.target.value }))
                        }
                        placeholder="Detected automatically (optional)"
                        disabled={busy}
                      />
                      <button
                        type="button"
                        className="icon-button"
                        disabled={busy}
                        aria-label="Browse save folder"
                        onClick={() => choose("save_dir")}
                      >
                        <FolderOpen size={19} />
                      </button>
                    </div>
                    <small>
                      Use a folder belonging only to this game. Previous save
                      files are preserved in a recovery copy before restoration.
                    </small>
                  </label>
                  <p className="save-path-help">
                    Leave Save folder empty to detect this game's saves
                    automatically. A manual folder overrides automatic
                    detection.
                  </p>
                  <label className="field">
                    <span>
                      Additional save folders (optional, one per line)
                    </span>
                    <textarea
                      rows={3}
                      value={(paths.save_dirs || []).join("\n")}
                      disabled={busy}
                      onChange={(event) =>
                        setPaths((current) => ({
                          ...current,
                          save_dirs: event.target.value.split("\n"),
                        }))
                      }
                      placeholder="Add other folders only when this game needs more than one save location"
                    />
                  </label>
                  <label className="field">
                    <span>
                      Launch options <small>optional, for example -windowed -nosplash</small>
                    </span>
                    <input
                      value={argumentText}
                      onChange={(e) => setArgumentText(e.target.value)}
                      disabled={busy}
                      placeholder="-windowed -skipintro"
                    />
                  </label>
                </>
              ) : (
                <p className="modal-intro">
                  Noir detects this game's executable, saves and playtime
                  automatically. Nothing to set up here.
                </p>
              )}
              {problem && (
                <p className="form-error" role="alert">
                  {problem}
                </p>
              )}
              <div className="modal-actions">
                {custom && (
                  <button className="button primary" disabled={busy}>
                    {busy ? "Saving..." : "Connect game"}
                  </button>
                )}
              </div>
            </form>
          </Modal>
        )}
        {scan && (
          <ScanResults
            folder={scan.folder}
            results={scan.results}
            busy={busy}
            onAdd={addScanned}
            onClose={() => setScan(null)}
          />
        )}
        {editCollection && collections.some((c) => c.id === editCollection) && (
          <CollectionGames
            collection={collections.find((c) => c.id === editCollection)!}
            games={games}
            onClose={() => setEditCollection(null)}
            onSave={(ids) => {
              saveCollections(
                collections.map((c) =>
                  c.id === editCollection ? { ...c, game_ids: ids } : c,
                ),
              );
              setEditCollection(null);
            }}
          />
        )}
        {cloudDecision && (
          <Modal
            title={
              cloudDecision.conflict
                ? "Choose which progress to keep"
                : "Cloud saves need attention"
            }
            onClose={() => {
              if (!busyRef.current) setCloudDecision(null);
            }}
          >
            <section className="cloud-decision">
              <h3>{cloudDecision.game.title}</h3>
              <p>{cloudDecision.error}</p>
              {cloudDecision.conflict && (
                <div className="cloud-conflict-versions">
                  <div>
                    <strong>This PC</strong>
                    <span>
                      {cloudDecision.conflict.local.count} files -{" "}
                      {(cloudDecision.conflict.local.bytes / 1048576).toFixed(
                        2,
                      )}{" "}
                      MiB
                    </span>
                  </div>
                  <div>
                    <strong>Cloud version</strong>
                    <span>
                      {new Date(
                        cloudDecision.conflict.remote.created_at,
                      ).toLocaleString()}
                    </span>
                  </div>
                </div>
              )}
              <p className="muted">
                A local recovery copy is kept before restoring. Existing cloud
                versions remain available.
              </p>
              <div className="cloud-decision-actions">
                {cloudDecision.conflict ? (
                  <>
                    <button
                      className="button primary"
                      disabled={busy}
                      onClick={() => resolveCloud("cloud")}
                    >
                      Use cloud saves
                    </button>
                    <button
                      className="button subtle"
                      disabled={busy || !cloudDecision.conflict.local.count}
                      onClick={() => resolveCloud("local")}
                    >
                      Keep local saves
                    </button>
                  </>
                ) : (
                  <button
                    className="button primary"
                    disabled={busy}
                    onClick={() => resolveCloud()}
                  >
                    Retry sync
                  </button>
                )}
                {cloudDecision.launch && !cloudDecision.conflict && (
                  <button
                    className="button subtle"
                    disabled={busy}
                    onClick={() => resolveCloud("offline")}
                  >
                    Play offline
                  </button>
                )}
                <button
                  className="button subtle"
                  disabled={busy}
                  onClick={() => {
                    setCloudDecision(null);
                    setPage("cloud");
                    setSnapshotGame(cloudDecision.game.id);
                  }}
                >
                  Open save settings
                </button>
              </div>
            </section>
          </Modal>
        )}
        {restore && (
          <Modal title="Restore this cloud save?" onClose={clearRestore}>
            <p className="modal-intro">
              The configured save folder will be replaced with the snapshot from{" "}
              {new Date(restore.created_at).toLocaleString()}. Noir keeps the
              current folder next to it as a recovery copy.
            </p>
            <p>Close the game before continuing.</p>
            {problem && <p className="form-error">{problem}</p>}
            <div className="modal-actions">
              <button
                className="button subtle"
                disabled={busy}
                onClick={() => setRestore(null)}
              >
                Cancel
              </button>
              <button
                className="button primary"
                disabled={busy}
                onClick={() =>
                  operation(async () => {
                    if (!user) return;
                    const recovery = await restoreSnapshot(user, restore);
                    setRestore(null);
                    setNotice(
                      `Save restored. Previous saves kept at ${recovery}`,
                    );
                  })
                }
              >
                {busy ? "Restoring..." : "Restore save"}
              </button>
            </div>
          </Modal>
        )}
        {remove && (
          <Modal title="Remove from your library?" onClose={clearRemove}>
            <p className="modal-intro">
              {remove.title} will be removed from your synced collection.
              Installed files and existing cloud saves are kept.
            </p>
            <div className="modal-actions">
              <button
                className="button subtle"
                disabled={busy}
                onClick={() => setRemove(null)}
              >
                Cancel
              </button>
              <button
                className="button danger"
                disabled={busy}
                onClick={() =>
                  operation(async () => {
                    await persist({
                      ...libraryRef.current,
                      games: libraryRef.current.games.map((g) =>
                        g.id === remove.id
                          ? { ...g, deleted: true, updated_at: stamp() }
                          : g,
                      ),
                    });
                    setRemove(null);
                    setNotice("Game removed from your collection.");
                  })
                }
              >
                Remove game
              </button>
            </div>
          </Modal>
        )}
      </div>
    </ContentContext.Provider>
  );
}
