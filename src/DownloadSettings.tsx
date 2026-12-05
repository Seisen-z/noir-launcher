import { useDownloads } from "./Downloads";
import { useToastMessage } from "./Toasts";
import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { FolderOpen, RefreshCw } from "lucide-react";
import { native } from "./native";
export const RECOMMENDED_TRACKERS = [
  "udp://tracker.cn.nyaa.net:6969/announce",
  "udp://tracker.dler.com:6969/announce",
  "udp://tracker.willy.pro:6969/announce",
  "udp://open.demonii.com:1337/announce",
  "udp://tracker.wildkat.net:6969/announce",
  "udp://tracker.alt.cx:6969/announce",
  "udp://v2.iperson.xyz:6969/announce",
  "udp://tracker-udp.gbitt.info:80/announce",
  "udp://tracker.opentrackr.org:1337/announce",
  "udp://kolankoalastree.newtrackon.co.nz:1337/announce",
  "udp://open.stealth.si:80/announce",
  "udp://tracker.qu.ax:6969/announce",
  "udp://tracker.torrents.observer:80/announce",
  "udp://tracker.nyaa.vc:6969/announce",
  "udp://mail.segso.net:6969/announce",
  "udp://tracker.torrent.eu.org:451/announce",
  "udp://tracker.corpscorp.online:80/announce",
  "udp://announce.augrains.com:6969/announce",
  "udp://open.ftorrent.com:443/announce",
  "udp://ns575949.ip-51-222-82.net:6969/announce",
  "udp://evan.im:6969/announce",
  "udp://tracker.peerfect.org:6969/announce",
  "udp://tracker.evergarden.uk:1914/announce",
  "udp://tr4ck3r.duckdns.org:6969/announce",
  "udp://torrent.tracker.durukanbal.com:6969/announce",
  "udp://tracker.opentrackr.com:6969/announce",
  "udp://tracker.transfur.org:6969/announce",
  "udp://discover.curiousfacts.blog:6969/announce",
  "udp://t1.itrus.su:1212/announce",
  "udp://su-data.com:6969/announce",
  "udp://tracker.fastpeer.top:6969/announce",
  "udp://tracker.ducks.party:1984/announce",
  "udp://bittorrent-tracker.e-n-c-r-y-p-t.net:1337/announce",
  "udp://stairs.lat:6969/announce",
  "udp://t2.itrus.su:1212/announce",
  "udp://tracker.nyaa.net:6969/announce",
  "udp://tracker.bunk.im:6969/announce",
  "udp://tracker.ilibr.org:6969/announce",
  "udp://t.overflow.biz:6969/announce",
  "udp://tracker.okade.pro:1337/announce",
  "udp://admin.52ywp.com:6969/announce",
  "https://t.213891.xyz:443/announce",
  "https://1.tracker.eu.org:443/announce",
  "https://tracker.yume-hatsuyuki.moe:443/announce",
  "https://tracker.7471.top:443/announce",
  "https://tracker.qingwapt.org:443/announce",
  "https://tracker.foreverpirates.co:443/announce",
  "http://tracker.mywaifu.best:6969/announce",
  "http://bt2.archive.org:6969/announce",
  "http://bt1.archive.org:6969/announce",
  "http://tracker.ipv6tracker.ru:80/announce",
  "https://004430.xyz:443/announce",
  "https://tracker.nekomi.cn:443/announce",
  "http://tracker.renfei.net:8080/announce",
  "https://tracker.augrains.com:443/announce",
  "http://tracker.23794.top:6969/announce",
  "http://tracker.internetwarriors.net:1337/announce",
  "http://wegkxfcivgx.ydns.eu:80/announce",
  "https://tracker.vectahosting.eu:443/announce",
  "http://tracker.dhitechnical.com:6969/announce",
  "udp://explodie.org:6969/announce",
  "udp://tracker.bittor.pw:1337/announce",
  "udp://zer0day.ch:1337/announce",
  "udp://tracker.ilibr.org:80/announce",
  "udp://tracker.internetwarriors.net:1337/announce",
  "http://tracker.dler.org:6969/announce",
  "http://open.touki.ru/announce.php",
  "http://tracker.opentrackr.org:1337/announce",
];
export type DownloadConfig = {
  downloadDir: string;
  gamesDir: string;
  autoPrepare: boolean;
  autoInstall: boolean;
  maxDownloadMbps: number;
  networkAdapter: string;
  seedAfterDownload: boolean;
  showMegabytes: boolean;
  deleteArchives: boolean;
  createShortcuts: boolean;
  appendTrackers: boolean;
  trackers: string;
  appendTrackersUrl: boolean;
  trackersUrl: string;
};
export const downloadDefaults: DownloadConfig = {
  downloadDir: "",
  gamesDir: "",
  autoPrepare: true,
  autoInstall: true,
  maxDownloadMbps: 0,
  networkAdapter: "",
  seedAfterDownload: false,
  showMegabytes: true,
  deleteArchives: false,
  createShortcuts: true,
  appendTrackers: true,
  trackers: RECOMMENDED_TRACKERS.join("\n"),
  appendTrackersUrl: false,
  trackersUrl: "",
};
export function DownloadSettings({ general = false }: { general?: boolean }) {
  const { refreshConfig } = useDownloads();
  const [config, setConfig] = useState(downloadDefaults),
    [adapters, setAdapters] = useState<{ name: string; address: string }[]>([]),
    [pending, setPending] = useState(false),
    [loaded, setLoaded] = useState(false),
    [error, setError] = useToastMessage("error"),
    [note, setNote] = useToastMessage("success");
  useEffect(() => {
    let active = true;
    native<Partial<DownloadConfig>>("download_config")
      .then((value) => {
        if (active) {
          setConfig({
            ...downloadDefaults,
            ...value,
            gamesDir: value.gamesDir || value.downloadDir || "",
          });
          setLoaded(true);
        }
      })
      .catch((error) => {
        if (active) setError(String(error));
      });
    if (!general)
      native<{ name: string; address: string }[]>("download_adapters")
        .then((value) => {
          if (active) setAdapters(value);
        })
        .catch((error) => {
          if (active) setError(String(error));
        });
    return () => {
      active = false;
    };
  }, [general]);
  const patch = (value: Partial<DownloadConfig>) =>
    setConfig((current) => ({ ...current, ...value }));
  const browse = async (field: "downloadDir" | "gamesDir") => {
    try {
      const folder = await open({ directory: true, multiple: false });
      if (typeof folder === "string") patch({ [field]: folder });
    } catch (error) {
      setError(String(error));
    }
  };
  const save = async () => {
    setPending(true);
    setError("");
    setNote("");
    try {
      const value = await native<DownloadConfig>("download_configure", {
        ...config,
        dir: config.downloadDir,
      });
      setConfig(value);
      await refreshConfig();
      setNote(
        "Settings saved. Adapter changes pause current transfers; resume them to use the selected adapter. Seeding, preparation, cleanup and trackers apply to new downloads.",
      );
    } catch (error) {
      setError(String(error));
    } finally {
      setPending(false);
    }
  };
  const check = (
    field: keyof DownloadConfig,
    label: string,
    disabled = false,
  ) => (
    <label className="settings-check">
      <input
        type="checkbox"
        checked={Boolean(config[field])}
        disabled={pending || !loaded || disabled}
        onChange={(event) => patch({ [field]: event.target.checked })}
      />
      {label}
    </label>
  );
  return (
    <section className="download-preferences">
      <h1>{general ? "General" : "Downloads"}</h1>
      {general ? (
        <>
          <h2>App basics</h2>
          {(
            [
              ["downloadDir", "Downloads path"],
              ["gamesDir", "Game files folder"],
            ] as const
          ).map(([field, label]) => (
            <label className="field" key={field}>
              <span>{label}</span>
              <div className="downloads-path">
                <input
                  value={config[field]}
                  disabled={pending || !loaded}
                  onChange={(event) => patch({ [field]: event.target.value })}
                />
                <button
                  className="button subtle"
                  disabled={pending || !loaded}
                  aria-label={
                    field === "downloadDir"
                      ? "Browse default downloads folder"
                      : "Browse default game files folder"
                  }
                  onClick={() => browse(field)}
                >
                  <FolderOpen size={17} />
                </button>
              </div>
            </label>
          ))}
          <h2>Appearance</h2>
          <div className="appearance-card">
            <span className="appearance-swatch" />
            <div>
              <strong>Noir dark</strong>
              <p>
                Compact sidebar, game artwork, catalogue list, and source-based
                downloads.
              </p>
            </div>
            <span className="source-state ready">Active</span>
          </div>
        </>
      ) : (
        <>
          <h2>Download behavior</h2>
          <label className="field">
            <span>Max download speed (Mbps)</span>
            <input
              type="number"
              min="0"
              step="0.1"
              value={config.maxDownloadMbps || ""}
              placeholder="Unlimited"
              disabled={pending || !loaded}
              onChange={(event) =>
                patch({ maxDownloadMbps: Number(event.target.value || 0) })
              }
            />
            <small>
              Set 0 or leave empty for unlimited speed. The limit is shared by
              all downloads.
            </small>
          </label>
          <label className="field">
            <span>Network adapter</span>
            <div className="adapter-select">
              <select
                value={config.networkAdapter}
                disabled={pending || !loaded}
                onChange={(event) =>
                  patch({ networkAdapter: event.target.value })
                }
              >
                <option value="">Default (all adapters)</option>
                {config.networkAdapter &&
                  !adapters.some(
                    (adapter) => adapter.address === config.networkAdapter,
                  ) && (
                    <option value={config.networkAdapter}>
                      Disconnected ({config.networkAdapter})
                    </option>
                  )}
                {adapters.map((adapter) => (
                  <option key={adapter.address} value={adapter.address}>
                    {adapter.name} ({adapter.address})
                  </option>
                ))}
              </select>
              <button
                className="button subtle"
                disabled={pending}
                aria-label="Refresh network adapters"
                onClick={() =>
                  native<typeof adapters>("download_adapters")
                    .then(setAdapters)
                    .catch((error) => setError(String(error)))
                }
              >
                <RefreshCw size={16} />
              </button>
            </div>
            <small>
              Connections use this adapter. Transfers pause if it disconnects.
              IPv6 and local peer discovery are disabled when an adapter is
              selected.
            </small>
          </label>
          <div className="settings-checks">
            {check("seedAfterDownload", "Seed after download completes")}
            {check("autoPrepare", "Extract and prepare files after download")}
            {check(
              "autoInstall",
              "Run game installers automatically when needed",
              !config.autoPrepare,
            )}
            {check(
              "showMegabytes",
              "Show download speed in megabytes per second",
            )}
            {check(
              "deleteArchives",
              "Delete archive files after successful extraction",
            )}
          </div>
          <p className="muted">
            Supported setup programs run unattended. Others may open a setup
            wizard or a Windows permission prompt. Keep Noir open until
            installation finishes. Archives are kept while seeding.
          </p>
          <h2>Trackers</h2>
          <p className="muted">
            Trackers help torrent clients find peers. These trackers are
            appended to new downloads.
          </p>
          {check(
            "appendTrackers",
            "Automatically append these trackers to new downloads",
          )}
          <button
            type="button"
            className="button subtle small"
            disabled={pending}
            onClick={() =>
              patch({
                appendTrackers: true,
                trackers: RECOMMENDED_TRACKERS.join("\n"),
              })
            }
          >
            Use recommended trackers ({RECOMMENDED_TRACKERS.length}, tested
            working)
          </button>
          <label className="field">
            <span className="sr-only">Tracker URLs</span>
            <textarea
              rows={5}
              value={config.trackers}
              disabled={pending || !config.appendTrackers}
              onChange={(event) => patch({ trackers: event.target.value })}
              placeholder={
                "udp://tracker.example.com:6969/announce\nhttps://tracker.example.org:443/announce"
              }
            />
          </label>
          {check(
            "appendTrackersUrl",
            "Automatically append trackers from a URL",
          )}
          <label className="field">
            <span>Tracker-list URL</span>
            <input
              type="url"
              value={config.trackersUrl}
              disabled={pending || !config.appendTrackersUrl}
              onChange={(event) => patch({ trackersUrl: event.target.value })}
              placeholder="https://example.com/trackers.txt"
            />
          </label>
        </>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <button
        className="button subtle"
        disabled={pending || !loaded || !config.downloadDir || !config.gamesDir}
        onClick={save}
      >
        {pending ? "Saving..." : "Save download settings"}
      </button>
    </section>
  );
}
