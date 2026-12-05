import {
  DownloadCard,
  downloadHistory,
  canRemoveHistory,
} from "./DownloadCard";
import { useDownloads, DownloadTelemetry } from "./Downloads";
import { useToastMessage } from "./Toasts";
import { DownloadSettings } from "./DownloadSettings";
import { ContentContext } from "./preferences";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  ArrowLeft,
  Download,
  FolderOpen,
  Gamepad2,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Shuffle,
  Star,
  Users,
  Trash2,
  X,
  ExternalLink,
  Check,
} from "lucide-react";
import { native } from "./native";
import { CatalogueFilters, type ExtraFilters } from "./CatalogueFilters";
import { GameProgress } from "./GameProgress";
import { HydraDownloads } from "./HydraDownloads";
import { GameFacts, MoreLikeThis } from "./GameExtras";
import { Art, HScroller, Modal } from "./components";
import type {
  Catalogue,
  CatalogueGame,
  GameData,
  Repack,
  Source,
  DownloadJob,
  PlaySession,
} from "./types";
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const short = (text = "") =>
  text
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
const art = (game: CatalogueGame) =>
  game.libraryImageUrl || game.coverImageUrl || "";
const bytes = (n: number) =>
  n >= 1073741824
    ? `${(n / 1073741824).toFixed(2)} GB`
    : n >= 1048576
      ? `${(n / 1048576).toFixed(1)} MB`
      : `${(n / 1024).toFixed(0)} KB`;
const target = (uri: string) =>
  uri.startsWith("magnet:")
    ? "BitTorrent"
    : (() => {
        try {
          return new URL(uri).hostname;
        } catch {
          return "Download link";
        }
      })();
type CardStats = {
  downloadCount: number;
  playerCount: number;
  averageScore: number | null;
};
const cardStats = new Map<string, CardStats | null>();
const compact = new Intl.NumberFormat();
// At most a few stat requests at once so a long list doesn't flood the network.
const statQueue: (() => Promise<unknown>)[] = [];
let statRunning = 0;
function queueStats(job: () => Promise<unknown>) {
  statQueue.push(job);
  const next = () => {
    while (statRunning < 4 && statQueue.length) {
      statRunning++;
      void statQueue.shift()!().finally(() => {
        statRunning--;
        next();
      });
    }
  };
  next();
}
function GameCard({
  game,
  mode,
  onOpen,
}: {
  game: CatalogueGame;
  mode: "home" | "catalogue";
  onOpen: () => void;
}) {
  const key = `${game.shop}:${game.objectId}`;
  const [stats, setStats] = useState<CardStats | null>(
    cardStats.get(key) ?? null,
  );
  const load = () => {
    if (stats || cardStats.has(key) || game.shop !== "steam") return;
    cardStats.set(key, null);
    queueStats(() =>
      native<CardStats | null>("game_stats", {
        shop: game.shop,
        objectId: game.objectId,
      })
        .then((v) => {
          if (v) {
            cardStats.set(key, v);
            setStats(v);
          } else cardStats.delete(key);
        })
        .catch(() => cardStats.delete(key)),
    );
  };
  // Fetch as soon as the card scrolls into view, not on hover.
  const card = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const node = card.current;
    if (!node || stats) return;
    const watcher = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          load();
          watcher.disconnect();
        }
      },
      { rootMargin: "300px" },
    );
    watcher.observe(node);
    return () => watcher.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const sources = (game.downloadSources ?? []) as string[];
  return (
    <button
      ref={card}
      className="catalogue-game"
      onClick={onOpen}
      onMouseEnter={load}
      onFocus={load}
    >
      <div className="catalogue-art">
        <Art src={art(game)} title={game.title} />
      </div>
      <div className="catalogue-caption">
        <h3>{game.title}</h3>
        {mode === "catalogue" ? (
          <p>{(game.genres ?? []).join(", ")}</p>
        ) : (
          <p className="catalogue-badges">
            {sources.slice(0, 3).map((s) => (
              <span key={s}>{s}</span>
            ))}
            {!sources.length && <span>No downloads listed</span>}
          </p>
        )}
        <div className="catalogue-specifics">
          <span title="Downloads">
            <Download size={14} />
            {stats ? compact.format(stats.downloadCount) : "…"}
          </span>
          <span title="Players">
            <Users size={14} />
            {stats ? compact.format(stats.playerCount) : "…"}
          </span>
          <span title="Average score">
            <Star size={14} fill="currentColor" />
            {stats?.averageScore != null ? stats.averageScore.toFixed(1) : "…"}
          </span>
        </div>
        {mode === "catalogue" && game.releaseYear && (
          <small>{game.releaseYear}</small>
        )}
      </div>
    </button>
  );
}
/** Page numbers to show: first, last and a window around the current page (0 = gap). */
function pageWindow(page: number, pages: number) {
  const keep = new Set([1, pages]);
  for (let n = page - 2; n <= page + 2; n++)
    if (n >= 1 && n <= pages) keep.add(n);
  const list = [...keep].sort((a, b) => a - b);
  const out: number[] = [];
  list.forEach((n, i) => {
    if (i && n - list[i - 1] > 1) out.push(0);
    out.push(n);
  });
  return out;
}
export function CatalogueView({
  mode,
  data,
  loading,
  error,
  page,
  genres,
  classics,
  onClassics,
  onGenres,
  extra,
  onExtra,
  sources,
  onPage,
  onGame,
  onLibrary,
}: {
  extra: ExtraFilters;
  onExtra: (value: ExtraFilters) => void;
  sources: Source[];
  mode: "home" | "catalogue";
  data: Catalogue;
  loading: boolean;
  error: string;
  page: number;
  genres: string[];
  classics: boolean;
  onClassics: (value: boolean) => void;
  onGenres: (value: string[]) => void;
  onPage: (page: number) => void;
  onGame: (game: CatalogueGame) => void;
  onLibrary: () => void;
}) {
  const [hero, setHero] = useState<GameData | null>(null);
  const featured: CatalogueGame = {
    shop: "steam",
    objectId: "1091500",
    title: "Cyberpunk 2077",
  };
  useEffect(() => {
    let active = true;
    if (mode === "home")
      native<GameData>("game_details", {
        shop: featured.shop,
        objectId: featured.objectId,
      })
        .then((d) => {
          if (active) setHero(d);
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [mode]);
  const [category, setCategory] = useState<"hot" | "beat">("hot");
  const [surprising, setSurprising] = useState(false);
  const more = useRef<HTMLDivElement>(null);
  const list =
    mode === "home" && category === "beat"
      ? data.edges.filter((g) =>
          (g.genres ?? []).some((x) =>
            ["Adventure", "RPG", "Action"].includes(x),
          ),
        )
      : data.edges;
  const pages = Math.max(1, Math.min(1000, Math.ceil(data.count / 24)));
  const goTo = (next: number) => {
    const target = Math.max(1, Math.min(pages, next));
    if (target === page) return;
    onPage(target);
    more.current?.closest(".content, main")?.scrollTo({ top: 0 });
    window.scrollTo({ top: 0 });
  };
  const surprise = async () => {
    setSurprising(true);
    try {
      const pages = Math.max(1, Math.min(400, Math.ceil(data.count / 24)));
      const found = await native<Catalogue>("catalogue", {
        query: "",
        page: 1 + Math.floor(Math.random() * pages),
        genres: [],
        classics: false,
      });
      const pool = found.edges.length ? found.edges : data.edges;
      if (pool.length) onGame(pool[Math.floor(Math.random() * pool.length)]);
    } catch {
      if (data.edges.length)
        onGame(data.edges[Math.floor(Math.random() * data.edges.length)]);
    } finally {
      setSurprising(false);
    }
  };
  return (
    <div className={mode === "home" ? "hydra-home" : "hydra-catalogue"}>
      {mode === "home" && (
        <>
          <section className="feature-banner">
            {hero?.assets.libraryHeroImageUrl && (
              <img
                className="feature-art"
                src={hero.assets.libraryHeroImageUrl}
                alt=""
              />
            )}
            <div className="feature-gradient" />
            <div className="feature-copy">
              {hero?.assets.logoImageUrl ? (
                <img
                  className="feature-logo"
                  src={hero.assets.logoImageUrl}
                  alt="Cyberpunk 2077"
                />
              ) : (
                <h1>Cyberpunk 2077</h1>
              )}
              <p>
                {short(hero?.details?.short_description) ||
                  "Discover your next game. Keep your library and progress together in Noir."}
              </p>
              <button
                className="button subtle"
                onClick={() =>
                  onGame({
                    ...featured,
                    libraryImageUrl: hero?.assets.libraryImageUrl,
                  })
                }
              >
                View game
              </button>
            </div>
          </section>
          <div className="home-categories">
            <button
              className={category === "hot" ? "button active" : "button subtle"}
              onClick={() => setCategory("hot")}
            >
              Hot now
            </button>
            <button
              className={
                category === "beat" ? "button active" : "button subtle"
              }
              onClick={() => setCategory("beat")}
            >
              Games to beat
            </button>
            <button
              className="button subtle surprise"
              disabled={surprising || !data.count}
              onClick={() => void surprise()}
            >
              <Shuffle size={16} />
              Surprise me
            </button>
          </div>
          <h2 className="section-title">
            {category === "beat" ? "Games to beat" : "Hot now"}
          </h2>
        </>
      )}
      {mode === "catalogue" && (
        <header className="catalogue-heading">
          <div>
            <strong>{data.count.toLocaleString()} results</strong>
            <small>Use the sidebar to refine your search</small>
          </div>
          <span>
            Sort by <strong>Popularity</strong>
          </span>
        </header>
      )}
      <div className="catalogue-layout">
        <section
          className={mode === "catalogue" ? "catalogue-list" : "home-game-grid"}
        >
          {loading && !list.length ? (
            Array.from({ length: mode === "catalogue" ? 8 : 12 }, (_, i) => (
              <div className="skeleton" key={i} />
            ))
          ) : error ? (
            <div className="empty">
              <h3>Catalogue unavailable</h3>
              <p>{error}</p>
              <button
                className="button subtle"
                onClick={() => onPage(page === 1 ? 2 : 1)}
              >
                Retry
              </button>
            </div>
          ) : (
            list.map((game) => (
              <GameCard
                key={`${game.shop}:${game.objectId}`}
                game={game}
                mode={mode}
                onOpen={() => onGame(game)}
              />
            ))
          )}
          {!loading && !error && !list.length && (
            <div className="empty">
              <Search size={28} />
              <h3>No matching games</h3>
              <p>Try a different title or clear the genre filters.</p>
            </div>
          )}
        </section>
        {mode === "catalogue" && (
          <aside className="catalogue-filters">
            <div className="filter-panel">
              <h3>
                <Gamepad2 size={18} />
                {classics ? "Classic games" : "Modern games"}
              </h3>
              <div className="catalogue-mode">
                <button
                  className={!classics ? "selected" : ""}
                  onClick={() => onClassics(false)}
                >
                  Modern
                </button>
                <button
                  className={classics ? "selected" : ""}
                  onClick={() => onClassics(true)}
                >
                  Classics
                </button>
              </div>
              <p>
                {classics
                  ? "Console and classic PC catalogue"
                  : "Steam and Epic catalogue"}
              </p>
            </div>
            <CatalogueFilters
              genres={genres}
              onGenres={onGenres}
              extra={extra}
              onExtra={onExtra}
              sources={sources}
            />
          </aside>
        )}
      </div>
      {mode === "catalogue" && !error && pages > 1 && (
        <nav ref={more} className="catalogue-pager" aria-label="Catalogue pages">
          <button
            className="button subtle"
            disabled={loading || page <= 1}
            onClick={() => goTo(page - 1)}
          >
            Previous
          </button>
          {pageWindow(page, pages).map((n, i) =>
            n === 0 ? (
              <span key={`gap${i}`} className="catalogue-pager__gap">
                ...
              </span>
            ) : (
              <button
                key={n}
                className={n === page ? "button active" : "button subtle"}
                aria-current={n === page ? "page" : undefined}
                disabled={loading}
                onClick={() => goTo(n)}
              >
                {n}
              </button>
            ),
          )}
          <button
            className="button subtle"
            disabled={loading || page >= pages}
            onClick={() => goTo(page + 1)}
          >
            Next
          </button>
        </nav>
      )}
    </div>
  );
}
export function GameView({
  game,
  user,
  sources,
  member,
  onPlay,
  installed = false,
  playing = false,
  playPending = false,
  sessions = [],
  tracked = false,
  onOpenGame,
  onAdd,
  onRemove,
  onLocate,
  onStarted,
  onSources,
  onBack,
}: {
  game: CatalogueGame;
  user?: string;
  sources: Source[];
  member: boolean;
  onPlay?: () => void;
  installed?: boolean;
  playing?: boolean;
  playPending?: boolean;
  sessions?: PlaySession[];
  tracked?: boolean;
  onOpenGame: (game: CatalogueGame) => void;
  onAdd: () => void;
  onRemove: () => void;
  onLocate?: () => void;
  onStarted: () => void;
  onSources: () => void;
  onBack: () => void;
}) {
  const content = useContext(ContentContext);
  const [showTrailer, setShowTrailer] = useState(false),
    [matureAccepted, setMatureAccepted] = useState(false),
    [seenOptions, setSeenOptions] = useState(0);
  const [data, setData] = useState<GameData | null>(null),
    [error, setError] = useToastMessage("error"),
    [loading, setLoading] = useState(true),
    [options, setOptions] = useState(false),
    [shot, setShot] = useState(0);
  const sourceIds = sources
    .filter((s) => s.enabled && s.id)
    .map((s) => s.id)
    .join(",");
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    setData(null);
    setShot(0);
    if (game.shop === "custom") {
      setLoading(false);
      return;
    }
    native<GameData>("game_details", {
      shop: game.shop,
      objectId: game.objectId,
    })
      .then((value) => {
        if (active) setData(value);
      })
      .catch((e) => {
        if (active) setError(message(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [game.shop, game.objectId, sourceIds]);
  const closeOptions = useCallback(() => setOptions(false), []);
  const screenshots = data?.details?.screenshots ?? [];
  const movie = (data?.details?.movies ?? []).find(
    (value) =>
      value.mp4?.max ||
      value.mp4?.[480] ||
      value.webm?.max ||
      value.webm?.[480],
  );
  const rawTrailer =
    movie?.mp4?.max ||
    movie?.mp4?.[480] ||
    movie?.webm?.max ||
    movie?.webm?.[480] ||
    "";
  const trailer = rawTrailer.replace(/^http:\/\//, "https://");
  const trailerUrl = trailer.startsWith("https://") ? trailer : "";
  const mature =
    Number(data?.details?.required_age || 0) >= 18 &&
    !content.hideMatureWarnings &&
    !matureAccepted;
  useEffect(() => {
    setShowTrailer(content.autoplayTrailers && !!trailerUrl);
  }, [trailerUrl, content.autoplayTrailers]);
  useEffect(() => {
    setMatureAccepted(false);
    try {
      setSeenOptions(
        Number(
          localStorage.getItem(
            `panther-options-${game.shop}-${game.objectId}`,
          ) || 0,
        ),
      );
    } catch {
      setSeenOptions(0);
    }
  }, [game.shop, game.objectId]);
  const openDownloads = () => {
    const count = data?.repacks.length || 0;
    setSeenOptions(count);
    try {
      localStorage.setItem(
        `panther-options-${game.shop}-${game.objectId}`,
        String(count),
      );
    } catch {
      /* The options list still works when browser storage is full. */
    }
    setOptions(true);
  };

  return (
    <div className="game-detail">
      <section className="detail-banner">
        <img
          className="feature-art"
          src={data?.assets.libraryHeroImageUrl || art(game)}
          alt=""
        />
        <div className="feature-gradient" />
        <button className="button subtle detail-back" onClick={onBack}>
          <ArrowLeft size={16} />
          Back
        </button>
        <div className="detail-logo">
          {data?.assets.logoImageUrl ? (
            <img src={data.assets.logoImageUrl} alt={game.title} />
          ) : (
            <h1>{game.title}</h1>
          )}
        </div>
        <div className="detail-download-bar">
          <strong>
            {game.shop === "custom"
              ? "Local game"
              : loading
                ? "Loading download options..."
                : `${data?.repacks.length ?? 0} download option${data?.repacks.length === 1 ? "" : "s"}`}
          </strong>
          <div>
            {onPlay && installed && (
              <button
                className="button primary"
                onClick={onPlay}
                disabled={playPending || playing}
                aria-label={`${playing ? "Playing" : "Play"} ${game.title}`}
              >
                <Play size={17} />
                {playing ? "Playing" : "Play"}
              </button>
            )}
            {member && onLocate && (
              <button
                className="button subtle"
                disabled={playing}
                onClick={onLocate}
              >
                <FolderOpen size={16} />
                {installed ? "Game location" : "Locate game"}
              </button>
            )}
            {game.shop !== "custom" && (
              <button
                className="button subtle"
                disabled={loading}
                aria-label="Download"
                onClick={openDownloads}
              >
                <Download size={17} />
                Download
                {content.showNewOptions &&
                  (data?.repacks.length || 0) > seenOptions && (
                    <span className="new-options-badge">New options</span>
                  )}
              </button>
            )}
            {member ? (
              <button
                className="button subtle"
                disabled={playing}
                onClick={onRemove}
              >
                <Trash2 size={16} /> Remove from library
              </button>
            ) : (
              <button className="button subtle" onClick={onAdd}>
                <Plus size={16} /> Add to library
              </button>
            )}
          </div>
        </div>
      </section>
      <div className="detail-body">
        <div className="detail-main">
          <div className="panel release-info">
            <strong>
              {data?.details?.release_date?.date
                ? `Released on ${data.details.release_date.date}`
                : game.title}
            </strong>
            <p>
              {data?.details?.publishers?.length
                ? `Published by ${data.details.publishers.join(", ")}`
                : `${game.shop.toUpperCase()} catalogue`}
            </p>
          </div>
          {(screenshots.length > 0 || trailerUrl) && (
            <div className="screenshots">
              {mature ? (
                <div className="mature-notice">
                  <h3>Mature content</h3>
                  <p>
                    This game is rated for ages 18 and above. Its trailers and
                    screenshots may contain mature content.
                  </p>
                  <button
                    className="button subtle"
                    onClick={() => setMatureAccepted(true)}
                  >
                    Show media
                  </button>
                </div>
              ) : (
                <>
                  {showTrailer && trailerUrl ? (
                    <video
                      className="main-screenshot game-trailer"
                      src={trailerUrl}
                      poster={movie?.thumbnail}
                      controls
                      muted
                      autoPlay={content.autoplayTrailers}
                      playsInline
                      preload="metadata"
                    />
                  ) : (
                    <img
                      className="main-screenshot"
                      src={screenshots[shot]?.path_full || movie?.thumbnail}
                      alt={`${game.title} screenshot ${shot + 1}`}
                    />
                  )}
                  <HScroller
                    className="screenshot-strip"
                    label="Scroll screenshots"
                  >
                    {trailerUrl && (
                      <button
                        className={showTrailer ? "selected" : ""}
                        aria-label="Play game trailer"
                        onClick={() => setShowTrailer(true)}
                      >
                        {movie?.thumbnail ? (
                          <img src={movie.thumbnail} alt="" />
                        ) : (
                          <Play size={24} />
                        )}
                        <span className="trailer-label">Trailer</span>
                      </button>
                    )}
                    {screenshots.slice(0, 12).map((image, index) => (
                      <button
                        className={
                          !showTrailer && shot === index ? "selected" : ""
                        }
                        key={image.path_full}
                        onClick={() => {
                          setShowTrailer(false);
                          setShot(index);
                        }}
                        aria-label={`View screenshot ${index + 1}`}
                      >
                        <img src={image.path_thumbnail} alt="" />
                      </button>
                    ))}
                  </HScroller>
                </>
              )}
            </div>
          )}
          <section className="panel">
            <h2>About {game.title}</h2>
            <p className="game-summary">
              {short(data?.details?.short_description) ||
                (game.shop === "custom"
                  ? "A local game connected to your Noir library. Launch it from Noir to track playtime and synchronize supported save files."
                  : "Game information is provided by the original catalogue. Choose a release above to see its source and download links.")}
            </p>
          </section>
          <MoreLikeThis game={game} data={data} onOpen={onOpenGame} />
        </div>
        <aside className="detail-side">
          <section className="panel">
            <h3>Download sources</h3>
            <p>{sources.filter((s) => s.enabled).length} providers enabled</p>
            {Array.from(
              new Set(data?.repacks.map((r) => r.downloadSourceName) ?? []),
            ).map((name) => (
              <div className="provider-line" key={name}>
                <Download size={14} />
                {name}
              </div>
            ))}
            <button className="button subtle small" onClick={onSources}>
              <Settings size={14} />
              Manage sources
            </button>
          </section>
          <GameProgress
            user={user}
            gameId={`${game.shop}:${game.objectId}`}
            inLibrary={member || tracked}
            sessions={sessions}
            playing={playing}
          />
          <GameFacts game={game} data={data} />
        </aside>
      </div>
      {options && (
        <DownloadOptions
          game={game}
          user={user}
          repacks={data?.repacks ?? []}
          sources={sources}
          onClose={closeOptions}
          onStarted={() => {
            setOptions(false);
            onStarted();
          }}
          onSources={onSources}
        />
      )}
    </div>
  );
}
function DownloadOptions({
  game,
  user,
  repacks,
  sources,
  onClose,
  onStarted,
  onSources,
}: {
  game: CatalogueGame;
  user?: string;
  repacks: Repack[];
  sources: Source[];
  onClose: () => void;
  onStarted: () => void;
  onSources: () => void;
}) {
  const [filter, setFilter] = useState(""),
    [provider, setProvider] = useState(""),
    [repack, setRepack] = useState<Repack | null>(null),
    [uri, setUri] = useState(""),
    [direct, setDirect] = useState(""),
    [dir, setDir] = useState(""),
    [gamesDir, setGamesDir] = useState(""),
    [autoPrepare, setAutoPrepare] = useState(true),
    [autoInstall, setAutoInstall] = useState(true),
    [pending, setPending] = useState(false),
    [error, setError] = useToastMessage("error");
  useEffect(() => {
    native<{
      downloadDir: string;
      gamesDir: string;
      autoPrepare: boolean;
      autoInstall: boolean;
    }>("download_config")
      .then((v) => {
        setDir(v.downloadDir);
        setGamesDir(v.gamesDir || v.downloadDir);
        setAutoPrepare(v.autoPrepare ?? true);
        setAutoInstall(v.autoInstall ?? true);
      })
      .catch((e) => setError(message(e)));
  }, []);
  const choose = async () => {
    const result = await open({
      directory: true,
      multiple: false,
      title: "Choose download destination",
    });
    if (typeof result === "string") setDir(result);
  };
  const start = async () => {
    setPending(true);
    setError("");
    try {
      await native("download_start", {
        title: game.title,
        gameId: `${game.shop}:${game.objectId}`,
        source: repack?.downloadSourceName,
        uri: direct.trim() || uri,
        dir,
        autoPrepare,
        autoInstall: autoPrepare && autoInstall,
        gamesDir,
        user,
        image: art(game),
        password: repack?.filePassword || "",
      });
      onStarted();
    } catch (e) {
      setError(message(e));
    } finally {
      setPending(false);
    }
  };
  const close = useCallback(() => {
    if (!pending) onClose();
  }, [pending, onClose]);
  return (
    <Modal
      title={repack ? "Download settings" : "Download options"}
      onClose={close}
    >
      <p className="modal-intro">
        {repack ? repack.title : "Choose the release you want to download."}
      </p>
      {!repack ? (
        <>
          <div className="release-filters">
            <input
              aria-label="Filter releases"
              placeholder="Filter releases"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
            <select
              aria-label="Filter by source"
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
            >
              <option value="">All sources</option>
              {sources
                .filter((s) => s.enabled)
                .map((s) => (
                  <option key={s.url} value={s.id ?? s.name}>
                    {s.name}
                  </option>
                ))}
            </select>
          </div>
          <div className="release-list">
            {repacks
              .filter(
                (r) =>
                  (!provider ||
                    r.downloadSourceId === provider ||
                    r.downloadSourceName === provider) &&
                  r.title.toLowerCase().includes(filter.toLowerCase()),
              )
              .map((r) => (
                <button
                  key={r.id}
                  className="release-option"
                  onClick={() => {
                    setRepack(r);
                    setError("");
                    setUri(
                      r.uris.find(
                        (u) =>
                          u.startsWith("magnet:") &&
                          !r.unavailableUris?.includes(u),
                      ) ??
                        r.uris.find((u) => !r.unavailableUris?.includes(u)) ??
                        "",
                    );
                  }}
                >
                  <strong>{r.title}</strong>
                  <span>
                    {r.fileSize} - {r.downloadSourceName} -{" "}
                    {new Date(r.uploadDate).toLocaleDateString()}
                  </span>
                </button>
              ))}
            {!repacks.length && (
              <div className="inline-empty">
                <p>
                  No matching releases were returned by your enabled sources.
                </p>
                <button className="button subtle" onClick={onSources}>
                  Manage sources
                </button>
              </div>
            )}
          </div>
        </>
      ) : (
        <>
          <label className="field">
            <span>Download method / mirror</span>
            <select
              value={uri}
              onChange={(e) => {
                setUri(e.target.value);
                setDirect("");
              }}
            >
              {repack.uris.map((u, i) => (
                <option
                  key={u}
                  value={u}
                  disabled={repack.unavailableUris?.includes(u)}
                >
                  {target(u)}
                  {repack.uris.filter((v) => target(v) === target(u)).length > 1
                    ? ` - Link ${i + 1}`
                    : ""}
                  {repack.unavailableUris?.includes(u)
                    ? " (reported unavailable)"
                    : ""}
                </option>
              ))}
            </select>
          </label>
          {uri && !uri.startsWith("magnet:") && (
            <div className="host-options">
              <button
                className="button subtle small"
                disabled={pending}
                onClick={() =>
                  native("open_url", { url: uri }).catch((e) =>
                    setError(message(e)),
                  )
                }
              >
                <ExternalLink size={14} />
                Open host page
              </button>
              <label className="field">
                <span>Direct file URL (optional)</span>
                <input
                  value={direct}
                  onChange={(e) => setDirect(e.target.value)}
                  placeholder="Use this if the host requires a browser download link"
                />
              </label>
            </div>
          )}
          <label className="field">
            <span>Downloads path</span>
            <div className="input-action">
              <input
                value={dir}
                onChange={(e) => setDir(e.target.value)}
                disabled={pending}
              />
              <button
                className="icon-button"
                aria-label="Choose download folder"
                disabled={pending}
                onClick={() => choose().catch((e) => setError(message(e)))}
              >
                <FolderOpen size={18} />
              </button>
            </div>
            <small>Noir creates a separate folder for this release.</small>
          </label>
          <div className="settings-checks download-preparation">
            <label className="settings-check">
              <input
                type="checkbox"
                checked={autoPrepare}
                disabled={pending}
                onChange={(e) => setAutoPrepare(e.target.checked)}
              />
              Automatically prepare game files after download
            </label>
            {autoPrepare && (
              <label className="settings-check">
                <input
                  type="checkbox"
                  checked={autoInstall}
                  disabled={pending}
                  onChange={(event) => setAutoInstall(event.target.checked)}
                />
                Run setup automatically when needed
              </label>
            )}
          </div>
          {autoPrepare && (
            <label className="field">
              <span>Game files folder</span>
              <div className="input-action">
                <input
                  value={gamesDir}
                  onChange={(e) => setGamesDir(e.target.value)}
                  disabled={pending}
                />
                <button
                  className="icon-button"
                  aria-label="Choose game files folder"
                  disabled={pending}
                  onClick={async () => {
                    try {
                      const folder = await open({
                        directory: true,
                        multiple: false,
                        title: "Choose game files folder",
                      });
                      if (typeof folder === "string") setGamesDir(folder);
                    } catch (e) {
                      setError(message(e));
                    }
                  }}
                >
                  <FolderOpen size={18} />
                </button>
              </div>
              <small>
                Supported archives are extracted and ready-to-play games are
                connected automatically. Setup programs are detected for
                installation.
              </small>
            </label>
          )}
          {repack.filePassword && (
            <p className="muted">
              Archive password provided by source:{" "}
              <code>{repack.filePassword}</code>
            </p>
          )}
          <div className="modal-actions">
            <button
              className="button subtle"
              disabled={pending}
              onClick={() => {
                setRepack(null);
                setError("");
              }}
            >
              Choose another release
            </button>
            <button
              className="button primary"
              disabled={pending || !uri || !dir}
              onClick={start}
            >
              <Download size={16} />
              {pending ? "Starting..." : "Start download"}
            </button>
          </div>
        </>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </Modal>
  );
}

export function SourcesPanel({
  sources,
  onChange,
}: {
  sources: Source[];
  onChange: (sources: Source[]) => void;
}) {
  const [pending, setPending] = useState(false),
    [error, setError] = useToastMessage("error"),
    [adding, setAdding] = useState(false),
    [name, setName] = useState(""),
    [url, setUrl] = useState(""),
    [confirm, setConfirm] = useState<Source | null>(null);
  const closeAdd = useCallback(() => setAdding(false), []),
    closeConfirm = useCallback(() => setConfirm(null), []);
  const run = async (action: string, input: Record<string, unknown> = {}) => {
    setPending(true);
    setError("");
    try {
      onChange(await native<Source[]>(action, input));
    } catch (e) {
      setError(message(e));
    } finally {
      setPending(false);
    }
  };
  return (
    <section className="source-settings">
      <h1>Download sources</h1>
      <p>
        Noir fetches matching download links from these providers through the
        original catalogue.
      </p>
      <div className="source-toolbar">
        <button
          className="button subtle"
          disabled={pending}
          onClick={() => run("source_sync", { force: true })}
        >
          <RefreshCw size={16} className={pending ? "spin" : ""} />
          {pending ? "Syncing sources..." : "Sync sources"}
        </button>
        <button
          className="button subtle"
          disabled={pending}
          onClick={() => {
            setName("");
            setUrl("");
            setAdding(true);
          }}
        >
          <Plus size={16} />
          Add source
        </button>
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="source-list">
        {sources.map((source) => (
          <article className="source-row" key={source.url}>
            <div className="source-info">
              <h3>
                {source.name}
                <span
                  className={source.id ? "source-state ready" : "source-state"}
                >
                  {source.id ? "Indexed" : "Pending sync"}
                </span>
                {source.builtin && (
                  <span className="source-state builtin">Built-in</span>
                )}
              </h3>
              <small>
                {source.downloadCount.toLocaleString()} releases
                {source.syncedAt
                  ? ` - Synced ${new Date(source.syncedAt).toLocaleString()}`
                  : ""}
              </small>
              {source.error && <p className="form-error">{source.error}</p>}
            </div>
            <label className="source-enable">
              <input
                type="checkbox"
                aria-label={`Enable ${source.name}`}
                checked={source.enabled}
                disabled={pending}
                onChange={(e) =>
                  run("source_toggle", {
                    url: source.url,
                    enabled: e.target.checked,
                  })
                }
              />
              <span>{source.enabled ? "Enabled" : "Disabled"}</span>
            </label>
            {source.builtin ? (
              <span className="icon-button-spacer" aria-hidden="true" />
            ) : (
              <button
                className="icon-button"
                disabled={pending}
                aria-label={`Remove ${source.name}`}
                onClick={() => setConfirm(source)}
              >
                <Trash2 size={17} />
              </button>
            )}
          </article>
        ))}
      </div>
      {!sources.length && (
        <div className="empty">
          <p>No sources configured.</p>
        </div>
      )}
      {adding && (
        <Modal title="Add download source" onClose={closeAdd}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setPending(true);
              setError("");
              try {
                const added = await native<Source[]>("source_add", {
                  name,
                  url,
                });
                onChange(added);
                setAdding(false);
                onChange(
                  await native<Source[]>("source_sync", { force: true }),
                );
              } catch (e) {
                setError(message(e));
              } finally {
                setPending(false);
              }
            }}
          >
            <label className="field">
              <span>Name (optional)</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={pending}
              />
            </label>
            <label className="field">
              <span>HTTPS JSON source URL</span>
              <input
                type="url"
                required
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                disabled={pending}
              />
            </label>
            <button className="button primary full" disabled={pending}>
              {pending ? "Adding source..." : "Add source"}
            </button>
            {error && <p className="form-error">{error}</p>}
          </form>
        </Modal>
      )}
      {confirm && (
        <Modal title="Remove this source?" onClose={closeConfirm}>
          <p className="modal-intro">
            {confirm.name} will be removed from Noir. Existing downloaded
            files are kept.
          </p>
          <div className="modal-actions">
            <button className="button subtle" onClick={closeConfirm}>
              Cancel
            </button>
            <button
              className="button danger"
              disabled={pending}
              onClick={async () => {
                await run("source_remove", { url: confirm.url });
                setConfirm(null);
              }}
            >
              Remove source
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
export function DownloadPreferences() {
  return <DownloadSettings general />;
}
export function DownloadsView({
  onOpen,
  isPlaying,
  playPending,
  onPlay,
  onSettings,
  onConnect,
}: {
  onOpen: (job: DownloadJob) => void;
  isPlaying: (gameId: string) => boolean;
  playPending: boolean;
  onPlay: (gameId: string) => void;
  onSettings: () => void;
  onConnect: (gameId: string) => void;
}) {
  const { jobs, refresh, showMegabytes: speedInMegabytes } = useDownloads();
  const [error, setError] = useToastMessage("error"),
    [pending, setPending] = useState(false),
    [files, setFiles] = useState<{
      installers: string[];
      archives: string[];
    } | null>(null),
    [selected, setSelected] = useState<DownloadJob | null>(null),
    [notice, setNotice] = useToastMessage("success");
  const [filter, setFilter] = useState("");
  const [historyLimit, setHistoryLimit] = useState(8);
  const history = jobs.filter(downloadHistory).slice().reverse();
  const active = jobs
    .filter((job) => !downloadHistory(job))
    .slice()
    .reverse();
  const matches = (job: DownloadJob) =>
    `${job.title} ${job.source}`
      .toLowerCase()
      .includes(filter.trim().toLowerCase());
  const visibleHistory = history.filter(matches);
  const [removing, setRemoving] = useState<{ job?: DownloadJob } | null>(null);
  const [wipe, setWipe] = useState({ downloads: false, game: false });
  const askRemove = (job?: DownloadJob) => {
    setWipe({ downloads: false, game: false });
    setRemoving({ job });
  };
  const removeHistory = async (job?: DownloadJob) => {
    setPending(true);
    setError("");
    try {
      const result = await native<{
        removed: number;
        deleted: number;
        failed: string[];
      }>("download_history_remove", {
        ...(job ? { gid: job.gid } : { all: true }),
        deleteDownloads: wipe.downloads,
        deleteGame: wipe.game,
      });
      await refresh();
      setRemoving(null);
      if (result.failed?.length)
        setError(`Could not delete: ${result.failed.join("; ")}`);
      setNotice(
        `${result.removed} ${result.removed === 1 ? "history entry" : "history entries"} removed. ${
          result.deleted
            ? `${result.deleted} folder${result.deleted === 1 ? "" : "s"} deleted from disk.`
            : "Files kept on disk."
        }`,
      );
    } catch (error) {
      setError(message(error));
    } finally {
      setPending(false);
    }
  };
  const card = (job: DownloadJob) => (
    <DownloadCard
      key={job.gid}
      job={job}
      pending={pending}
      megabytes={speedInMegabytes}
      onOpen={onOpen}
      playing={isPlaying(job.gameId)}
      playPending={playPending}
      onControl={control}
      onFiles={manage}
      onPlay={onPlay}
      onConnect={onConnect}
      onRemove={askRemove}
    />
  );
  const closeFiles = useCallback(() => {
    if (!pending) {
      setFiles(null);
      setSelected(null);
    }
  }, [pending]);
  const control = async (job: DownloadJob, command: string) => {
    setPending(true);
    setError("");
    try {
      await native("download_action", { gid: job.gid, command });
      await refresh();
    } catch (e) {
      setError(message(e));
    } finally {
      setPending(false);
    }
  };
  const manage = async (job: DownloadJob) => {
    setPending(true);
    setError("");
    try {
      setFiles(await native("download_files", { gid: job.gid }));
      setSelected(job);
    } catch (e) {
      setError(message(e));
    } finally {
      setPending(false);
    }
  };
  return (
    <div className="downloads-view">
      <HydraDownloads
        jobs={jobs}
        onSettings={onSettings}
        onClear={() => askRemove()}
        canClear={history.some(canRemoveHistory)}
        c={{
          pending,
          megabytes: speedInMegabytes,
          playing: isPlaying,
          playPending,
          onControl: control,
          onFiles: manage,
          onPlay,
          onOpen,
          onConnect,
          onRemove: askRemove,
        }}
      />
      {removing && (
        <Modal
          title="Remove from history"
          onClose={() => !pending && setRemoving(null)}
        >
          <div className="ach-modal-body">
            <p className="modal-intro" style={{ padding: 0 }}>
              {removing.job
                ? `Remove ${removing.job.title} from your download history?`
                : "Remove all finished downloads from your history?"}
            </p>
            <label className="checkbox-field">
              <input
                type="checkbox"
                checked={wipe.downloads}
                onChange={(e) =>
                  setWipe({ ...wipe, downloads: e.target.checked })
                }
              />
              <span>
                Also delete the downloaded files from disk
                {removing.job?.dir && (
                  <small className="wipe-path">{removing.job.dir}</small>
                )}
              </span>
            </label>
            {(!removing.job || removing.job.preparation?.root) && (
              <label className="checkbox-field">
                <input
                  type="checkbox"
                  checked={wipe.game}
                  onChange={(e) => setWipe({ ...wipe, game: e.target.checked })}
                />
                <span>
                  Also delete the installed game folder
                  {removing.job?.preparation?.root && (
                    <small className="wipe-path">
                      {removing.job.preparation.root}
                    </small>
                  )}
                </span>
              </label>
            )}
            {(wipe.downloads || wipe.game) && (
              <p className="form-error" role="alert">
                Deleted files cannot be recovered. Your save files and cloud
                backups are not affected.
              </p>
            )}
            <div className="modal-actions">
              <button
                className="button subtle"
                disabled={pending}
                onClick={() => setRemoving(null)}
              >
                Cancel
              </button>
              <button
                className={
                  wipe.downloads || wipe.game
                    ? "button danger"
                    : "button primary"
                }
                disabled={pending}
                onClick={() => void removeHistory(removing.job)}
              >
                {pending
                  ? "Removing..."
                  : wipe.downloads || wipe.game
                    ? "Remove and delete files"
                    : "Remove from history"}
              </button>
            </div>
          </div>
        </Modal>
      )}
      {files && selected && (
        <Modal title="Downloaded files" onClose={closeFiles}>
          <p className="modal-intro">
            Prepared game files are detected automatically. Choose an installer
            here when a setup program is required, or extract an archive
            manually.
          </p>
          {files.archives.map((file) => (
            <div className="installer-file" key={file}>
              <span>{file.split(/[\\/]/).pop()}</span>
              <button
                className="button subtle small"
                disabled={pending}
                onClick={async () => {
                  setPending(true);
                  setError("");
                  try {
                    const result = await native<{ folder: string }>(
                      "download_extract",
                      { gid: selected.gid, file },
                    );
                    setNotice(`Extracted to ${result.folder}`);
                    setFiles(
                      await native("download_files", { gid: selected.gid }),
                    );
                  } catch (e) {
                    setError(message(e));
                  } finally {
                    setPending(false);
                  }
                }}
              >
                {pending ? "Working..." : "Extract archive"}
              </button>
            </div>
          ))}
          {files.installers.map((file) => (
            <div className="installer-file" key={file}>
              <span>{file.split(/[\\/]/).pop()}</span>
              <button
                className="button primary small"
                disabled={pending}
                onClick={async () => {
                  setPending(true);
                  setError("");
                  try {
                    await native("download_install", {
                      gid: selected.gid,
                      file,
                    });
                    setNotice(
                      "Installer launched. Complete its installation, then connect the game executable in your library.",
                    );
                    setFiles(null);
                    setSelected(null);
                  } catch (e) {
                    setError(message(e));
                  } finally {
                    setPending(false);
                  }
                }}
              >
                Run installer
              </button>
            </div>
          ))}
          {!files.installers.length && !files.archives.length && (
            <p className="muted">
              No Windows installer or supported archive found. Open the download
              folder to inspect its contents.
            </p>
          )}
          {error && <p className="form-error">{error}</p>}
        </Modal>
      )}
    </div>
  );
}
