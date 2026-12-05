import { useState } from "react";
import { FolderSearch, Pencil, Plus, Trash2, Check, X } from "lucide-react";
import { Modal } from "./components";
import type { Collection, Game } from "./types";

/** Chips for the user's collections; the selected one can be edited or deleted. */
export function CollectionBar({
  collections,
  selected,
  busy,
  onSelect,
  onCreate,
  onDelete,
  onEdit,
  onScan,
}: {
  collections: Collection[];
  selected: string | null;
  busy: boolean;
  onSelect: (id: string | null) => void;
  onCreate: (name: string) => void;
  onDelete: (id: string) => void;
  onEdit: (id: string) => void;
  onScan: () => void;
}) {
  const [adding, setAdding] = useState(false),
    [name, setName] = useState("");
  const current = collections.find((c) => c.id === selected);
  const submit = () => {
    const text = name.trim();
    if (text) onCreate(text);
    setName("");
    setAdding(false);
  };
  return (
    <div className="collection-bar" aria-label="Collections">
      <button
        className={!selected ? "collection-chip active" : "collection-chip"}
        onClick={() => onSelect(null)}
      >
        All games
      </button>
      {collections.map((c) => (
        <button
          key={c.id}
          className={selected === c.id ? "collection-chip active" : "collection-chip"}
          onClick={() => onSelect(c.id)}
        >
          {c.name}
          <span className="collection-chip__count">{c.game_ids.length}</span>
        </button>
      ))}
      {adding ? (
        <span className="collection-new">
          <input
            autoFocus
            value={name}
            maxLength={40}
            placeholder="Collection name"
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") submit();
              if (e.key === "Escape") {
                setName("");
                setAdding(false);
              }
            }}
          />
          <button aria-label="Create collection" onClick={submit}>
            <Check size={14} />
          </button>
          <button
            aria-label="Cancel"
            onClick={() => {
              setName("");
              setAdding(false);
            }}
          >
            <X size={14} />
          </button>
        </span>
      ) : (
        <button
          className="collection-chip collection-chip--add"
          disabled={busy}
          onClick={() => setAdding(true)}
        >
          <Plus size={14} />
          New collection
        </button>
      )}
      <span className="collection-bar__spacer" />
      {current && (
        <>
          <button className="collection-chip" disabled={busy} onClick={() => onEdit(current.id)}>
            <Pencil size={14} />
            Choose games
          </button>
          <button
            className="collection-chip collection-chip--danger"
            disabled={busy}
            onClick={() => onDelete(current.id)}
          >
            <Trash2 size={14} />
            Delete
          </button>
        </>
      )}
      <button className="collection-chip" disabled={busy} onClick={onScan}>
        <FolderSearch size={14} />
        Scan folder
      </button>
    </div>
  );
}

/** Pick which library games belong to a collection. */
export function CollectionGames({
  collection,
  games,
  onSave,
  onClose,
}: {
  collection: Collection;
  games: Game[];
  onSave: (ids: string[]) => void;
  onClose: () => void;
}) {
  const [ids, setIds] = useState(new Set(collection.game_ids));
  const toggle = (id: string) => {
    const next = new Set(ids);
    if (!next.delete(id)) next.add(id);
    setIds(next);
  };
  return (
    <Modal title={`Games in ${collection.name}`} onClose={onClose}>
      <div className="scan-list">
        {games.map((g) => (
          <label className="scan-row" key={g.id}>
            <input type="checkbox" checked={ids.has(g.id)} onChange={() => toggle(g.id)} />
            <span>{g.title}</span>
          </label>
        ))}
        {!games.length && <p className="muted">Your library is empty.</p>}
      </div>
      <div className="modal-actions">
        <button className="button subtle" onClick={onClose}>
          Cancel
        </button>
        <button className="button primary" onClick={() => onSave([...ids])}>
          Save
        </button>
      </div>
    </Modal>
  );
}

export type ScanResult = {
  title: string;
  folder: string;
  executable: string;
  added: boolean;
  guess?: boolean;
};

/** Games found inside a folder; the user chooses which ones to add. */
export function ScanResults({
  folder,
  results,
  busy,
  onAdd,
  onClose,
}: {
  folder: string;
  results: ScanResult[];
  busy: boolean;
  onAdd: (items: ScanResult[]) => void;
  onClose: () => void;
}) {
  const fresh = results.filter((r) => !r.added);
  const skipped = results.length - fresh.length;
  const [ids, setIds] = useState(new Set(fresh.map((r) => r.folder)));
  const toggle = (id: string) => {
    const next = new Set(ids);
    if (!next.delete(id)) next.add(id);
    setIds(next);
  };
  return (
    <Modal title="Games found" onClose={onClose}>
      <p className="modal-intro">
        {fresh.length
          ? `Found ${fresh.length} new ${fresh.length === 1 ? "game" : "games"} in ${folder}. Choose which to add to your library.`
          : `No new games in ${folder}.`}
        {skipped > 0 && ` ${skipped} more ${skipped === 1 ? "is" : "are"} already in your library.`}
      </p>
      <div className="scan-list">
        {fresh.map((r) => (
          <label className="scan-row" key={r.folder}>
            <input
              type="checkbox"
              disabled={r.added}
              checked={!r.added && ids.has(r.folder)}
              onChange={() => toggle(r.folder)}
            />
            <span>
              {r.title}
              <small className="muted">{r.executable}</small>
            </span>
            {r.added ? (
              <em className="scan-badge">In library</em>
            ) : r.guess ? (
              <em className="scan-badge scan-badge--guess">Best guess</em>
            ) : null}
          </label>
        ))}
        {skipped > 0 && <h4 className="scan-heading">Already in your library</h4>}
        {results
          .filter((r) => r.added)
          .map((r) => (
            <div className="scan-row scan-row--done" key={r.folder}>
              <span>
                {r.title}
                <small className="muted">{r.executable}</small>
              </span>
              <em className="scan-badge">In library</em>
            </div>
          ))}
      </div>
      <div className="modal-actions">
        <button className="button subtle" onClick={onClose}>
          Close
        </button>
        <button
          className="button primary"
          disabled={busy || !ids.size}
          onClick={() => onAdd(fresh.filter((r) => ids.has(r.folder)))}
        >
          {busy ? "Adding..." : `Add ${ids.size || ""} ${ids.size === 1 ? "game" : "games"}`}
        </button>
      </div>
    </Modal>
  );
}
