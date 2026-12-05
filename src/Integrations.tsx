import { useToastMessage } from "./Toasts";
import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  ExternalLink,
  RefreshCw,
  Download,
  Play,
  Unplug,
  Gamepad2,
} from "lucide-react";
import { native, desktop } from "./native";
import { Art, Modal } from "./components";
import type { Game } from "./types";
export type OwnedGame = {
  objectId: string;
  title: string;
  image: string;
  minutes: number;
  namespace: string;
  catalogId: string;
};
export type Connection = {
  provider: "steam" | "epic";
  accountId: string;
  displayName: string;
  syncedAt: string;
  games: OwnedGame[];
};
const epicLogin =
  "https://www.epicgames.com/id/login?redirectUrl=https%3A%2F%2Fwww.epicgames.com%2Fid%2Fapi%2Fredirect%3FclientId%3D34a02cf8f4414e29b15921876da36f9a%26responseType%3Dcode";
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
export function Integrations({
  user,
  onSignIn,
  onImport,
  onChanged,
}: {
  user?: string;
  onChanged?: (connections: Connection[]) => void;
  onSignIn: () => void;
  onImport: (games: Game[]) => Promise<void>;
}) {
  const [connections, setConnections] = useState<Connection[]>([]),
    [pending, setPending] = useState(false),
    [error, setError] = useToastMessage("error"),
    [notice, setNotice] = useToastMessage("success"),
    [selected, setSelected] = useState<"steam" | "epic" | null>(null),
    [filter, setFilter] = useState(""),
    [manual, setManual] = useState(false),
    [code, setCode] = useState(""),
    [disconnect, setDisconnect] = useState<Connection | null>(null);
  const changed = useRef(onChanged);
  changed.current = onChanged;
  const reload = useCallback(
    async (notify = false) => {
      if (!user) return;
      const list = await native<Connection[]>("integration_list", { user });
      setConnections(list);
      if (notify) changed.current?.(list);
    },
    [user],
  );
  useEffect(() => {
    setConnections([]);
    setSelected(null);
    setCode("");
    if (user) reload().catch((e) => setError(message(e)));
  }, [user, reload]);
  useEffect(() => {
    if (!desktop || !user) return;
    const promise = listen<{
      provider: string;
      user: string;
      ok?: boolean;
      error?: string;
    }>("panther-integration", (e) => {
      if (e.payload.user !== user) return;
      setPending(false);
      if (e.payload.error) setError(e.payload.error);
      else {
        setNotice(
          `${e.payload.provider === "steam" ? "Steam" : "Epic Games"} connected. Owned library refreshed.`,
        );
        reload(true).catch((e) => setError(message(e)));
      }
    });
    return () => {
      promise.then((fn) => fn());
    };
  }, [user, reload]);
  const run = async (task: () => Promise<void>) => {
    if (pending) return;
    setPending(true);
    setError("");
    setNotice("");
    try {
      await task();
    } catch (e) {
      setError(message(e));
    } finally {
      setPending(false);
    }
  };
  const connect = (provider: string, sync = false) =>
    run(async () => {
      if (!user) {
        onSignIn();
        return;
      }
      await native(sync ? "integration_sync" : "integration_connect", {
        user,
        provider,
      });
      if (provider === "epic" && sync) {
        await reload();
        setNotice("Epic library refreshed.");
      } else
        setNotice(
          `Complete ${provider === "steam" ? "Steam" : "Epic Games"} sign-in in the window that opened. You can close it to cancel.`,
        );
    });
  const active = connections.find((c) => c.provider === selected);
  const games =
    active?.games.filter((g) =>
      g.title.toLocaleLowerCase().includes(filter.toLocaleLowerCase()),
    ) || [];
  const importGames = (c: Connection, items: OwnedGame[]) =>
    run(async () => {
      await onImport(
        items.map((g) => ({
          id: `${c.provider}:${g.objectId}`,
          shop: c.provider,
          object_id: g.objectId,
          title: g.title,
          image: g.image,
          favorite: false,
          deleted: false,
          updated_at: new Date().toISOString(),
        })),
      );
      setNotice(
        `${items.length} game${items.length === 1 ? "" : "s"} added to your Noir library.`,
      );
    });
  return (
    <section className="integrations-panel">
      <h1>Integrations</h1>
      <p className="muted">
        Connect your store accounts to browse owned games and add them to
        Noir.
      </p>
      {(["steam", "epic"] as const).map((provider) => {
        const c = connections.find((v) => v.provider === provider),
          name = provider === "steam" ? "Steam" : "Epic Games";
        return (
          <article className="integration-card" key={provider}>
            <div className="integration-header">
              <div>
                <h2>
                  <Gamepad2 size={20} />
                  {name}{" "}
                  <span className={`source-state ${c ? "ready" : ""}`}>
                    {c ? "Connected" : "Not connected"}
                  </span>
                </h2>
                <p>
                  {c
                    ? `${c.displayName} | ${c.games.length.toLocaleString()} owned games`
                    : `Sign in to ${name} to read your owned library.`}
                </p>
                {c && (
                  <small className="muted">
                    Last synced {new Date(c.syncedAt).toLocaleString()} |{" "}
                    {c.accountId}
                  </small>
                )}
              </div>
              <div className="card-actions">
                {c ? (
                  <>
                    <button
                      className="button subtle"
                      disabled={pending}
                      onClick={() => {
                        setSelected(provider);
                        setFilter("");
                      }}
                    >
                      View library
                    </button>
                    <button
                      className="button subtle"
                      disabled={pending}
                      onClick={() => connect(provider, true)}
                    >
                      <RefreshCw size={15} />
                      Sync
                    </button>
                    <button
                      className="icon-button"
                      disabled={pending}
                      aria-label={`Disconnect ${name}`}
                      onClick={() => setDisconnect(c)}
                    >
                      <Unplug size={17} />
                    </button>
                  </>
                ) : (
                  <button
                    className="button primary"
                    disabled={pending}
                    onClick={() => connect(provider)}
                  >
                    Sign in
                  </button>
                )}
              </div>
            </div>
            <p className="muted">
              {provider === "steam"
                ? "Steam signs you in directly in its own page. Installation and launching open the Steam client."
                : "Epic signs you in directly; Legendary reads your library. Installation and launching open the Epic Games Launcher."}
            </p>
            {provider === "epic" && user && (
              <button
                className="button subtle"
                disabled={pending}
                onClick={() => setManual(true)}
              >
                Browser sign-in alternative
              </button>
            )}
          </article>
        );
      })}
      <p className="muted">
        Store credentials stay on this PC. Noir syncs your selected library
        games through your Noir account. Configure each game's save folder to
        back up its save files to your private Supabase storage.
      </p>
      {active && (
        <section className="owned-library">
          <div className="section-title">
            <div>
              <h2>
                {active.provider === "steam" ? "Steam" : "Epic Games"} library
              </h2>
              <p className="muted">
                {active.games.length.toLocaleString()} owned games | Store
                playtime is displayed separately from Noir sessions.
              </p>
            </div>
            <button
              className="button subtle"
              disabled={pending || !active.games.length}
              onClick={() => importGames(active, active.games)}
            >
              Add all to Noir
            </button>
          </div>
          <label className="field">
            <span>Filter owned games</span>
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Game title"
            />
          </label>
          <div className="owned-games">
            {games.slice(0, 100).map((g) => (
              <article className="owned-game" key={g.objectId}>
                <Art src={g.image} title={g.title} />
                <div>
                  <strong>{g.title}</strong>
                  <p className="muted">
                    {active.provider === "steam"
                      ? `${(g.minutes / 60).toFixed(1)} h on Steam`
                      : "Owned on Epic Games"}
                  </p>
                </div>
                <div className="card-actions">
                  <button
                    className="button subtle"
                    disabled={pending}
                    onClick={() => importGames(active, [g])}
                  >
                    Add to Noir
                  </button>
                  <button
                    className="icon-button"
                    disabled={pending}
                    aria-label={`Install ${g.title}`}
                    title="Install using the store client"
                    onClick={() =>
                      run(async () => {
                        await native("integration_store_action", {
                          user,
                          provider: active.provider,
                          objectId: g.objectId,
                          install: true,
                        });
                        setNotice(
                          "Installation opened in the store client. Follow its prompts.",
                        );
                      })
                    }
                  >
                    <Download size={17} />
                  </button>
                  <button
                    className="icon-button"
                    disabled={pending}
                    aria-label={`Play ${g.title}`}
                    title="Launch using the store client"
                    onClick={() =>
                      run(async () => {
                        await native("integration_store_action", {
                          user,
                          provider: active.provider,
                          objectId: g.objectId,
                          install: false,
                        });
                        setNotice(
                          "Launch requested in the store client. To track Noir playtime, connect the installed game executable in your library.",
                        );
                      })
                    }
                  >
                    <Play size={17} />
                  </button>
                </div>
              </article>
            ))}
          </div>
          {games.length > 100 && (
            <p className="muted">
              Showing the first 100 matches. Filter by title to find a game.
            </p>
          )}
          {!games.length && <p className="muted">No matching owned games.</p>}
        </section>
      )}
      {manual && (
        <Modal
          title="Connect Epic Games in your browser"
          onClose={() => {
            if (!pending) {
              setManual(false);
              setCode("");
            }
          }}
        >
          <p>
            Sign in on Epic's website. Copy the authorizationCode response and
            paste it below. The code expires quickly.
          </p>
          <button
            className="button subtle"
            disabled={pending}
            onClick={() =>
              run(async () => {
                await native("open_url", { url: epicLogin });
              })
            }
          >
            <ExternalLink size={16} />
            Open Epic sign-in
          </button>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                const value = code;
                setCode("");
                await native("integration_connect", {
                  user,
                  provider: "epic",
                  code: value,
                });
                await reload();
                setManual(false);
                setNotice("Epic Games connected and owned library refreshed.");
              });
            }}
          >
            <label className="field">
              <span>Authorization code or JSON response</span>
              <input
                type="password"
                autoComplete="off"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                disabled={pending}
              />
            </label>
            <button
              className="button primary"
              disabled={pending || !code.trim()}
            >
              {pending ? "Connecting..." : "Connect Epic Games"}
            </button>
          </form>
        </Modal>
      )}
      {disconnect && (
        <Modal
          title={`Disconnect ${disconnect.provider === "steam" ? "Steam" : "Epic Games"}?`}
          onClose={() => !pending && setDisconnect(null)}
        >
          <p>
            This removes this store connection and its browser session from
            Noir on this PC. Games already added to your Noir library
            remain there.
          </p>
          <button
            className="button danger"
            disabled={pending}
            onClick={() =>
              run(async () => {
                await native("integration_disconnect", {
                  user,
                  provider: disconnect.provider,
                });
                setDisconnect(null);
                setSelected(null);
                await reload(true);
                setNotice("Store account disconnected.");
              })
            }
          >
            {pending ? "Disconnecting..." : "Disconnect"}
          </button>
        </Modal>
      )}
    </section>
  );
}
