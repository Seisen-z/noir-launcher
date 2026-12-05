import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  ArrowDownUp,
  Check,
  Clock3,
  Heart,
  Layers,
  ListFilter,
  Monitor,
  Play,
  Plus,
  Trash2,
  Trophy,
} from "lucide-react";
import { Art } from "./components";
import type { Game } from "./types";
import type { StatsOverview } from "./GameProgress";

const minutes = (seconds: number) => {
  const m = Math.floor(seconds / 60);
  if (m < 60) return `${m} ${m === 1 ? "minute" : "minutes"}`;
  const h = seconds / 3600;
  return `${h.toFixed(h < 10 ? 1 : 0)} hours`;
};

function Menu({
  label,
  icon,
  children,
  align = "left",
}: {
  label: string;
  icon: ReactNode;
  children: (close: () => void) => ReactNode;
  align?: "left" | "right";
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const key = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  return (
    <div className="library__menu" ref={root}>
      <button
        className="library__menu-button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {icon}
        {label}
      </button>
      {open && (
        <div className={`library__menu-panel ${align}`} role="menu">
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

export type LibraryCardProps = {
  game: Game;
  installed: boolean;
  playing: boolean;
  busy: boolean;
  seconds: number;
  showPlaytime: boolean;
  stats?: StatsOverview[string];
  onOpen: () => void;
  onPlay: () => void;
  onRemove: () => void;
  onFavorite: () => void;
  index: number;
};

export function LibraryCard({
  game,
  installed,
  playing,
  busy,
  seconds,
  showPlaytime,
  stats,
  onOpen,
  onPlay,
  onRemove,
  onFavorite,
  index,
}: LibraryCardProps) {
  const total = stats?.total ?? 0;
  const unlocked = stats?.unlocked ?? 0;
  const percent = total > 0 ? Math.min(100, Math.round((unlocked / total) * 100)) : 0;
  return (
    <article
      className="library-game-card"
      style={{ "--i": Math.min(index, 14) } as React.CSSProperties}
    >
      <button
        className="library-game-card__wrapper"
        onClick={onOpen}
        aria-label={`Open ${game.title} game page`}
      >
        <Art src={game.image} title={game.title} portrait />
        <div className="library-game-card__overlay">
          <div className="library-game-card__top-section">
            {showPlaytime ? (
              <span className="library-game-card__playtime">
                <Clock3 size={12} />
                {minutes(seconds)}
              </span>
            ) : (
              <span />
            )}
            {(playing || installed) && (
              <span className="library-game-card__installed-badge">
                <Check size={12} className="library-game-card__installed-icon" />
                <span className="library-game-card__installed-text">
                  {playing ? "Playing" : "Installed"}
                </span>
              </span>
            )}
          </div>
          {total > 0 && (
            <div className="library-game-card__achievements">
              <div className="library-game-card__achievement-header">
                <span className="library-game-card__achievements-gap">
                  <Trophy size={14} className="library-game-card__achievement-trophy" />
                  <span className="library-game-card__achievement-count">
                    {unlocked} / {total}
                  </span>
                </span>
                <span
                  className={
                    percent === 100
                      ? "library-game-card__achievement-percentage library-game-card__achievement-percentage--completed"
                      : "library-game-card__achievement-percentage"
                  }
                >
                  {percent}%
                </span>
              </div>
              <div className="library-game-card__achievement-progress">
                <div
                  className="library-game-card__achievement-bar"
                  style={{ transform: `scaleX(${percent / 100})` }}
                />
              </div>
            </div>
          )}
        </div>
      </button>
      <div className="library-game-card__hover-actions">
        <button
          className={
            game.favorite
              ? "library-game-card__icon-button active"
              : "library-game-card__icon-button"
          }
          aria-label={`Favorite ${game.title}`}
          disabled={busy}
          onClick={onFavorite}
        >
          <Heart size={16} fill={game.favorite ? "currentColor" : "none"} />
        </button>
        <button
          className="library-game-card__icon-button"
          aria-label={`Remove ${game.title} from library`}
          title="Remove from library"
          disabled={busy || playing}
          onClick={onRemove}
        >
          <Trash2 size={16} />
        </button>
      </div>
      {installed && (
      <button
        className="library-game-card__action-button"
        aria-label={`${playing ? "Playing" : "Play"} ${game.title}`}
        disabled={busy || playing}
        onClick={onPlay}
      >
        <Play size={16} fill="currentColor" />
      </button>
      )}
    </article>
  );
}

export type SortKey = "recent" | "title" | "playtime";
const SORTS: { value: SortKey; label: string }[] = [
  { value: "recent", label: "Recently played" },
  { value: "title", label: "Title (A-Z)" },
  { value: "playtime", label: "Most played" },
];

export function LibraryToolbar({
  installedOnly,
  favoritesOnly,
  sort,
  busy,
  canSort,
  onInstalledOnly,
  onFavoritesOnly,
  onSort,
  onAdd,
}: {
  installedOnly: boolean;
  favoritesOnly: boolean;
  sort: string;
  busy: boolean;
  canSort: boolean;
  onInstalledOnly: (value: boolean) => void;
  onFavoritesOnly: (value: boolean) => void;
  onSort: (value: SortKey) => void;
  onAdd: () => void;
}) {
  const sortLabel = SORTS.find((s) => s.value === sort)?.label ?? SORTS[0].label;
  const filtersActive = favoritesOnly ? 1 : 0;
  return (
    <div className="library__toolbar">
      <div className="category-filter" role="tablist" aria-label="Library category">
        <button
          role="tab"
          aria-selected={!installedOnly}
          className={!installedOnly ? "category-filter__item active" : "category-filter__item"}
          onClick={() => onInstalledOnly(false)}
        >
          <Layers size={16} />
          All
        </button>
        <button
          role="tab"
          aria-selected={installedOnly}
          className={installedOnly ? "category-filter__item active" : "category-filter__item"}
          onClick={() => onInstalledOnly(true)}
        >
          <Monitor size={16} />
          PC
        </button>
      </div>
      <Menu
        label={filtersActive ? `Filters (${filtersActive})` : "Filters"}
        icon={<ListFilter size={16} />}
      >
        {() => (
          <label className="library__menu-check">
            <input
              type="checkbox"
              checked={favoritesOnly}
              onChange={(e) => onFavoritesOnly(e.target.checked)}
            />
            Favorites only
          </label>
        )}
      </Menu>
      <div className="library__actions">
        <Menu label={sortLabel} icon={<ArrowDownUp size={16} />} align="right">
          {(close) =>
            SORTS.map((option) => (
              <button
                key={option.value}
                role="menuitemradio"
                aria-checked={sort === option.value}
                className={sort === option.value ? "library__menu-item active" : "library__menu-item"}
                disabled={!canSort || busy}
                onClick={() => {
                  onSort(option.value);
                  close();
                }}
              >
                {option.label}
                {sort === option.value && <Check size={14} />}
              </button>
            ))
          }
        </Menu>
        <button
          className="library__action library__action--icon"
          aria-label="Add a game"
          title="Add a game"
          disabled={busy}
          onClick={onAdd}
        >
          <Plus size={16} />
        </button>
        <button className="library__action library__action--primary" disabled={busy} onClick={onAdd}>
          <Plus size={16} />
          Add game
        </button>
      </div>
    </div>
  );
}
