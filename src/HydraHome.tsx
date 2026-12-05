import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, Search } from "lucide-react";
import { native } from "./native";
import type { CatalogueGame, GameData } from "./types";

type HomeGame = CatalogueGame & {
  description?: string;
  logoImageUrl?: string;
  libraryHeroImageUrl?: string;
};
type Feed = {
  featured: HomeGame | null;
  hot: HomeGame[];
  weekly: HomeGame[];
  achievements: HomeGame[];
};

/** Noir picks its own spotlight game instead of Hydra's. */
const SPOTLIGHT = { shop: "steam", objectId: "271590", title: "Grand Theft Auto V" };
const plain = (html?: string) =>
  (html ?? "").replace(/<[^>]*>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim();

let cache: { at: number; feed: Feed; key: string } | null = null;
const sourcesOf = (g: HomeGame) => (g.downloadSources ?? []) as string[];

/** Average colour of the hero art, used for the "View Details" button like Hydra does. */
function useAccent(src?: string) {
  const [accent, setAccent] = useState("#f0f1f7");
  useEffect(() => {
    if (!src) return;
    let live = true;
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 16;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(image, 0, 0, 16, 16);
        const data = ctx.getImageData(0, 0, 16, 16).data;
        let best = [240, 241, 247];
        let score = -1;
        for (let i = 0; i < data.length; i += 4) {
          const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
          const sat = Math.max(r, g, b) - Math.min(r, g, b);
          const light = (r + g + b) / 3;
          const s = sat * (light > 70 ? 1 : 0.2);
          if (s > score) {
            score = s;
            best = [r, g, b];
          }
        }
        if (live && score > 40) setAccent(`rgb(${best.join(",")})`);
      } catch {
        /* tainted canvas: keep the neutral button */
      }
    };
    image.src = src;
    return () => {
      live = false;
    };
  }, [src]);
  return accent;
}

function Row({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  const track = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ start: true, end: false });
  const measure = () => {
    const el = track.current;
    if (!el) return;
    const start = el.scrollLeft < 8;
    const end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 8;
    setEdge((old) => (old.start === start && old.end === end ? old : { start, end }));
  };
  useEffect(() => {
    measure();
    const el = track.current;
    if (!el) return;
    const watcher = new ResizeObserver(measure);
    watcher.observe(el);
    return () => watcher.disconnect();
  });
  const move = (dir: number) =>
    track.current?.scrollBy({
      left: dir * (track.current.clientWidth * 0.8),
      behavior: "smooth",
    });
  return (
    <section className="home-row">
      <header>
        <h2>{title}</h2>
        <div className="home-row__arrows">
          <button aria-label={`Scroll ${title} left`} onClick={() => move(-1)}>
            <ChevronLeft size={18} />
          </button>
          <button aria-label={`Scroll ${title} right`} onClick={() => move(1)}>
            <ChevronRight size={18} />
          </button>
        </div>
      </header>
      <div
        className="home-row__track"
        ref={track}
        onScroll={measure}
        data-start={edge.start}
        data-end={edge.end}
      >
        {children}
      </div>
    </section>
  );
}

const count = (g: HomeGame) => {
  const n = sourcesOf(g).length;
  return `${n} download source${n === 1 ? "" : "s"}`;
};

export function HydraHome({
  onGame,
  onSearch,
  sourceKey = "",
}: {
  sourceKey?: string;
  onGame: (game: CatalogueGame) => void;
  onSearch: () => void;
}) {
  const [feed, setFeed] = useState<Feed | null>(cache?.feed ?? null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (
      cache &&
      cache.key === sourceKey &&
      Date.now() - cache.at < 600_000 &&
      attempt === 0
    )
      return;
    let live = true;
    setError("");
    Promise.all([
      native<Feed>("home_feed", {}),
      native<GameData>("game_details", {
        shop: SPOTLIGHT.shop,
        objectId: SPOTLIGHT.objectId,
      }).catch(() => null),
    ])
      .then(([base, spotlight]) => {
        const value: Feed = {
          ...base,
          featured: {
            ...SPOTLIGHT,
            description: plain(spotlight?.details?.short_description),
            logoImageUrl: spotlight?.assets.logoImageUrl,
            libraryHeroImageUrl: spotlight?.assets.libraryHeroImageUrl,
            libraryImageUrl: spotlight?.assets.libraryImageUrl,
          },
        };
        cache = { at: Date.now(), feed: value, key: sourceKey };
        if (live) setFeed(value);
      })
      .catch((e) => live && setError(String((e as Error)?.message ?? e)));
    return () => {
      live = false;
    };
  }, [attempt, sourceKey]);
  const hero = feed?.featured ?? null;
  const accent = useAccent(hero?.libraryHeroImageUrl);
  if (!feed)
    return (
      <div className="hydra-home2">
        {error ? (
          <div className="empty">
            <h3>Home is unavailable</h3>
            <p>{error}</p>
            <button className="button subtle" onClick={() => setAttempt((n) => n + 1)}>
              Retry
            </button>
          </div>
        ) : (
          <div className="home-hero home-hero--loading" />
        )}
      </div>
    );
  return (
    <div className="hydra-home2">
      <button className="home-search" aria-label="Search the catalogue" onClick={onSearch}>
        <Search size={20} />
      </button>
      {hero && (
        <section className="home-hero">
          {hero.libraryHeroImageUrl && (
            <img className="home-hero__art" src={hero.libraryHeroImageUrl} alt="" />
          )}
          <div className="home-hero__shade" />
          <div className="home-hero__copy">
            {hero.logoImageUrl ? (
              <img className="home-hero__logo" src={hero.logoImageUrl} alt={hero.title} />
            ) : (
              <h1>{hero.title}</h1>
            )}
            <p>{hero.description}</p>
            <div className="home-hero__actions">
              <button
                className="home-hero__details"
                style={{ background: accent }}
                onClick={() => onGame(hero)}
              >
                View Details
              </button>
              <button className="home-hero__download" onClick={() => onGame(hero)}>
                <span>
                  <Download size={18} />
                </span>
                Download Game
              </button>
            </div>
          </div>
        </section>
      )}
      {feed.hot.length > 0 && (
        <Row title="Popular right now">
          {feed.hot.map((g) => (
            <button
              key={g.objectId}
              className="home-card home-card--portrait"
              onClick={() => onGame(g)}
            >
              <span className="home-card__art">
                <img src={g.coverImageUrl || g.libraryImageUrl} alt="" loading="lazy" />
              </span>
              <strong>{g.title}</strong>
              <small>{count(g)}</small>
            </button>
          ))}
        </Row>
      )}
      {feed.weekly.length > 0 && (
        <Row title="Rising this week">
          {feed.weekly.map((g) => (
            <button
              key={g.objectId}
              className="home-card home-card--wide"
              onClick={() => onGame(g)}
            >
              <span className="home-card__art">
                <img src={g.libraryImageUrl || g.coverImageUrl} alt="" loading="lazy" />
              </span>
              <strong>{g.title}</strong>
              <small>{count(g)}</small>
            </button>
          ))}
        </Row>
      )}
      {feed.achievements.length > 0 && (
        <section className="home-list">
          <h2>Hunt every trophy: toughest achievement lists</h2>
          <div className="home-list__grid">
            {feed.achievements.map((g) => (
              <button key={g.objectId} className="home-list__item" onClick={() => onGame(g)}>
                <span className="home-list__art">
                  <img src={g.libraryImageUrl || g.coverImageUrl} alt="" loading="lazy" />
                </span>
                <span className="home-list__text">
                  <strong>{g.title}</strong>
                  <small>{(g.genres ?? []).join(", ")}</small>
                  <span className="home-list__badges">
                    {sourcesOf(g).slice(0, 3).map((s) => (
                      <span key={s}>{s}</span>
                    ))}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
