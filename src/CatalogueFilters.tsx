import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { native } from "./native";
import type { Source } from "./types";

export type ExtraFilters = {
  tags: number[];
  developers: string[];
  publishers: string[];
  sources: string[];
  years: [number, number];
};
export const MIN_YEAR = 1970;
export const MAX_YEAR = new Date().getFullYear();
export const emptyExtra = (): ExtraFilters => ({
  tags: [],
  developers: [],
  publishers: [],
  sources: [],
  years: [MIN_YEAR, MAX_YEAR],
});
export const extraCount = (e: ExtraFilters) =>
  e.tags.length +
  e.developers.length +
  e.publishers.length +
  e.sources.length +
  (e.years[0] !== MIN_YEAR || e.years[1] !== MAX_YEAR ? 1 : 0);

type Lists = {
  genres: string[];
  tags: { name: string; id: number }[];
  developers: string[];
  publishers: string[];
};
let cached: Lists | null = null;

/** One collapsible filter box: title, a count badge, a search field and a scrolling checklist. */
function Section({
  title,
  dot,
  selected,
  total,
  children,
  defaultOpen = true,
}: {
  title: string;
  dot: string;
  selected: number;
  total?: number;
  children: React.ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="filter-panel cf-section">
      <button
        type="button"
        className="cf-head"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
        <i className="cf-dot" style={{ background: dot }} />
        <h3>{title}</h3>
        {(selected > 0 || total !== undefined) && (
          <span className="cf-badge">
            {selected ? `${selected} selected` : total?.toLocaleString()}
          </span>
        )}
      </button>
      {open && <div className="cf-body">{children}</div>}
    </div>
  );
}

function Checklist<T extends string | number>({
  items,
  selected,
  onToggle,
  label,
}: {
  items: { value: T; label: string }[];
  selected: T[];
  onToggle: (value: T) => void;
  label: string;
}) {
  const [text, setText] = useState("");
  const shown = useMemo(() => {
    const q = text.trim().toLowerCase();
    const picked = items.filter((i) => selected.includes(i.value));
    const rest = items.filter(
      (i) => !selected.includes(i.value) && (!q || i.label.toLowerCase().includes(q)),
    );
    return [...picked, ...rest.slice(0, 80)];
  }, [items, selected, text]);
  return (
    <>
      <small className="cf-count">{items.length.toLocaleString()} available</small>
      <input
        className="cf-search"
        placeholder="Filter..."
        aria-label={`Filter ${label}`}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="cf-list">
        {shown.map((i) => (
          <label key={String(i.value)} className="checkbox-field">
            <input
              type="checkbox"
              checked={selected.includes(i.value)}
              onChange={() => onToggle(i.value)}
            />
            {i.label}
          </label>
        ))}
        {!shown.length && <small className="muted">No matches.</small>}
      </div>
    </>
  );
}

const flip = <T,>(list: T[], value: T) =>
  list.includes(value) ? list.filter((x) => x !== value) : [...list, value];

export function CatalogueFilters({
  genres,
  onGenres,
  extra,
  onExtra,
  sources,
}: {
  genres: string[];
  onGenres: (value: string[]) => void;
  extra: ExtraFilters;
  onExtra: (value: ExtraFilters) => void;
  sources: Source[];
}) {
  const [lists, setLists] = useState<Lists | null>(cached);
  const [error, setError] = useState("");
  useEffect(() => {
    if (cached) return;
    let live = true;
    native<Lists>("catalogue_filters")
      .then((v) => {
        cached = v;
        if (live) setLists(v);
      })
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, []);
  const genreItems = useMemo(
    () => (lists?.genres ?? []).map((g) => ({ value: g, label: g })),
    [lists],
  );
  const tagItems = useMemo(
    () => (lists?.tags ?? []).map((t) => ({ value: t.id, label: t.name })),
    [lists],
  );
  const developerItems = useMemo(
    () => (lists?.developers ?? []).map((d) => ({ value: d, label: d })),
    [lists],
  );
  const publisherItems = useMemo(
    () => (lists?.publishers ?? []).map((d) => ({ value: d, label: d })),
    [lists],
  );
  const sourceItems = sources
    .filter((s) => s.enabled && s.id)
    .map((s) => ({ value: s.id as string, label: s.name }));
  const [from, to] = extra.years;
  const total = genres.length + extraCount(extra);
  return (
    <>
      {total > 0 && (
        <button
          className="button subtle small cf-clear"
          onClick={() => {
            onGenres([]);
            onExtra(emptyExtra());
          }}
        >
          Clear all filters ({total})
        </button>
      )}
      <Section title="Release Year" dot="#c9a34a" selected={from !== MIN_YEAR || to !== MAX_YEAR ? 1 : 0}>
        <small className="cf-count">Filter by release year</small>
        <div className="cf-years">
          <strong>{from}</strong>
          <strong>{to}</strong>
        </div>
        <div className="cf-range">
          <div className="cf-range__track">
            <div
              className="cf-range__fill"
              style={{
                left: `${((from - MIN_YEAR) / (MAX_YEAR - MIN_YEAR)) * 100}%`,
                right: `${100 - ((to - MIN_YEAR) / (MAX_YEAR - MIN_YEAR)) * 100}%`,
              }}
            />
          </div>
          <input
            type="range"
            aria-label="Earliest release year"
            min={MIN_YEAR}
            max={MAX_YEAR}
            value={from}
            onChange={(e) =>
              onExtra({ ...extra, years: [Math.min(+e.target.value, to), to] })
            }
          />
          <input
            type="range"
            aria-label="Latest release year"
            min={MIN_YEAR}
            max={MAX_YEAR}
            value={to}
            onChange={(e) =>
              onExtra({ ...extra, years: [from, Math.max(+e.target.value, from)] })
            }
          />
        </div>
      </Section>
      {error && !lists && <p className="form-error">Filter lists unavailable: {error}</p>}
      <Section title="Genres" dot="#8e5bd1" selected={genres.length} total={genreItems.length}>
        <Checklist
          label="genres"
          items={genreItems}
          selected={genres}
          onToggle={(v) => onGenres(flip(genres, v))}
        />
      </Section>
      <Section title="Tags" dot="#4f7f3a" selected={extra.tags.length} total={tagItems.length}>
        <Checklist
          label="tags"
          items={tagItems}
          selected={extra.tags}
          onToggle={(v) => onExtra({ ...extra, tags: flip(extra.tags, v) })}
        />
      </Section>
      <Section title="Download sources" dot="#c0763a" selected={extra.sources.length} total={sourceItems.length}>
        <Checklist
          label="download sources"
          items={sourceItems}
          selected={extra.sources}
          onToggle={(v) => onExtra({ ...extra, sources: flip(extra.sources, v) })}
        />
      </Section>
      <Section title="Developers" dot="#c43d6b" selected={extra.developers.length} total={developerItems.length} defaultOpen={false}>
        <Checklist
          label="developers"
          items={developerItems}
          selected={extra.developers}
          onToggle={(v) => onExtra({ ...extra, developers: flip(extra.developers, v) })}
        />
      </Section>
      <Section title="Publishers" dot="#2f7fb0" selected={extra.publishers.length} total={publisherItems.length} defaultOpen={false}>
        <Checklist
          label="publishers"
          items={publisherItems}
          selected={extra.publishers}
          onToggle={(v) => onExtra({ ...extra, publishers: flip(extra.publishers, v) })}
        />
      </Section>
    </>
  );
}
