import { useEffect, useState } from "react";
import { Check, ChevronDown, ChevronUp, Gamepad2, X } from "lucide-react";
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
        {open ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
        <h3>{title}</h3>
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

/** Games sharing this game's genres, from the same catalogue Discover uses. */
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
  const genres = (data?.details?.genres ?? [])
    .map((g) => g.description)
    .filter(Boolean)
    .slice(0, 2);
  const key = genres.join("|");
  useEffect(() => {
    setItems([]);
    if (game.shop !== "steam" || !genres.length) return;
    let live = true;
    native<{ edges: CatalogueGame[] }>("catalogue", {
      query: "",
      page: 1,
      genres,
    })
      .then(
        (value) =>
          live &&
          setItems(
            value.edges
              .filter(
                (g) =>
                  g.objectId !== game.objectId &&
                  (g.libraryImageUrl || g.coverImageUrl),
              )
              .slice(0, 3),
          ),
      )
      .catch(() => undefined);
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.shop, game.objectId, key]);
  if (!items.length) return null;
  return (
    <section className="more-like-this">
      <h2>More like this</h2>
      <div className="more-grid">
        {items.map((item) => (
          <button
            key={`${item.shop}:${item.objectId}`}
            onClick={() => onOpen(item)}
            aria-label={`Open ${item.title}`}
          >
            <Art
              src={item.libraryImageUrl || item.coverImageUrl || ""}
              title={item.title}
              portrait
            />
          </button>
        ))}
      </div>
    </section>
  );
}
