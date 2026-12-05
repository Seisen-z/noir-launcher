use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    time::Duration,
};
use tokio::{
    process::{Child, Command},
    sync::Mutex,
};
use uuid::Uuid;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    pub gid: String,
    pub game_id: String,
    pub title: String,
    #[serde(default)]
    pub image: String,
    pub source: String,
    pub uri: String,
    pub dir: String,
    pub created_at: String,
    pub status: String,
    pub completed: u64,
    pub total: u64,
    #[serde(default)]
    pub preparation: crate::preparation::Preparation,
    #[serde(default)]
    pub seed_after_download: bool,
    #[serde(default)]
    pub seeding_stopped: bool,
    #[serde(default = "default_prepare")]
    pub completion_notified: bool,
    #[serde(default)]
    pub transfer_complete: bool,
    #[serde(default)]
    pub network_blocked: bool,
    #[serde(default)]
    pub disk_error: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Config {
    pub download_dir: String,
    pub games_dir: String,
    pub auto_prepare: bool,
    pub auto_install: bool,
    pub max_download_mbps: f64,
    pub network_adapter: String,
    pub seed_after_download: bool,
    pub show_megabytes: bool,
    pub delete_archives: bool,
    pub create_shortcuts: bool,
    pub append_trackers: bool,
    pub trackers: String,
    pub append_trackers_url: bool,
    pub trackers_url: String,
}
impl Default for Config {
    fn default() -> Self {
        Self {
            download_dir: String::new(),
            games_dir: String::new(),
            auto_prepare: true,
            auto_install: true,
            max_download_mbps: 0.0,
            network_adapter: String::new(),
            seed_after_download: false,
            show_megabytes: true,
            delete_archives: false,
            create_shortcuts: true,
            append_trackers: true,
            trackers: crate::transfer_options::RECOMMENDED_TRACKERS.join("\n"),
            append_trackers_url: false,
            trackers_url: String::new(),
        }
    }
}
fn default_prepare() -> bool {
    true
}
struct Runtime {
    child: Child,
    url: String,
    secret: String,
}
pub struct Downloads {
    pub(crate) root: PathBuf,
    resources: PathBuf,
    config: Mutex<Config>,
    jobs: Mutex<Vec<Job>>,
    preparing: std::sync::atomic::AtomicBool,
    maintaining: std::sync::atomic::AtomicBool,
    runtime: Mutex<Option<Runtime>>,
    generation: std::sync::atomic::AtomicU64,
    recovery: Mutex<(
        Option<std::time::Instant>,
        std::collections::HashSet<String>,
    )>,
}
impl Downloads {
    pub fn new(root: PathBuf, resources: PathBuf, default_dir: PathBuf) -> Result<Self, String> {
        let mut config: Config = if root.join("download-config.json").exists() {
            crate::store::read_json(&root.join("download-config.json"))?
        } else {
            Config {
                download_dir: default_dir.to_string_lossy().into(),
                games_dir: String::new(),
                auto_prepare: true,
                auto_install: true,
                ..Default::default()
            }
        };
        if config.games_dir.is_empty() {
            config.games_dir = std::env::var_os("USERPROFILE")
                .map(PathBuf::from)
                .unwrap_or_else(|| default_dir.clone())
                .join("Games/Noir")
                .to_string_lossy()
                .into();
        }
        let mut jobs: Vec<Job> = if root.join("downloads.json").exists() {
            crate::store::read_json(&root.join("downloads.json"))?
        } else {
            Vec::new()
        };
        for job in &mut jobs {
            if matches!(
                job.preparation.state.as_str(),
                "extracting" | "scanning" | "installing"
            ) {
                job.preparation.state = "needs_attention".into();
                job.preparation.message =
                    "Preparation was interrupted. Choose Retry preparation to resume safely."
                        .into();
            }
        }
        Ok(Self {
            root,
            resources,
            config: Mutex::new(config),
            jobs: Mutex::new(jobs),
            preparing: std::sync::atomic::AtomicBool::new(false),
            maintaining: std::sync::atomic::AtomicBool::new(false),
            runtime: Mutex::new(None),
            generation: std::sync::atomic::AtomicU64::new(0),
            recovery: Mutex::new((None, std::collections::HashSet::new())),
        })
    }
    fn binary(&self, name: &str, file: &str) -> Result<PathBuf, String> {
        let adjacent = std::env::current_exe()
            .map_err(|e| e.to_string())?
            .parent()
            .ok_or("Missing app directory")?
            .join(name)
            .join(file);
        let bundled = self.resources.join(name).join(file);
        let development = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join(name)
            .join(file);
        [adjacent, bundled, development]
            .into_iter()
            .find(|p| p.is_file())
            .ok_or_else(|| {
                format!("Missing {name}/{file}. Keep Noir's resource folders beside the app.")
            })
    }
    async fn rpc(&self, method: &str, params: Vec<Value>) -> Result<Value, String> {
        let config = self.config.lock().await.clone();
        let mut runtime = self.runtime.lock().await;
        let restart = runtime
            .as_mut()
            .map(|r| r.child.try_wait().ok().flatten().is_some())
            .unwrap_or(true);
        if restart {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
            let port = listener.local_addr().map_err(|e| e.to_string())?.port();
            drop(listener);
            let secret = Uuid::new_v4().to_string();
            let session = self.root.join("aria2-session.txt");
            if !session.exists() {
                fs::write(&session, "").map_err(|e| e.to_string())?;
            }
            let mut command = Command::new(self.binary("aria2", "aria2c.exe")?);
            command
                .args([
                    "--enable-rpc=true",
                    "--rpc-listen-all=false",
                    "--rpc-allow-origin-all=false",
                    "--continue=true",
                    "--allow-overwrite=false",
                    "--auto-file-renaming=false",
                    "--check-integrity=true",
                    "--file-allocation=trunc",
                    "--max-concurrent-downloads=2",
                    "--max-connection-per-server=8",
                    "--split=8",
                    "--min-split-size=4M",
                    "--seed-ratio=0",
                    // Torrent tuning: keep looking for peers instead of settling at aria2's 50 KB/s trigger.
                    "--bt-request-peer-speed-limit=50M",
                    "--bt-max-peers=200",
                    "--bt-require-crypto=false",
                    "--bt-min-crypto-level=plain",
                    "--bt-save-metadata=true",
                    "--bt-load-saved-metadata=true",
                    "--bt-tracker-connect-timeout=8",
                    "--bt-tracker-timeout=15",
                    "--bt-detach-seed-only=true",
                    "--enable-peer-exchange=true",
                    "--disk-cache=128M",
                    "--max-overall-upload-limit=0",
                    "--max-upload-limit=0",
                    "--save-session-interval=5",
                    "--auto-save-interval=5",
                    "--pause=true",
                    "--console-log-level=error",
                    "--summary-interval=0",
                ])
                .arg(format!("--rpc-listen-port={port}"))
                .arg(format!("--rpc-secret={secret}"))
                .arg(format!("--stop-with-process={}", std::process::id()))
                .arg(format!("--save-session={}", session.display()))
                .arg(format!("--input-file={}", session.display()))
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .kill_on_drop(true);
            command.arg(format!(
                "--max-overall-download-limit={}",
                crate::transfer_options::bytes_per_second(config.max_download_mbps)?
            ));
            if !config.network_adapter.is_empty() {
                command
                    .arg(format!("--interface={}", config.network_adapter))
                    .arg(format!("--dht-listen-addr={}", config.network_adapter))
                    .args([
                        "--disable-ipv6=true",
                        "--enable-dht6=false",
                        "--bt-enable-lpd=false",
                    ]);
            }
            #[cfg(windows)]
            {
                command.creation_flags(0x08000000);
            }
            let child = command
                .spawn()
                .map_err(|e| format!("Could not start download engine: {e}"))?;
            *runtime = Some(Runtime {
                child,
                url: format!("http://127.0.0.1:{port}/jsonrpc"),
                secret,
            });
            self.generation
                .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            let client = reqwest::Client::builder()
                .no_proxy()
                .timeout(Duration::from_millis(500))
                .build()
                .map_err(|e| e.to_string())?;
            let started = std::time::Instant::now();
            let mut ready = false;
            while started.elapsed() < Duration::from_secs(8) {
                let current = runtime.as_ref().unwrap();
                if let Ok(response) = client.post(&current.url).json(&json!({"jsonrpc":"2.0","id":"ready","method":"aria2.getVersion","params":[format!("token:{}",current.secret)]})).send().await {
                    if let Ok(value) = response.json::<Value>().await {
                        if value["result"]["version"].is_string() { ready = true; break; }
                    }
                }
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
            if !ready {
                runtime.take();
                return Err("Download engine did not start".into());
            }
        }
        let r = runtime.as_ref().unwrap();
        let mut values = vec![json!(format!("token:{}", r.secret))];
        values.extend(params);
        let result:Value=reqwest::Client::builder().no_proxy().timeout(Duration::from_secs(8)).build().map_err(|e|e.to_string())?.post(&r.url).json(&json!({"jsonrpc":"2.0","id":Uuid::new_v4().to_string(),"method":method,"params":values})).send().await.map_err(|e|e.to_string())?.json().await.map_err(|e|e.to_string())?;
        if let Some(message) = result["error"]["message"].as_str() {
            return Err(message.into());
        }
        result
            .get("result")
            .cloned()
            .ok_or_else(|| "Download engine returned an invalid response".into())
    }
    pub async fn has_live_jobs(&self) -> bool {
        self.jobs
            .lock()
            .await
            .iter()
            .any(|j| matches!(j.status.as_str(), "active" | "waiting" | "seeding"))
    }
    pub async fn flush(&self) {
        if self.runtime.lock().await.is_none() {
            return;
        }
        let _ = self.list().await;
        let _ = self.rpc("aria2.saveSession", vec![]).await;
        let _ = self.rpc("aria2.shutdown", vec![]).await;
    }
    pub async fn config(&self) -> Config {
        self.config.lock().await.clone()
    }
    pub async fn configure(&self, input: &Value) -> Result<Config, String> {
        let current = self.config().await;
        let mut next = current.clone();
        if let Some(dir) = input["dir"].as_str() {
            validate_dir(dir)?;
            next.download_dir = dir.into();
        }
        if let Some(dir) = input["gamesDir"].as_str() {
            validate_dir(dir)?;
            next.games_dir = dir.into();
        }
        for (key, target) in [
            ("autoPrepare", &mut next.auto_prepare),
            ("autoInstall", &mut next.auto_install),
            ("seedAfterDownload", &mut next.seed_after_download),
            ("showMegabytes", &mut next.show_megabytes),
            ("deleteArchives", &mut next.delete_archives),
            ("createShortcuts", &mut next.create_shortcuts),
            ("appendTrackers", &mut next.append_trackers),
            ("appendTrackersUrl", &mut next.append_trackers_url),
        ] {
            if let Some(value) = input[key].as_bool() {
                *target = value;
            }
        }
        if let Some(value) = input["maxDownloadMbps"].as_f64() {
            crate::transfer_options::bytes_per_second(value)?;
            next.max_download_mbps = value;
        }
        if let Some(value) = input["networkAdapter"].as_str() {
            if !value.is_empty() {
                value
                    .parse::<std::net::Ipv4Addr>()
                    .map_err(|_| "Choose an IPv4 network adapter")?;
                if value != current.network_adapter && !crate::network::available(value)? {
                    return Err("The selected adapter is not connected".into());
                }
            }
            next.network_adapter = value.into();
        }
        if let Some(value) = input["trackers"].as_str() {
            crate::transfer_options::tracker_lines(value)?;
            next.trackers = value.into();
        }
        if let Some(value) = input["trackersUrl"].as_str() {
            if !value.is_empty() {
                let url = reqwest::Url::parse(value).map_err(|_| "Invalid tracker-list URL")?;
                if !["http", "https"].contains(&url.scheme()) {
                    return Err("Tracker lists must use HTTP or HTTPS".into());
                }
            }
            next.trackers_url = value.into();
        }
        if next.append_trackers_url && next.trackers_url.is_empty() {
            return Err("Enter the tracker-list URL first".into());
        }
        crate::store::atomic_json(&self.root.join("download-config.json"), &next)?;
        *self.config.lock().await = next.clone();
        let running = self.runtime.lock().await.is_some();
        if running && current.network_adapter != next.network_adapter {
            let _ = self.rpc("aria2.forcePauseAll", vec![]).await;
            let _ = self.rpc("aria2.saveSession", vec![]).await;
            let _ = self.rpc("aria2.shutdown", vec![]).await;
            if let Some(mut runtime) = self.runtime.lock().await.take() {
                if tokio::time::timeout(Duration::from_secs(5), runtime.child.wait())
                    .await
                    .is_err()
                {
                    let _ = runtime.child.kill().await;
                }
            }
        } else if running && current.max_download_mbps != next.max_download_mbps {
            self.rpc("aria2.changeGlobalOption",vec![json!({"max-overall-download-limit":crate::transfer_options::bytes_per_second(next.max_download_mbps)?.to_string()})]).await?;
        }
        Ok(next)
    }
    pub async fn guard_adapter(&self) -> Result<(), String> {
        let config = self.config().await;
        if config.network_adapter.is_empty()
            || crate::network::available(&config.network_adapter).unwrap_or(false)
        {
            return Ok(());
        }
        let mut jobs = self.jobs.lock().await;
        for job in jobs
            .iter_mut()
            .filter(|j| matches!(j.status.as_str(), "active" | "waiting" | "seeding"))
        {
            let _ = self.rpc("aria2.forcePause", vec![json!(job.gid)]).await;
            job.status = "paused".into();
            job.network_blocked = true;
        }
        crate::store::atomic_json(&self.root.join("downloads.json"), &*jobs)
    }
    pub async fn start(&self, input: &Value) -> Result<Value, String> {
        let uri = input["uri"].as_str().ok_or("Select a download link")?;
        let uri = uri.to_string();
        let base = input["dir"].as_str().ok_or("Select a download folder")?;
        validate_dir(base)?;
        fs::create_dir_all(base).map_err(|e| e.to_string())?;
        let title = input["title"].as_str().ok_or("Missing game title")?;
        let config = self.config().await;
        if !config.network_adapter.is_empty()
            && !crate::network::available(&config.network_adapter)?
        {
            return Err(
                "The selected network adapter is disconnected. Choose an active adapter first."
                    .into(),
            );
        }
        let uri = resolve(&uri, &config.network_adapter).await?;
        let seed = input["seedAfterDownload"]
            .as_bool()
            .unwrap_or(config.seed_after_download);
        let mut preparation = crate::preparation::Preparation::default();
        if input["autoPrepare"].as_bool().unwrap_or(false) {
            let base = input["gamesDir"]
                .as_str()
                .ok_or("Choose the game files folder")?;
            validate_dir(base)?;
            preparation.enabled = true;
            preparation.run_installer = input["autoInstall"].as_bool().unwrap_or(false);
            preparation.state = "queued".into();
            preparation.message = "Will prepare automatically after download.".into();
            preparation.user = input["user"].as_str().unwrap_or("").into();
            if !preparation.user.is_empty() {
                crate::model::valid_user(&preparation.user)?;
            }
            preparation.image = input["image"].as_str().unwrap_or("").into();
            preparation.delete_archives = input["deleteArchives"]
                .as_bool()
                .unwrap_or(config.delete_archives);
            // Noir only handles installation; the game's own installer owns shortcuts.
            preparation.create_shortcut = false;
            preparation.password = input["password"].as_str().unwrap_or("").into();
            let name = title
                .chars()
                .map(|c| {
                    if c.is_alphanumeric() || c == ' ' || c == '-' {
                        c
                    } else {
                        '_'
                    }
                })
                .take(70)
                .collect::<String>();
            let taken = self.taken_paths().await;
            preparation.root = free_path(Path::new(base), name.trim(), &taken)
                .to_string_lossy()
                .into();
        }
        let mut options = crate::transfer_options::for_download(&config, base, seed).await?;
        let mut jobs = self.jobs.lock().await;
        if jobs
            .iter()
            .any(|j| j.uri == uri && !matches!(j.status.as_str(), "complete" | "removed" | "error"))
        {
            return Err("This release is already in Downloads".into());
        }
        let name = title
            .chars()
            .map(|c| {
                if c.is_alphanumeric() || c == ' ' || c == '-' {
                    c
                } else {
                    '_'
                }
            })
            .take(70)
            .collect::<String>();
        let mut taken = jobs
            .iter()
            .flat_map(|j| [j.dir.clone(), j.preparation.root.clone()])
            .collect::<Vec<_>>();
        taken.push(preparation.root.clone());
        let dir = free_path(Path::new(base), name.trim(), &taken);
        fs::create_dir(&dir).map_err(|e| e.to_string())?;
        options["dir"] = json!(dir);
        let gid = self
            .rpc("aria2.addUri", vec![json!([uri]), options])
            .await?
            .as_str()
            .ok_or("Download engine returned no job ID")?
            .to_string();
        jobs.push(Job {
            gid: gid.clone(),
            game_id: input["gameId"].as_str().unwrap_or("").into(),
            title: title.into(),
            image: input["image"].as_str().unwrap_or("").into(),
            source: input["source"].as_str().unwrap_or("Custom").into(),
            uri,
            dir: dir.to_string_lossy().into(),
            created_at: crate::model::now(),
            status: "active".into(),
            completed: 0,
            total: 0,
            preparation,
            seed_after_download: seed,
            seeding_stopped: false,
            completion_notified: false,
            transfer_complete: false,
            network_blocked: false,
            disk_error: String::new(),
        });
        crate::store::atomic_json(&self.root.join("downloads.json"), &*jobs)?;
        let _ = self.rpc("aria2.saveSession", vec![]).await;
        Ok(json!({"gid":gid}))
    }
    async fn taken_paths(&self) -> Vec<String> {
        self.jobs
            .lock()
            .await
            .iter()
            .flat_map(|j| [j.dir.clone(), j.preparation.root.clone()])
            .collect()
    }
    pub async fn list(&self) -> Result<Value, String> {
        let mut jobs = self.jobs.lock().await;
        if jobs.is_empty() {
            return Ok(json!([]));
        }
        let methods = [
            ("aria2.tellActive", vec![]),
            ("aria2.tellWaiting", vec![json!(0), json!(1000)]),
            ("aria2.tellStopped", vec![json!(0), json!(1000)]),
        ];
        let before = self.generation.load(std::sync::atomic::Ordering::SeqCst);
        let existed = self.runtime.lock().await.is_some();
        let mut statuses = std::collections::HashMap::new();
        let mut failures = Vec::new();
        for (method, params) in methods {
            match self.rpc(method, params).await {
                Ok(rows) if rows.is_array() => {
                    for row in rows.as_array().unwrap() {
                        if let Some(id) = row["gid"].as_str() {
                            statuses.insert(id.to_string(), row.clone());
                        }
                    }
                }
                Ok(_) => failures.push("Invalid transfer status response".to_string()),
                Err(error) => failures.push(error),
            }
        }
        if !failures.is_empty() {
            if failures.len() == 3 {
                let mut recovery = self.recovery.lock().await;
                if recovery
                    .0
                    .is_none_or(|when| when.elapsed() >= Duration::from_secs(60))
                {
                    recovery.0 = Some(std::time::Instant::now());
                    recovery.1.extend(
                        jobs.iter()
                            .filter(|job| {
                                matches!(job.status.as_str(), "active" | "waiting" | "seeding")
                                    && !job.network_blocked
                            })
                            .map(|job| job.dir.clone()),
                    );
                    if let Some(mut engine) = self.runtime.lock().await.take() {
                        let _ = engine.child.kill().await;
                    }
                    return Err("The download engine stopped responding. Reconnecting and resuming your partial downloads; files are kept.".into());
                }
            }
            return Err(format!(
                "Download status unavailable; progress has not been reset. {}",
                failures[0]
            ));
        }
        if existed && self.generation.load(std::sync::atomic::Ordering::SeqCst) != before {
            self.recovery.lock().await.1.extend(
                jobs.iter()
                    .filter(|job| {
                        matches!(job.status.as_str(), "active" | "waiting" | "seeding")
                            && !job.network_blocked
                    })
                    .map(|job| job.dir.clone()),
            );
        }
        let mut result = Vec::new();
        for job in jobs.iter_mut() {
            // After an aria2 restart the restored session can carry a different gid; rebind by info-hash.
            if !statuses.contains_key(&job.gid)
                && !matches!(job.status.as_str(), "complete" | "removed" | "error")
            {
                if let Some(hash) = magnet_hash(&job.uri) {
                    let found = statuses
                        .values()
                        .filter(|s| {
                            s["infoHash"]
                                .as_str()
                                .is_some_and(|h| h.eq_ignore_ascii_case(&hash))
                        })
                        .min_by_key(|s| s["followedBy"].as_array().is_some_and(|a| !a.is_empty()))
                        .and_then(|s| s["gid"].as_str().map(String::from));
                    if let Some(gid) = found {
                        job.gid = gid;
                    }
                }
            }
            let mut status = statuses.get(&job.gid);
            if let Some(child) = status
                .and_then(|row| row["followedBy"].as_array())
                .and_then(|values| values.first())
                .and_then(Value::as_str)
                .and_then(|id| statuses.get(id))
            {
                job.gid = child["gid"]
                    .as_str()
                    .ok_or("Missing torrent payload ID")?
                    .into();
                status = Some(child);
                job.transfer_complete = false;
            }
            let pending_recovery = self.recovery.lock().await.1.contains(&job.dir);
            let mut resumed = false;
            if pending_recovery
                && status.is_some_and(|row| row["status"] == "paused")
                && !job.network_blocked
            {
                let config = self.config().await;
                if config.network_adapter.is_empty()
                    || crate::network::available(&config.network_adapter)?
                {
                    self.rpc("aria2.changeOption", vec![json!(job.gid), json!({"bt-require-crypto":"false","bt-min-crypto-level":"plain","bt-save-metadata":"true","bt-load-saved-metadata":"true","file-allocation":"trunc"})]).await?;
                    self.rpc("aria2.unpause", vec![json!(job.gid)]).await?;
                    self.recovery.lock().await.1.remove(&job.dir);
                    resumed = true;
                }
            } else if pending_recovery && status.is_some_and(|row| row["status"] == "active") {
                self.recovery.lock().await.1.remove(&job.dir);
            }
            if let Some(status) = status {
                job.status = status["status"].as_str().unwrap_or("paused").into();
                if job.status == "active" && status["seeder"].as_str() == Some("true") {
                    job.status = "seeding".into();
                    job.transfer_complete = true;
                }
                if job.status == "complete" {
                    job.transfer_complete = true;
                }
                if job.status == "removed" && job.seeding_stopped {
                    job.status = "complete".into();
                }
                let completed = number(&status["completedLength"]);
                let total = number(&status["totalLength"]);
                // aria2 defers reading resume metadata for a restored paused job until unpause.
                if job.status != "paused" || completed > 0 {
                    job.completed = completed;
                }
                if total > 0 {
                    job.total = total;
                }
            }
            if resumed {
                job.status = "active".into();
            }
            if matches!(job.status.as_str(), "active" | "waiting") && job.total > 0 {
                if let Some(error) = disk_problem(job, status)? {
                    self.rpc("aria2.forcePause", vec![json!(job.gid)]).await?;
                    job.status = "paused".into();
                    job.disk_error = error;
                    self.recovery.lock().await.1.remove(&job.dir);
                }
            }
            let mut row = serde_json::to_value(&*job).map_err(|e| e.to_string())?;
            row["canRemove"] = json!(
                history_removable(job)
                    && !self.maintaining.load(std::sync::atomic::Ordering::SeqCst)
            );
            if job.image.is_empty() {
                row["image"] = json!(job.preparation.image);
            }
            row["speed"] = json!(status.map(|s| number(&s["downloadSpeed"])).unwrap_or(0));
            row["uploadSpeed"] = json!(status.map(|s| number(&s["uploadSpeed"])).unwrap_or(0));
            row["seeders"] = json!(status.map(|s| number(&s["numSeeders"])).unwrap_or(0));
            row["connections"] = json!(status.map(|s| number(&s["connections"])).unwrap_or(0));
            row["error"] = status
                .map(|s| s["errorMessage"].clone())
                .unwrap_or(Value::Null);
            if !job.disk_error.is_empty() {
                row["error"] = json!(job.disk_error);
            }
            row["torrent"] = json!(
                job.uri.starts_with("magnet:") || status.is_some_and(|s| s["infoHash"].is_string())
            );
            row["files"] = status.map(|s| s["files"].clone()).unwrap_or(json!([]));
            row["metadata"] =
                json!(status
                    .is_some_and(|s| s["followedBy"].as_array().is_some_and(|a| !a.is_empty())));
            if let Some(next) = status
                .and_then(|s| s["followedBy"].as_array())
                .and_then(|a| a.first())
                .and_then(Value::as_str)
            {
                job.gid = next.into();
                job.status = "active".into();
                job.transfer_complete = false;
                row["transferComplete"] = json!(false);
                row["gid"] = json!(next);
                row["status"] = json!("active");
            }
            result.push(row);
        }
        // A cancelled job must not keep downloading under another engine ID (for example after a restart).
        let dead: Vec<String> = jobs
            .iter()
            .filter(|j| j.status == "removed" || (j.status == "complete" && j.seeding_stopped))
            .filter_map(|j| magnet_hash(&j.uri))
            .collect();
        let live_gids: std::collections::HashSet<&str> = jobs
            .iter()
            .filter(|j| !matches!(j.status.as_str(), "removed" | "error"))
            .map(|j| j.gid.as_str())
            .collect();
        let orphans: Vec<String> = statuses
            .values()
            .filter(|s| matches!(s["status"].as_str(), Some("active" | "waiting" | "paused")))
            .filter(|s| {
                s["infoHash"]
                    .as_str()
                    .is_some_and(|h| dead.iter().any(|d| d.eq_ignore_ascii_case(h)))
            })
            .filter_map(|s| s["gid"].as_str())
            .filter(|g| !live_gids.contains(g))
            .map(String::from)
            .collect();
        for gid in &orphans {
            let _ = self.rpc("aria2.forceRemove", vec![json!(gid)]).await;
        }
        if !orphans.is_empty() {
            let _ = self.rpc("aria2.saveSession", vec![]).await;
        }
        crate::store::atomic_json(&self.root.join("downloads.json"), &*jobs)?;
        Ok(json!(result))
    }
    pub async fn remove_history(
        &self,
        id: Option<&str>,
        delete_downloads: bool,
        delete_game: bool,
    ) -> Result<Value, String> {
        let mut jobs = self.jobs.lock().await;
        if self.maintaining.load(std::sync::atomic::Ordering::SeqCst) {
            return Err(
                "Download housekeeping is finishing. Try removing history again in a moment."
                    .into(),
            );
        }
        if let Some(id) = id {
            let job = jobs
                .iter()
                .find(|job| job.gid == id)
                .ok_or("Download history entry not found")?;
            if !history_removable(job) {
                return Err("Finish or cancel this download and let installation finish before removing its history.".into());
            }
        }
        let removed = jobs
            .iter()
            .filter(|job| id.map_or(true, |id| job.gid == id) && history_removable(job))
            .map(|job| job.gid.clone())
            .collect::<std::collections::HashSet<_>>();
        // Optional file deletion, decided by the user in the confirmation dialog.
        let config = self.config().await;
        let mut doomed: Vec<std::path::PathBuf> = Vec::new();
        for job in jobs.iter().filter(|j| removed.contains(&j.gid)) {
            if delete_downloads && !job.dir.is_empty() {
                doomed.push(job.dir.clone().into());
            }
            if delete_game && !job.preparation.root.is_empty() {
                doomed.push(job.preparation.root.clone().into());
            }
        }
        let mut deleted = 0usize;
        let mut failed: Vec<String> = Vec::new();
        for path in doomed {
            if !path.exists() {
                continue;
            }
            if !safe_to_delete(&path, &config) {
                failed.push(format!("{} (protected folder)", path.display()));
                continue;
            }
            let target = path.clone();
            match tokio::task::spawn_blocking(move || fs::remove_dir_all(&target)).await {
                Ok(Ok(())) => deleted += 1,
                Ok(Err(e)) => failed.push(format!("{}: {e}", path.display())),
                Err(e) => failed.push(format!("{}: {e}", path.display())),
            }
        }
        let remaining = jobs
            .iter()
            .filter(|job| !removed.contains(&job.gid))
            .cloned()
            .collect::<Vec<_>>();
        crate::store::atomic_json(&self.root.join("downloads.json"), &remaining)?;
        *jobs = remaining;
        drop(jobs);
        let running = self.runtime.lock().await.is_some();
        if running {
            for gid in &removed {
                let _ = self
                    .rpc("aria2.removeDownloadResult", vec![json!(gid)])
                    .await;
            }
            let _ = self.rpc("aria2.saveSession", vec![]).await;
        }
        Ok(json!({"removed":removed.len(),"deleted":deleted,"failed":failed}))
    }
    pub async fn action(&self, id: &str, action: &str) -> Result<Value, String> {
        let retry_options = if action == "retry" {
            let snapshot = self
                .jobs
                .lock()
                .await
                .iter()
                .find(|j| j.gid == id)
                .cloned()
                .ok_or("Download not found")?;
            let config = self.config().await;
            Some(
                crate::transfer_options::for_download(
                    &config,
                    &snapshot.dir,
                    snapshot.seed_after_download,
                )
                .await?,
            )
        } else {
            None
        };
        // Talk to the engine before taking the jobs lock so a slow reply cannot freeze the whole list.
        let engine_reply = if matches!(action, "pause" | "cancel" | "stop_seeding") {
            let method = if action == "pause" {
                "aria2.forcePause"
            } else {
                "aria2.forceRemove"
            };
            let hash = {
                let jobs = self.jobs.lock().await;
                jobs.iter()
                    .find(|j| j.gid == id)
                    .and_then(|j| magnet_hash(&j.uri))
            };
            let mut gids = vec![id.to_string()];
            if let Some(hash) = hash {
                for list in ["aria2.tellActive", "aria2.tellWaiting"] {
                    let params = if list == "aria2.tellWaiting" {
                        vec![json!(0), json!(1000)]
                    } else {
                        vec![]
                    };
                    if let Ok(rows) = self.rpc(list, params).await {
                        for row in rows.as_array().into_iter().flatten() {
                            if row["infoHash"]
                                .as_str()
                                .is_some_and(|h| h.eq_ignore_ascii_case(&hash))
                            {
                                if let Some(g) = row["gid"].as_str() {
                                    if !gids.iter().any(|x| x == g) {
                                        gids.push(g.to_string());
                                    }
                                }
                            }
                        }
                    }
                }
            }
            let mut outcome = Ok(Value::Null);
            for gid in gids {
                if let Err(error) = self.rpc(method, vec![json!(gid)]).await {
                    if !error.contains("not found") {
                        outcome = Err(error);
                    }
                }
            }
            Some(outcome)
        } else {
            None
        };
        let mut jobs = self.jobs.lock().await;
        let job = jobs
            .iter_mut()
            .find(|j| j.gid == id)
            .ok_or("Download not found")?;
        match action {
            "prepare" => {
                if !(job.transfer_complete || matches!(job.status.as_str(), "complete" | "seeding"))
                    || !job.preparation.enabled
                {
                    return Err("Automatic preparation is not configured for this download".into());
                }
                if matches!(
                    job.preparation.state.as_str(),
                    "extracting" | "scanning" | "installing"
                ) {
                    return Err("Preparation is already running".into());
                }
                if crate::installer::is_running(
                    job.preparation.installer_pid,
                    job.preparation.process_start,
                ) {
                    return Err("The installer is still running. Finish it before retrying.".into());
                }
                job.preparation.state = "queued".into();
                job.preparation.ready_notified = false;
                job.preparation.message = "Preparation queued.".into();
            }
            "game_folder" => {
                if job.preparation.root.is_empty() {
                    return Err("No game files folder is configured".into());
                }
                open_path(&job.preparation.root)?;
            }
            "stop_seeding" => {
                if job.status != "seeding" {
                    return Err("This download is not seeding".into());
                }
                if let Some(Err(error)) = &engine_reply {
                    if !error.contains("not found") {
                        return Err(error.clone());
                    }
                }
                job.seeding_stopped = true;
                job.status = "complete".into();
            }
            "pause" => {
                if let Some(Err(error)) = &engine_reply {
                    return Err(error.clone());
                }
                job.status = "paused".into();
            }
            "resume" => {
                let config = self.config().await;
                if !config.network_adapter.is_empty()
                    && !crate::network::available(&config.network_adapter)?
                {
                    return Err("The selected network adapter is disconnected".into());
                }
                if let Some(error) = disk_problem(job, None)? {
                    return Err(error);
                }
                let mut options = json!({"bt-require-crypto":"false","bt-min-crypto-level":"plain","bt-save-metadata":"true","bt-load-saved-metadata":"true","file-allocation":"trunc"});
                if !job.seed_after_download {
                    options["seed-time"] = json!("0");
                    options["seed-ratio"] = json!("0");
                }
                self.rpc("aria2.changeOption", vec![json!(id), options])
                    .await?;
                self.rpc("aria2.unpause", vec![json!(id)]).await?;
                job.disk_error.clear();
                job.network_blocked = false;
                job.status = "active".into();
            }
            "cancel" => {
                // A job aria2 no longer knows about can still be cancelled on our side.
                if let Some(Err(error)) = &engine_reply {
                    if !error.contains("not found") {
                        return Err(error.clone());
                    }
                }
                if job.transfer_complete {
                    job.seeding_stopped = true;
                    job.status = "complete".into();
                } else {
                    job.status = "removed".into();
                }
            }
            "retry" => {
                let _ = self
                    .rpc("aria2.removeDownloadResult", vec![json!(id)])
                    .await;
                let options = retry_options.ok_or("Missing retry options")?;
                job.transfer_complete = false;
                job.seeding_stopped = false;
                let gid = self
                    .rpc("aria2.addUri", vec![json!([job.uri]), options])
                    .await?;
                job.gid = gid.as_str().ok_or("No retry ID")?.into();
                job.status = "active".into();
            }
            "folder" => {
                open_path(&job.dir)?;
            }
            _ => return Err("Unknown download action".into()),
        }
        crate::store::atomic_json(&self.root.join("downloads.json"), &*jobs)?;
        let _ = self.rpc("aria2.saveSession", vec![]).await;
        Ok(Value::Null)
    }
    pub async fn files(&self, id: &str) -> Result<Value, String> {
        let jobs = self.jobs.lock().await;
        let job = jobs
            .iter()
            .find(|j| j.gid == id)
            .ok_or("Download not found")?;
        if !(job.transfer_complete || matches!(job.status.as_str(), "complete" | "seeding")) {
            return Err("Wait for the download to finish first".into());
        }
        let mut installers = Vec::new();
        let mut archives = Vec::new();
        for entry in walkdir::WalkDir::new(&job.dir)
            .max_depth(5)
            .follow_links(false)
        {
            let entry = entry.map_err(|e| e.to_string())?;
            if !entry.file_type().is_file() {
                continue;
            }
            let path = entry.path().to_string_lossy().into_owned();
            let ext = entry
                .path()
                .extension()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_lowercase();
            if ext == "exe" {
                installers.push(path);
            } else if ["zip", "7z", "rar"].contains(&ext.as_str()) {
                archives.push(path);
            }
        }
        if !job.preparation.root.is_empty() && Path::new(&job.preparation.root).is_dir() {
            for entry in walkdir::WalkDir::new(&job.preparation.root)
                .max_depth(9)
                .follow_links(false)
            {
                let entry = entry.map_err(|e| e.to_string())?;
                if entry.file_type().is_file()
                    && entry
                        .path()
                        .extension()
                        .is_some_and(|s| s.eq_ignore_ascii_case("exe"))
                {
                    installers.push(entry.path().to_string_lossy().into_owned());
                }
            }
        }
        installers.sort_by_key(|p| !p.to_lowercase().contains("setup"));
        Ok(json!({"installers":installers,"archives":archives}))
    }
    pub async fn install(&self, id: &str, file: &str) -> Result<(), String> {
        let jobs = self.jobs.lock().await;
        let job = jobs
            .iter()
            .find(|j| {
                j.gid == id
                    && (j.transfer_complete || matches!(j.status.as_str(), "complete" | "seeding"))
            })
            .ok_or("Completed download not found")?;
        let root = fs::canonicalize(&job.dir).map_err(|e| e.to_string())?;
        let exe = fs::canonicalize(file).map_err(|e| e.to_string())?;
        let prepared = if job.preparation.root.is_empty() {
            None
        } else {
            fs::canonicalize(&job.preparation.root).ok()
        };
        if !(exe.starts_with(&root) || prepared.as_ref().is_some_and(|root| exe.starts_with(root)))
            || exe
                .extension()
                .is_none_or(|s| !s.eq_ignore_ascii_case("exe"))
        {
            return Err("Choose an executable inside this download folder".into());
        }
        std::process::Command::new(&exe)
            .current_dir(exe.parent().ok_or("Invalid executable")?)
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    pub async fn extract(&self, id: &str, file: &str) -> Result<String, String> {
        let jobs = self.jobs.lock().await;
        let job = jobs
            .iter()
            .find(|j| {
                j.gid == id
                    && (j.transfer_complete || matches!(j.status.as_str(), "complete" | "seeding"))
            })
            .ok_or("Completed download not found")?;
        let root = fs::canonicalize(&job.dir).map_err(|e| e.to_string())?;
        drop(jobs);
        let archive = fs::canonicalize(file).map_err(|e| e.to_string())?;
        if !archive.starts_with(&root) || !archive.is_file() {
            return Err("Select an archive in this download folder".into());
        }
        let target = root.join(format!("extracted-{}", &Uuid::new_v4().to_string()[..8]));
        self.unpack(&archive, &target, "").await?;
        Ok(target.to_string_lossy().into())
    }
    pub(crate) async fn unpack(
        &self,
        archive: &Path,
        target: &Path,
        password: &str,
    ) -> Result<(), String> {
        let binary = self.binary("7zip", "7z.exe")?;
        let mut listing = Command::new(&binary);
        listing
            .args(["l", "-slt", "-ba", "-sccUTF-8"])
            .stdin(std::process::Stdio::null());
        #[cfg(windows)]
        {
            listing.creation_flags(0x08000000);
        }
        if !password.is_empty() {
            listing.arg(format!("-p{password}"));
        }
        listing.arg("--").arg(archive);
        listing.kill_on_drop(true);
        let output = listing.output().await.map_err(|e| e.to_string())?;
        if !output.status.success() {
            return Err(
                "Archive could not be listed. It may require a password or more parts.".into(),
            );
        }
        let text = String::from_utf8_lossy(&output.stdout);
        for line in text.lines() {
            if let Some(name) = line.strip_prefix("Path = ") {
                crate::saves::portable_name(Path::new(&name.replace('\\', "/")))?;
            }
            if line.starts_with("Symbolic Link = ") || line.starts_with("Hard Link = ") {
                return Err("Archives containing links are not supported".into());
            }
        }
        fs::create_dir(&target).map_err(|e| e.to_string())?;
        let mut command = Command::new(binary);
        command
            .args(["x", "-y", "-aos", "-sccUTF-8"])
            .arg(format!("-o{}", target.display()))
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null());
        #[cfg(windows)]
        {
            command.creation_flags(0x08000000);
        }
        if !password.is_empty() {
            command.arg(format!("-p{password}"));
        }
        command.arg("--").arg(archive);
        command.kill_on_drop(true);
        if !command.status().await.map_err(|e| e.to_string())?.success() {
            return Err(format!("Extraction failed; partial files are in {}. Encrypted archives require extraction in 7-Zip.",target.display()));
        }
        Ok(())
    }
    pub(crate) async fn update_preparation(
        &self,
        id: &str,
        value: crate::preparation::Preparation,
    ) -> Result<(), String> {
        let mut jobs = self.jobs.lock().await;
        let job = jobs
            .iter_mut()
            .find(|j| j.gid == id)
            .ok_or("Download not found")?;
        job.preparation = value;
        crate::store::atomic_json(&self.root.join("downloads.json"), &*jobs)
    }
    pub async fn ready_games(&self) -> Vec<Job> {
        self.jobs
            .lock()
            .await
            .iter()
            .filter(|j| {
                j.preparation.state == "ready"
                    && !j.preparation.linked
                    && !j.preparation.user.is_empty()
            })
            .cloned()
            .collect()
    }
    pub async fn notification_events(&self) -> Vec<Value> {
        let mut jobs = self.jobs.lock().await;
        let mut events = Vec::new();
        for job in jobs.iter_mut() {
            if !job.completion_notified
                && (job.transfer_complete || matches!(job.status.as_str(), "complete" | "seeding"))
            {
                job.completion_notified = true;
                events.push(json!({"kind":"download_complete","user":job.preparation.user,"title":"Download complete","body":job.title}));
            }
            if job.preparation.enabled && !job.preparation.ready_notified {
                let state = job.preparation.state.as_str();
                if (state == "ready" && (job.preparation.user.is_empty() || job.preparation.linked))
                    || state == "installer_ready"
                    || state == "needs_attention"
                {
                    job.preparation.ready_notified = true;
                    events.push(json!({"kind":"game_ready","user":job.preparation.user,"title":if state=="ready"{"Ready to play"}else if state=="installer_ready"{"Setup ready"}else{"Setup needs attention"},"body":format!("{}: {}",job.title,job.preparation.message)}));
                }
            }
        }
        if !events.is_empty() {
            let _ = crate::store::atomic_json(&self.root.join("downloads.json"), &*jobs);
        }
        events
    }
    pub async fn maintenance(self: &std::sync::Arc<Self>) {
        use std::sync::atomic::Ordering;
        if self.maintaining.swap(true, Ordering::SeqCst) {
            return;
        }
        let selected = self
            .jobs
            .lock()
            .await
            .iter()
            .find(|j| {
                !matches!(
                    j.preparation.state.as_str(),
                    "queued" | "extracting" | "installing" | "scanning"
                ) && ((j.preparation.delete_archives
                    && !j.preparation.cleanup_attempted
                    && !j.preparation.extracted_archives.is_empty()
                    && (!j.seed_after_download || j.seeding_stopped))
                    || (j.preparation.state == "ready"
                        && j.preparation.linked
                        && j.preparation.create_shortcut
                        && !j.preparation.shortcut_attempted))
            })
            .cloned();
        let Some(mut job) = selected else {
            self.maintaining.store(false, Ordering::SeqCst);
            return;
        };
        let service = self.clone();
        tokio::spawn(async move {
            struct Guard(std::sync::Arc<Downloads>);
            impl Drop for Guard {
                fn drop(&mut self) {
                    self.0
                        .maintaining
                        .store(false, std::sync::atomic::Ordering::SeqCst);
                }
            }
            let _guard = Guard(service.clone());
            if job.preparation.delete_archives
                && !job.preparation.cleanup_attempted
                && (!job.seed_after_download || job.seeding_stopped)
            {
                job.preparation.cleanup_attempted = true;
                job.preparation.cleanup_message = match crate::preparation::cleanup(&job) {
                    Ok(()) => "Extracted archives removed.".into(),
                    Err(error) => format!("Archive cleanup could not finish: {error}"),
                };
            }
            if job.preparation.state == "ready"
                && job.preparation.linked
                && job.preparation.create_shortcut
                && !job.preparation.shortcut_attempted
            {
                job.preparation.shortcut_attempted = true;
                {
                    let mut jobs = service.jobs.lock().await;
                    if let Some(current) = jobs.iter_mut().find(|j| j.gid == job.gid) {
                        current.preparation.shortcut_attempted = true;
                    }
                    let _ = crate::store::atomic_json(&service.root.join("downloads.json"), &*jobs);
                }
                match crate::desktop::create(&job).await {
                    Ok(path) => {
                        job.preparation.shortcut_created = true;
                        job.preparation.shortcut_path = path;
                    }
                    Err(error) => {
                        job.preparation.cleanup_message = format!(
                            "Game is ready, but the desktop shortcut could not be created: {error}"
                        );
                    }
                }
            }
            let mut jobs = service.jobs.lock().await;
            if let Some(current) = jobs.iter_mut().find(|j| j.gid == job.gid) {
                current.preparation.cleanup_attempted = job.preparation.cleanup_attempted;
                current.preparation.cleanup_message = job.preparation.cleanup_message;
                current.preparation.shortcut_attempted = job.preparation.shortcut_attempted;
                current.preparation.shortcut_created = job.preparation.shortcut_created;
                current.preparation.shortcut_path = job.preparation.shortcut_path;
            }
            let _ = crate::store::atomic_json(&service.root.join("downloads.json"), &*jobs);
        });
    }
    pub async fn schedule_preparation(self: &std::sync::Arc<Self>) {
        use std::sync::atomic::Ordering;
        if self.preparing.swap(true, Ordering::SeqCst) {
            return;
        }
        let selected = self
            .jobs
            .lock()
            .await
            .iter()
            .find(|j| {
                (j.transfer_complete || matches!(j.status.as_str(), "complete" | "seeding"))
                    && j.preparation.enabled
                    && j.preparation.state == "queued"
            })
            .cloned();
        let Some(job) = selected else {
            self.preparing.store(false, Ordering::SeqCst);
            return;
        };
        let service = self.clone();
        tokio::spawn(async move {
            struct Guard(std::sync::Arc<Downloads>);
            impl Drop for Guard {
                fn drop(&mut self) {
                    self.0
                        .preparing
                        .store(false, std::sync::atomic::Ordering::SeqCst);
                }
            }
            let _guard = Guard(service.clone());
            let id = job.gid.clone();
            let plan = match crate::preparation::prepare(&service, job.clone()).await {
                Ok(plan) => plan,
                Err(message) => {
                    let mut plan = service
                        .jobs
                        .lock()
                        .await
                        .iter()
                        .find(|j| j.gid == id)
                        .map(|j| j.preparation.clone())
                        .unwrap_or(job.preparation);
                    plan.state = "needs_attention".into();
                    plan.message = message;
                    plan
                }
            };
            let _ = service.update_preparation(&id, plan).await;
        });
    }
}
fn disk_problem(job: &Job, status: Option<&Value>) -> Result<Option<String>, String> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::Storage::FileSystem::{
            GetCompressedFileSizeW, GetDiskFreeSpaceExW,
        };
        let path = Path::new(&job.dir);
        let existing = path
            .ancestors()
            .find(|path| path.exists())
            .ok_or("Download drive is unavailable")?;
        let wide = existing
            .as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect::<Vec<_>>();
        let mut free = 0u64;
        if unsafe {
            GetDiskFreeSpaceExW(
                wide.as_ptr(),
                &mut free,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        } == 0
        {
            return Err("Could not check free space on the download drive".into());
        }
        let allocated = |path: &Path| -> u64 {
            let wide = path
                .as_os_str()
                .encode_wide()
                .chain(Some(0))
                .collect::<Vec<_>>();
            let mut high = 0u32;
            unsafe {
                windows_sys::Win32::Foundation::SetLastError(0);
            }
            let low = unsafe { GetCompressedFileSizeW(wide.as_ptr(), &mut high) };
            if low == u32::MAX && std::io::Error::last_os_error().raw_os_error().unwrap_or(0) != 0 {
                0
            } else {
                ((high as u64) << 32) | low as u64
            }
        };
        let used = if let Some(files) = status
            .and_then(|value| value["files"].as_array())
            .filter(|files| !files.is_empty())
        {
            files
                .iter()
                .filter_map(|file| {
                    file["path"]
                        .as_str()
                        .map(|path| (PathBuf::from(path), number(&file["length"])))
                })
                .filter(|(file, _)| file.starts_with(path))
                .map(|(file, length)| allocated(&file).min(length))
                .sum::<u64>()
        } else {
            walkdir::WalkDir::new(path)
                .follow_links(false)
                .max_depth(32)
                .into_iter()
                .filter_map(Result::ok)
                .filter(|entry| entry.file_type().is_file())
                .take(100000)
                .map(|entry| allocated(entry.path()))
                .sum::<u64>()
        };
        let needed = job.total.saturating_sub(used);
        if free < needed.saturating_add(256 * 1024 * 1024) {
            return Ok(Some(format!("Not enough disk space: {:.1} GiB free; {:.1} GiB additional space needed. Free space or choose another drive, then Resume.",free as f64/1073741824.0,needed as f64/1073741824.0)));
        }
    }
    #[cfg(not(windows))]
    let _ = (job, status);
    Ok(None)
}
fn history_removable(job: &Job) -> bool {
    matches!(job.status.as_str(), "complete" | "error" | "removed")
        && !(job.preparation.enabled
            && (matches!(
                job.preparation.state.as_str(),
                "extracting" | "scanning" | "installing"
            ) || (job.preparation.state == "queued"
                && (job.transfer_complete || job.status == "complete"))))
        && !(job.preparation.enabled
            && job.preparation.state == "ready"
            && !job.preparation.linked
            && !job.preparation.user.is_empty())
        && !(job.preparation.state == "needs_attention"
            && crate::installer::is_running(
                job.preparation.installer_pid,
                job.preparation.process_start,
            ))
}
fn number(value: &Value) -> u64 {
    value
        .as_str()
        .and_then(|s| s.parse().ok())
        .or(value.as_u64())
        .unwrap_or(0)
}
fn validate_dir(dir: &str) -> Result<(), String> {
    let path = Path::new(dir);
    if dir.is_empty() || !path.is_absolute() || path.parent().is_none() {
        return Err("Choose a valid absolute download folder".into());
    }
    Ok(())
}
pub fn open_path(path: &str) -> Result<(), String> {
    std::process::Command::new("explorer.exe")
        .arg(path)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}
pub fn open_url(value: &str) -> Result<(), String> {
    let url = reqwest::Url::parse(value).map_err(|_| "Invalid link")?;
    if !["http", "https"].contains(&url.scheme()) {
        return Err("Only web links can be opened".into());
    }
    open_path(value)
}
async fn resolve(uri: &str, adapter: &str) -> Result<String, String> {
    let mut url = reqwest::Url::parse(uri).map_err(|_| "Invalid download link")?;
    if url.scheme() == "magnet" {
        if !uri.contains("xt=urn:btih:") && !uri.contains("xt=urn:btmh:") {
            return Err("Invalid magnet link".into());
        }
        return Ok(uri.into());
    }
    if !["http", "https"].contains(&url.scheme())
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("Unsupported download link".into());
    }
    if url
        .host_str()
        .is_some_and(|h| h == "pixeldrain.com" || h.ends_with(".pixeldrain.com"))
        && url.path().starts_with("/u/")
    {
        let id = url
            .path()
            .trim_start_matches("/u/")
            .split('/')
            .next()
            .unwrap_or("");
        if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric()) {
            return Err("Invalid PixelDrain file ID".into());
        }
        url = reqwest::Url::parse(&format!("https://pixeldrain.com/api/file/{id}?download"))
            .map_err(|e| e.to_string())?;
    }
    let mut builder = reqwest::Client::builder().timeout(Duration::from_secs(30));
    if !adapter.is_empty() {
        builder = builder.local_address(
            adapter
                .parse::<std::net::IpAddr>()
                .map_err(|_| "Invalid adapter address")?,
        );
    }
    let response = builder
        .build()
        .map_err(|e| e.to_string())?
        .get(url)
        .header("Range", "bytes=0-0")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err(format!(
            "This host returned HTTP {}. Choose another link or open its page.",
            response.status()
        ));
    }
    let content = response
        .headers()
        .get("content-type")
        .and_then(|s| s.to_str().ok())
        .unwrap_or("")
        .to_lowercase();
    if content.contains("text/html") || content.contains("application/xhtml") {
        return Err("This is a host webpage, not a direct file. Open the host page to obtain a direct link, or choose BitTorrent/another mirror.".into());
    }
    Ok(response.url().to_string())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn history_cannot_remove_live_transfers_or_pending_installation() {
        let base = json!({"gid":"fixture","gameId":"custom:fixture","title":"Fixture","source":"Local","uri":"http://localhost/file","dir":"E:\\Games","createdAt":"2026-12-04T00:00:00Z","status":"complete","completed":1,"total":1});
        let mut job: Job = serde_json::from_value(base).unwrap();
        assert!(history_removable(&job));
        for status in ["active", "waiting", "paused", "seeding"] {
            job.status = status.into();
            assert!(!history_removable(&job));
        }
        job.status = "complete".into();
        job.preparation.enabled = true;
        job.preparation.state = "queued".into();
        assert!(!history_removable(&job));
        for phase in ["extracting", "scanning", "installing"] {
            job.preparation.state = phase.into();
            assert!(!history_removable(&job));
        }
        job.preparation.state = "ready".into();
        job.preparation.user = "pending-library-binding".into();
        assert!(!history_removable(&job));
        job.preparation.linked = true;
        assert!(history_removable(&job));
        job.status = "removed".into();
        job.preparation.state = "queued".into();
        assert!(history_removable(&job));
        job.status = "error".into();
        assert!(history_removable(&job));
    }
    #[cfg(windows)]
    #[test]
    fn disk_guard_rejects_a_download_that_cannot_fit_without_allocating_it() {
        let root = std::env::temp_dir().join(format!("panther-disk-guard-{}", Uuid::new_v4()));
        fs::create_dir(&root).unwrap();
        let job: Job = serde_json::from_value(json!({"gid":"fixture","gameId":"qa:disk","title":"fixture","source":"fixture","uri":"https://example.invalid/fixture","dir":root,"createdAt":"2026-12-05T00:00:00Z","status":"active","completed":0,"total":u64::MAX})).unwrap();
        let error = disk_problem(&job, None).unwrap().unwrap();
        assert!(error.contains("Not enough disk space"));
        assert!(fs::read_dir(&root).unwrap().next().is_none());
        fs::remove_dir(&root).unwrap();
    }
    #[test]
    fn rejects_relative_download_destinations() {
        assert!(validate_dir("../Games").is_err());
        assert!(validate_dir("").is_err());
        assert!(validate_dir("E:\\Games\\Noir").is_ok());
    }
}

/// The 40-character hex info-hash of a magnet link, if it has one.
fn magnet_hash(uri: &str) -> Option<String> {
    let start = uri.find("xt=urn:btih:")? + "xt=urn:btih:".len();
    let hash: String = uri[start..].chars().take_while(|c| *c != '&').collect();
    (hash.len() == 40 && hash.chars().all(|c| c.is_ascii_hexdigit())).then_some(hash)
}

/// A plain game-name folder, with " (2)", " (3)"... only when that name is already in use.
fn free_path(base: &Path, name: &str, taken: &[String]) -> std::path::PathBuf {
    let name = if name.is_empty() { "Game" } else { name };
    let used = |p: &Path| {
        p.exists()
            || taken.iter().any(|t| {
                !t.is_empty()
                    && Path::new(t)
                        .to_string_lossy()
                        .eq_ignore_ascii_case(&p.to_string_lossy())
            })
    };
    let first = base.join(name);
    if !used(&first) {
        return first;
    }
    (2..1000)
        .map(|n| base.join(format!("{name} ({n})")))
        .find(|p| !used(p))
        .unwrap_or_else(|| base.join(format!("{name}-{}", &Uuid::new_v4().to_string()[..8])))
}

/// Never delete drive roots, top-level folders, or the configured download/games folders themselves.
fn safe_to_delete(path: &Path, config: &Config) -> bool {
    if !path.is_absolute() || path.components().count() < 3 {
        return false;
    }
    let norm = |s: &str| s.to_lowercase().replace('/', "\\").trim_end_matches('\\').to_string();
    let target = norm(&path.to_string_lossy());
    [&config.download_dir, &config.games_dir].iter().all(|base| {
        if base.is_empty() {
            return true;
        }
        let base = norm(base);
        // refuse the base itself or any ancestor of it
        target != base && !base.starts_with(&format!("{target}\\"))
    })
}

#[cfg(test)]
mod delete_guard_tests {
    use super::*;
    #[test]
    fn protects_roots_and_base_folders() {
        let mut config = Config::default();
        config.download_dir = "C:/Users/a/Downloads/Noir".into();
        config.games_dir = "D:/Games".into();
        assert!(!safe_to_delete(Path::new("D:/Games"), &config));
        assert!(!safe_to_delete(Path::new("C:/Users/a"), &config));
        assert!(!safe_to_delete(Path::new("C:/"), &config));
        assert!(!safe_to_delete(Path::new("c:/users/a/downloads/noir/"), &config));
        assert!(safe_to_delete(Path::new("D:/Games/Red Dead Redemption 2"), &config));
    }
}
