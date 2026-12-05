import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Gamepad2,
  X,
} from "lucide-react";
import { native } from "./native";
import { Art } from "./components";
import type { CatalogueGame, GameData } from "./types";

type Hltb = { title: string; accuracy: string; duration: string };
type Language = {
  elanguage: number;
  supported: boolean;
  full_audio: boolean;
  subtitles: boolean;
};
type Extras = { howLongToBeat: Hltb[] | null; languages: Language[] | null };

// Steam's ELanguage ids, checked against a game's published language table.
const LANGUAGE_NAMES: Record<number, string> = {
  0: "English",
  1: "German",
  2: "French",
  3: "Italian",
  4: "Korean",
  5: "Spanish - Spain",
  6: "Chinese (Simplified)",
  7: "Chinese (Traditional)",
  8: "Russian",
  9: "Thai",
  10: "Japanese",
  11: "Portuguese - Portugal",
  12: "Polish",
  13: "Danish",
  14: "Dutch",
  15: "Finnish",
  16: "Norwegian",
  17: "Swedish",
  18: "Hungarian",
  19: "Czech",
  20: "Romanian",
  21: "Turkish",
  22: "Portuguese - Brazil",
  23: "Bulgarian",
  24: "Greek",
  25: "Arabic",
  26: "Ukrainian",
  27: "Spanish - Latin America",
  28: "Vietnamese",
};

/** Steam requirement text is HTML; keep the list structure but nothing executable. */
export function requirementText(html = "") {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/li>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function Fold({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(true);
  return (
    <section className="panel fold-panel">
      <button
        className="fold-head"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <h3>{title}</h3>
        {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
      </button>
      {open && <div className="fold-body">{children}</div>}
    </section>
  );
}

export function GameFacts({
  game,
  data,
}: {
  game: CatalogueGame;
  data: GameData | null;
}) {
  const [extras, setExtras] = useState<Extras | null>(null),
    [tab, setTab] = useState<"minimum" | "recommended">("minimum");
  useEffect(() => {
    setExtras(null);
    if (game.shop !== "steam") return;
    let live = true;
    native<Extras>("game_extras", {
      shop: game.shop,
      objectId: game.objectId,
    })
      .then((value) => live && setExtras(value))
      .catch(() => live && setExtras({ howLongToBeat: null, languages: null }));
    return () => {
      live = false;
    };
  }, [game.shop, game.objectId]);
  const controller = data?.details?.controller_support;
  const requirements = data?.details?.pc_requirements;
  const available = (["minimum", "recommended"] as const).filter((key) =>
    requirementText(requirements?.[key]),
  );
  const shownTab = available.includes(tab) ? tab : available[0];
  const languages = (extras?.languages ?? [])
    .filter((l) => l.supported && LANGUAGE_NAMES[l.elanguage])
    .sort(
      (a, b) =>
        Number(b.full_audio) - Number(a.full_audio) || a.elanguage - b.elanguage,
    );
  return (
    <>
      {!!extras?.howLongToBeat?.length && (
        <Fold title="HowLongToBeat">
          <div className="hltb-list">
            {extras.howLongToBeat.map((item) => (
              <div className="hltb-item" key={item.title}>
                <strong>{item.title}</strong>
                <span>{item.duration}</span>
                <small>{item.accuracy}% accuracy</small>
              </div>
            ))}
          </div>
        </Fold>
      )}
      {(controller === "full" || controller === "partial") && (
        <Fold title="Controller support">
          <div className="controller-info">
            <Gamepad2 size={34} />
            <span
              className={
                controller === "full" ? "support-badge full" : "support-badge"
              }
            >
              {controller === "full" ? "FULL SUPPORT" : "PARTIAL SUPPORT"}
            </span>
            <p>
              {controller === "full"
                ? "Fully playable with a controller."
                : "Some parts of this game need a keyboard and mouse."}
            </p>
          </div>
        </Fold>
      )}
      {shownTab && (
        <Fold title="System requirements">
          {available.length > 1 && (
            <div className="req-tabs" role="tablist">
              {available.map((key) => (
                <button
                  key={key}
                  role="tab"
                  aria-selected={shownTab === key}
                  className={shownTab === key ? "active" : ""}
                  onClick={() => setTab(key)}
                >
                  {key === "minimum" ? "Minimum" : "Recommended"}
                </button>
              ))}
            </div>
          )}
          <p className="req-text">{requirementText(requirements?.[shownTab])}</p>
        </Fold>
      )}
      {languages.length > 0 && (
        <Fold title="Language">
          <table className="language-table">
            <thead>
              <tr>
                <th>Language</th>
                <th>Caption</th>
                <th>Audio</th>
              </tr>
            </thead>
            <tbody>
              {languages.map((l) => (
                <tr key={l.elanguage}>
                  <td>{LANGUAGE_NAMES[l.elanguage]}</td>
                  <td>
                    {l.subtitles ? (
                      <Check size={14} aria-label="Yes" />
                    ) : (
                      <X size={14} aria-label="No" />
                    )}
                  </td>
                  <td>
                    {l.full_audio ? (
                      <Check size={14} aria-label="Yes" />
                    ) : (
                      <X size={14} aria-label="No" />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Fold>
      )}
    </>
  );
}

const MAX_SIMILAR = 9;
type Candidate = CatalogueGame & { searchVector?: string };
type FilterLists = { tags: { name: string; id: number }[] };
/** Tag ids in a catalogue entry's search vector, most relevant (earliest position) first. */
function tagIdsOf(vector: string | undefined, known: Set<number>) {
  const found: { id: number; at: number }[] = [];
  for (const m of (vector ?? "").matchAll(/'(\d+)':(\d+)/g)) {
    const id = Number(m[1]);
    if (known.has(id)) found.push({ id, at: Number(m[2]) });
  }
  return found.sort((x, y) => x.at - y.at).map((f) => f.id);
}
/** Finds up to nine games that share this game's genres and tags, best match first. */
async function findSimilar(
  game: CatalogueGame,
  fallbackGenres: string[],
): Promise<CatalogueGame[]> {
  const lists = await native<FilterLists>("catalogue_filters").catch(() => null);
  const known = new Set((lists?.tags ?? []).map((t) => t.id));
  const own = await native<{ edges: Candidate[] }>("catalogue", {
    query: game.title,
    page: 1,
    genres: [],
  }).catch(() => null);
  const entry = own?.edges.find(
    (g) => g.shop === game.shop && g.objectId === game.objectId,
  );
  const genres = (entry?.genres?.length ? entry.genres : fallbackGenres).slice(0, 4);
  const tags = tagIdsOf(entry?.searchVector, known).slice(0, 8);
  if (!genres.length && !tags.length) return [];
  // Strictest first, then relax until there are enough games to rank.
  const attempts = [
    { genres: genres.slice(0, 3), tags: tags.slice(0, 3) },
    { genres: genres.slice(0, 2), tags: tags.slice(0, 2) },
    { genres: genres.slice(0, 2), tags: tags.slice(0, 1) },
    { genres: genres.slice(0, 2), tags: [] as number[] },
  ];
  const pool = new Map<string, Candidate>();
  for (const attempt of attempts) {
    const result = await native<{ edges: Candidate[] }>("catalogue", {
      query: "",
      page: 1,
      genres: attempt.genres,
      tags: attempt.tags,
    }).catch(() => null);
    for (const g of result?.edges ?? [])
      if (
        g.objectId !== game.objectId &&
        (g.libraryImageUrl || g.coverImageUrl)
      )
        pool.set(`${g.shop}:${g.objectId}`, g);
    if (pool.size >= MAX_SIMILAR * 2) break;
  }
  const score = (g: Candidate) => {
    const theirs = new Set(tagIdsOf(g.searchVector, known));
    const sharedTags = tags.filter((t) => theirs.has(t)).length;
    const sharedGenres = genres.filter((x) => g.genres?.includes(x)).length;
    return sharedTags * 3 + sharedGenres * 2;
  };
  return [...pool.values()]
    .map((g) => ({ g, s: score(g) }))
    .sort((x, y) => y.s - x.s)
    .slice(0, MAX_SIMILAR)
    .map((x) => x.g);
}

/** Games that share this game's genres and tags, in a slider with arrows (at most nine). */
export function MoreLikeThis({
  game,
  data,
  onOpen,
}: {
  game: CatalogueGame;
  data: GameData | null;
  onOpen: (game: CatalogueGame) => void;
}) {
  const [items, setItems] = useState<CatalogueGame[]>([]);
  const row = useRef<HTMLDivElement>(null);
  const fallback = (data?.details?.genres ?? [])
    .map((g) => g.description)
    .filter(Boolean);
  const key = fallback.join("|");
  useEffect(() => {
    setItems([]);
    if (game.shop !== "steam") return;
    let live = true;
    findSimilar(game, fallback)
      .then((list) => live && setItems(list))
      .catch(() => undefined);
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.shop, game.objectId, key]);
  if (!items.length) return null;
  const move = (direction: number) =>
    row.current?.scrollBy({
      left: direction * row.current.clientWidth * 0.85,
      behavior: "smooth",
    });
  return (
    <section className="more-like-this">
      <div className="more-head">
        <h2>More like this</h2>
        <div className="more-arrows">
          <button aria-label="Scroll similar games left" onClick={() => move(-1)}>
            <ChevronLeft size={18} />
          </button>
          <button aria-label="Scroll similar games right" onClick={() => move(1)}>
            <ChevronRight size={18} />
          </button>
        </div>
      </div>
      <div className="more-row" ref={row}>
        {items.map((item) => (
          <button
            className="more-card"
            key={`${item.shop}:${item.objectId}`}
            onClick={() => onOpen(item)}
            aria-label={`Open ${item.title}`}
          >
            <span className="more-card__art">
              <Art
                src={item.libraryImageUrl || item.coverImageUrl || ""}
                title={item.title}
                portrait
              />
            </span>
            <strong>{item.title}</strong>
            <small>{(item.genres ?? []).slice(0, 2).join(" · ")}</small>
          </button>
        ))}
      </div>
    </section>
  );
}
