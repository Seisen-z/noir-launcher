import type {
  ContentPreferences,
  NotificationPreferences,
} from "./preferences";
export type Game = {
  id: string;
  shop: string;
  object_id: string;
  title: string;
  image: string;
  favorite: boolean;
  updated_at: string;
  deleted: boolean;
};
export type Install = {
  executable: string;
  save_dir: string;
  arguments: string[];
  save_dirs?: string[];
  auto_cloud?: boolean;
};
export type PlaySession = {
  id: string;
  game_id: string;
  device_id: string;
  started_at: string;
  seconds: number;
};
export type Collection = { id: string; name: string; game_ids: string[] };
export type Preferences = {
  sort: string;
  start_page: string;
  content?: ContentPreferences;
  notifications?: NotificationPreferences;
  /** Steam connection metadata synced with the account (no credentials). */
  integrations?: unknown[];
  collections?: Collection[];
  updated_at: string;
};
export type Library = {
  games: Game[];
  installs: Record<string, Install>;
  sessions: PlaySession[];
  active: { session_id: string; game_id: string; pid: number }[];
  preferences: Preferences;
};
export type CatalogueGame = {
  objectId: string;
  shop: string;
  title: string;
  libraryImageUrl?: string;
  coverImageUrl?: string;
  genres?: string[];
  releaseYear?: number;
  downloadSources?: unknown[];
};
export type Catalogue = {
  edges: CatalogueGame[];
  count: number;
  cached: boolean;
  warning?: string;
};
export type Snapshot = {
  format?: number;
  content_hash?: string | null;
  locations?: string[];
  id: string;
  game_id: string;
  object_path: string;
  sha256: string;
  bytes: number;
  created_at: string;
};
export const emptyLibrary = (): Library => ({
  games: [],
  installs: {},
  sessions: [],
  active: [],
  preferences: {
    sort: "recent",
    start_page: "discover",
    updated_at: "1970-01-01T00:00:00.000Z",
  },
});

export type Source = {
  name: string;
  url: string;
  enabled: boolean;
  id: string | null;
  fingerprint: string | null;
  downloadCount: number;
  syncedAt: string | null;
  error: string | null;
  builtin?: boolean;
};
export type Repack = {
  id: string;
  title: string;
  uris: string[];
  unavailableUris?: string[];
  downloadSourceId: string;
  downloadSourceName: string;
  uploadDate: string;
  fileSize: string;
  filePassword?: string | null;
};
export type GameData = {
  assets: {
    libraryHeroImageUrl?: string;
    libraryImageUrl?: string;
    logoImageUrl?: string;
  };
  repacks: Repack[];
  details: {
    short_description?: string;
    required_age?: number | string;
    movies?: {
      name: string;
      thumbnail?: string;
      mp4?: { max?: string; 480?: string };
      webm?: { max?: string; 480?: string };
    }[];
    release_date?: { date: string };
    publishers?: string[];
    developers?: string[];
    screenshots?: { path_full: string; path_thumbnail: string }[];
    pc_requirements?: { minimum?: string; recommended?: string };
    controller_support?: string;
    genres?: { id?: string; description: string }[];
  } | null;
};
export type DownloadJob = {
  gid: string;
  image?: string;
  canRemove?: boolean;
  gameId: string;
  title: string;
  source: string;
  dir: string;
  status: string;
  completed: number;
  total: number;
  speed: number;
  uploadSpeed?: number;
  seeders?: number;
  connections: number;
  error?: string;
  createdAt: string;
  metadata: boolean;
  torrent?: boolean;
  transferComplete?: boolean;
  networkBlocked?: boolean;
  preparation?: {
    image?: string;
    enabled: boolean;
    state: string;
    message: string;
    root: string;
    executable: string;
    linked: boolean;
    installerTarget?: string;
    cleanupMessage?: string;
    shortcutPath?: string;
  };
};
