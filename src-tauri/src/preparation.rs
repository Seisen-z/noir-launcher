use crate::{
    downloads::{Downloads, Job},
    store,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs,
    path::{Path, PathBuf},
    time::Duration,
};
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Preparation {
    pub enabled: bool,
    pub user: String,
    pub image: String,
    pub root: String,
    pub password: String,
    pub state: String,
    pub message: String,
    pub prepared: String,
    pub executable: String,
    pub linked: bool,
    pub run_installer: bool,
    pub installer_pid: u32,
    pub process_start: u64,
    pub installer_target: String,
    pub exit_code: Option<i32>,
    pub delete_archives: bool,
    pub create_shortcut: bool,
    pub shortcut_created: bool,
    pub ready_notified: bool,
    pub extracted_archives: Vec<String>,
    pub cleanup_attempted: bool,
    pub cleanup_message: String,
    pub shortcut_attempted: bool,
    pub shortcut_path: String,
    pub shortcut_arguments: Vec<String>,
}
pub fn normalized(text: &str) -> String {
    text.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}
fn installer(path: &Path) -> bool {
    let name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    name == "setup.exe"
        || name == "install.exe"
        || (name.starts_with("setup_") || name.starts_with("setup-")) && name.ends_with(".exe")
}
fn utility(path: &Path) -> bool {
    let lower = path.to_string_lossy().to_ascii_lowercase();
    let name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    installer(path)
        || [
            "unins",
            "uninstall",
            "vcredist",
            "vc_redist",
            "dxsetup",
            "unitycrashhandler",
            "crashreport",
            "ueprereq",
            "eacsetup",
        ]
        .iter()
        .any(|s| name.starts_with(s))
        || lower.split(['\\', '/']).any(|s| {
            matches!(
                s,
                "redist"
                    | "_commonredist"
                    | "__redist"
                    | "directx"
                    | "support"
                    | "easyanticheat"
                    | "battleye"
            )
        })
}
fn scan(root: &Path) -> Result<Vec<PathBuf>, String> {
    if !root.is_dir() {
        return Ok(Vec::new());
    }
    let root = fs::canonicalize(root).map_err(|e| e.to_string())?;
    let mut result = Vec::new();
    let mut count = 0;
    for entry in walkdir::WalkDir::new(&root)
        .follow_links(false)
        .max_depth(9)
        .into_iter()
        .filter_entry(|e| !e.file_type().is_symlink())
    {
        let entry = entry.map_err(|e| e.to_string())?;
        count += 1;
        if count > 200000 {
            return Err("Too many files to inspect automatically. Choose the installed executable in Library.".into());
        }
        if entry.file_type().is_file()
            && entry
                .path()
                .extension()
                .is_some_and(|s| s.eq_ignore_ascii_case("exe"))
        {
            let path = fs::canonicalize(entry.path()).map_err(|e| e.to_string())?;
            if !path.starts_with(&root) {
                return Err("A game file points outside its folder".into());
            }
            result.push(path);
        }
    }
    result.sort();
    Ok(result)
}
fn choose(files: &[PathBuf], title: &str, known: &[String]) -> Option<PathBuf> {
    let candidates = files
        .iter()
        .filter(|p| !utility(p))
        .cloned()
        .collect::<Vec<_>>();
    if candidates.len() == 1 {
        return candidates.first().cloned();
    }
    let exact = candidates
        .iter()
        .filter(|p| {
            known.iter().any(|k| {
                p.file_name()
                    .is_some_and(|n| n.to_string_lossy().eq_ignore_ascii_case(k))
            })
        })
        .cloned()
        .collect::<Vec<_>>();
    if exact.len() == 1 {
        return exact.first().cloned();
    }
    let named = candidates
        .iter()
        .filter(|p| {
            p.file_stem()
                .is_some_and(|n| normalized(&n.to_string_lossy()) == normalized(title))
        })
        .cloned()
        .collect::<Vec<_>>();
    if named.len() == 1 {
        return named.first().cloned();
    }
    None
}
/// Best guess at a game's launch file when several programs are present: prefers a file named like the
/// folder, then shallow and large files, and skips editors, crash reporters, anti-cheat and launchers.
pub fn guess(root: &Path, title: &str) -> Option<PathBuf> {
    const SKIP: &[&str] = &[
        "editor", "crash", "report", "sndrpt", "bugsplat", "anticheat", "eac", "gameservice",
        "helper", "config", "benchmark", "updater", "patcher", "webview", "redist", "dotnet",
        "unins", "setup", "install", "launcher", "server", "tool", "cef", "dxweb",
    ];
    let wanted = normalized(title);
    let base = fs::canonicalize(root).ok()?;
    scan(root)
        .ok()?
        .into_iter()
        .filter(|p| !utility(p))
        .filter(|p| {
            let name = p
                .file_stem()
                .map(|n| n.to_string_lossy().to_ascii_lowercase())
                .unwrap_or_default();
            !SKIP.iter().any(|s| name.contains(s))
        })
        .map(|p| {
            let stem = p.file_stem().map(|n| normalized(&n.to_string_lossy())).unwrap_or_default();
            let named = !stem.is_empty() && (wanted.contains(&stem) || stem.contains(&wanted));
            let depth = p.strip_prefix(&base).map(|r| r.components().count()).unwrap_or(9) as i64;
            let megabytes = (fs::metadata(&p).map(|m| m.len()).unwrap_or(0) / 1_048_576) as i64;
            let score = if named { 100_000 } else { 0 } - depth * 400 + megabytes.min(2_000);
            (score, p)
        })
        .max_by_key(|(score, _)| *score)
        .map(|(_, p)| p)
}
async fn executable(
    service: &Downloads,
    job: &Job,
    root: &Path,
) -> Result<Option<PathBuf>, String> {
    detect(&service.root, &job.title, &job.game_id, root).await
}
/// Finds the launch executable inside an existing game folder (used by "Locate game").
pub async fn detect(
    data_root: &Path,
    title: &str,
    game_id: &str,
    root: &Path,
) -> Result<Option<PathBuf>, String> {
    let files = scan(root)?;
    if let Some(file) = choose(&files, title, &[]) {
        return Ok(Some(file));
    }
    let Some(id) = game_id.strip_prefix("steam:") else {
        return Ok(None);
    };
    if files.is_empty() {
        return Ok(None);
    }
    let cache = data_root.join("game-executables.json");
    let fresh = fs::metadata(&cache)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.elapsed().ok())
        .is_some_and(|age| age.as_secs() < 30 * 86400);
    let cached = if fresh {
        store::read_json::<Value>(&cache).ok()
    } else {
        None
    };
    let catalog = match cached {
        Some(value) => Some(value),
        None => {
            let fetched = async {
                let client = reqwest::Client::builder()
                    .timeout(Duration::from_secs(20))
                    .build()
                    .map_err(|e| e.to_string())?;
                let bytes = client
                    .get("https://api.hydralauncher.gg/catalogue/steam/executables")
                    .send()
                    .await
                    .map_err(|e| e.to_string())?
                    .error_for_status()
                    .map_err(|e| e.to_string())?
                    .bytes()
                    .await
                    .map_err(|e| e.to_string())?;
                if bytes.len() > 32 * 1024 * 1024 {
                    return Err("Executable catalogue is too large".to_string());
                }
                let value: Value = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
                let _ = store::atomic_json(&cache, &value);
                Ok(value)
            }
            .await;
            fetched
                .ok()
                .or_else(|| store::read_json::<Value>(&cache).ok())
        }
    };
    let known = catalog
        .as_ref()
        .and_then(|v| v[id].as_array())
        .map(|rows| {
            rows.iter()
                .filter(|v| v["os"] == "win32")
                .filter_map(|v| v["name"].as_str().map(str::to_string))
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    Ok(choose(&files, title, &known))
}
fn archives(root: &Path) -> Result<Vec<PathBuf>, String> {
    let mut files = Vec::new();
    for entry in walkdir::WalkDir::new(root).follow_links(false).max_depth(5) {
        let entry = entry.map_err(|e| e.to_string())?;
        if !entry.file_type().is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
        let ext = entry
            .path()
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if !["zip", "rar", "7z", "001"].contains(&ext.as_str()) {
            continue;
        }
        if let Some((_, part)) = name.rsplit_once(".part") {
            if let Some(n) = part.strip_suffix(".rar") {
                if n.parse::<u32>().ok() != Some(1) {
                    continue;
                }
            }
        }
        if name.starts_with("bonus") || name.contains("soundtrack") {
            continue;
        }
        files.push(entry.path().to_path_buf());
    }
    files.sort();
    Ok(files)
}
/// Prepare files and run setup only when the download explicitly enables installation.
pub async fn prepare(service: &Downloads, mut job: Job) -> Result<Preparation, String> {
    let destination = PathBuf::from(&job.preparation.root);
    fs::create_dir_all(&destination).map_err(|e| e.to_string())?;
    let mut source = if job.preparation.prepared.is_empty() {
        PathBuf::from(&job.dir)
    } else {
        PathBuf::from(&job.preparation.prepared)
    };
    if job.preparation.prepared.is_empty() {
        for _ in 0..2 {
            if scan(&source)?.iter().any(|p| installer(p)) {
                break;
            }
            let found = archives(&source)?;
            if found.is_empty() {
                break;
            }
            if found.len() != 1 {
                return Err("Several independent archives were found. Choose the game archive under Files / manual setup.".into());
            }
            job.preparation.state = "extracting".into();
            job.preparation.message = "Extracting game files automatically...".into();
            service
                .update_preparation(&job.gid, job.preparation.clone())
                .await?;
            let target = destination.join(format!(
                "prepared-{}",
                &uuid::Uuid::new_v4().to_string()[..8]
            ));
            service
                .unpack(&found[0], &target, &job.preparation.password)
                .await?;
            job.preparation.extracted_archives.extend(
                archive_parts(&found[0])?
                    .into_iter()
                    .map(|p| p.to_string_lossy().into_owned()),
            );
            source = target;
            job.preparation.prepared = source.to_string_lossy().into();
            service
                .update_preparation(&job.gid, job.preparation.clone())
                .await?;
        }
    }
    job.preparation.state = "scanning".into();
    job.preparation.message = "Finding the game executable...".into();
    service
        .update_preparation(&job.gid, job.preparation.clone())
        .await?;
    let setups = scan(&source)?
        .into_iter()
        .filter(|p| installer(p))
        .collect::<Vec<_>>();
    if !setups.is_empty() {
        if !job.preparation.run_installer {
            job.preparation.state = "installer_ready".into();
            job.preparation.message =
                "Files prepared. Setup is ready under Files / manual setup.".into();
            return Ok(job.preparation);
        }
        let exact = setups
            .iter()
            .filter(|p| {
                p.file_name()
                    .is_some_and(|n| n.eq_ignore_ascii_case("setup.exe"))
            })
            .collect::<Vec<_>>();
        let setup = if exact.len() == 1 {
            (*exact[0]).clone()
        } else if setups.len() == 1 {
            setups[0].clone()
        } else {
            return Err("Several setup programs were found. Choose the intended installer under Files / manual setup.".into());
        };
        if crate::installer::is_running(
            job.preparation.installer_pid,
            job.preparation.process_start,
        ) {
            return Err(
                "The earlier installer is still running. Finish it before retrying setup.".into(),
            );
        }
        let installed = destination.join("Game");
        if job.preparation.installer_pid > 0 {
            if let Some(file) = executable(service, &job, &installed).await? {
                job.preparation.executable = file.to_string_lossy().into();
                job.preparation.state = "ready".into();
                job.preparation.message = "Installed game files detected. Ready to play.".into();
                return Ok(job.preparation);
            }
        }
        let unattended = crate::installer::supports_unattended(&setup)?;
        let mut args = Vec::new();
        if unattended {
            args.extend(
                [
                    "/SILENT",
                    "/SUPPRESSMSGBOXES",
                    "/NORESTART",
                    "/NOCLOSEAPPLICATIONS",
                    "/SP-",
                ]
                .map(str::to_string),
            );
            args.push(format!("/DIR={}", installed.display()));
        }
        job.preparation.installer_target = installed.to_string_lossy().into();
        job.preparation.state = "installing".into();
        job.preparation.message=if unattended{"Installing automatically. Keep Noir open and approve the Windows permission prompt if shown."}else{"Setup started automatically. Complete its wizard and keep Noir open. Use the game installation folder shown below."}.into();
        service
            .update_preparation(&job.gid, job.preparation.clone())
            .await?;
        let code = crate::installer::run(service, &mut job, &setup, &args).await?;
        job.preparation.exit_code = Some(code);
        job.preparation.state = "scanning".into();
        job.preparation.message = "Detecting the installed game...".into();
        service
            .update_preparation(&job.gid, job.preparation.clone())
            .await?;
        let candidate = match executable(service, &job, &installed).await? {
            Some(file) => Some(file),
            None if !unattended => executable(service, &job, &source).await?,
            None => None,
        };
        let file=candidate.ok_or("Setup finished, but the installed game executable could not be identified. Connect the installed executable in Library.")?;
        job.preparation.executable = file.to_string_lossy().into();
        job.preparation.state = "ready".into();
        job.preparation.message = if code == 3010 {
            "Installed. Windows may need a restart before playing."
        } else {
            "Installed and ready to play."
        }
        .into();
        return Ok(job.preparation);
    }
    let file=executable(service,&job,&source).await?.ok_or("No unambiguous Windows game executable was found. Select it in Library; console games need an emulator.")?;
    job.preparation.executable = file.to_string_lossy().into();
    job.preparation.state = "ready".into();
    job.preparation.message = "Game prepared. Ready to play.".into();
    Ok(job.preparation)
}
pub fn archive_parts(primary: &Path) -> Result<Vec<PathBuf>, String> {
    let parent = primary.parent().ok_or("Invalid archive path")?;
    let name = primary
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or("Invalid archive name")?
        .to_ascii_lowercase();
    let mut result = vec![primary.to_path_buf()];
    for item in fs::read_dir(parent).map_err(|e| e.to_string())? {
        let item = item.map_err(|e| e.to_string())?;
        if !item.file_type().map_err(|e| e.to_string())?.is_file() {
            continue;
        }
        let other = item.file_name().to_string_lossy().to_ascii_lowercase();
        if other == name {
            continue;
        }
        let grouped = if let Some((base, number)) = name.rsplit_once(".part") {
            if number
                .strip_suffix(".rar")
                .is_some_and(|s| s.bytes().all(|b| b.is_ascii_digit()))
            {
                other
                    .strip_prefix(&format!("{base}.part"))
                    .and_then(|s| s.strip_suffix(".rar"))
                    .is_some_and(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
            } else {
                false
            }
        } else if let Some(base) = name.strip_suffix(".001") {
            other
                .strip_prefix(&format!("{base}."))
                .is_some_and(|s| s.len() == 3 && s.bytes().all(|b| b.is_ascii_digit()))
        } else if let Some(base) = name.strip_suffix(".zip") {
            other
                .strip_prefix(&format!("{base}.z"))
                .is_some_and(|s| s.len() == 2 && s.bytes().all(|b| b.is_ascii_digit()))
        } else if let Some(base) = name.strip_suffix(".rar") {
            other
                .strip_prefix(&format!("{base}.r"))
                .is_some_and(|s| s.len() == 2 && s.bytes().all(|b| b.is_ascii_digit()))
        } else {
            false
        };
        if grouped {
            result.push(item.path());
        }
    }
    Ok(result)
}
pub fn cleanup(job: &Job) -> Result<(), String> {
    let download = fs::canonicalize(&job.dir).map_err(|e| e.to_string())?;
    let prepared = fs::canonicalize(&job.preparation.root).map_err(|e| e.to_string())?;
    for archive in &job.preparation.extracted_archives {
        let path = Path::new(archive);
        if !path.exists() {
            continue;
        }
        let resolved = fs::canonicalize(path).map_err(|e| e.to_string())?;
        if !resolved.starts_with(&download) && !resolved.starts_with(&prepared) {
            return Err(
                "Archive cleanup stopped: a file points outside this download's folders".into(),
            );
        }
        if !resolved.is_file() {
            return Err("Archive cleanup only removes extracted archive files".into());
        }
        fs::remove_file(&resolved).map_err(|e| e.to_string())?;
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn game_detection_excludes_setup_and_redistributables() {
        let paths = [
            "setup.exe",
            "unins000.exe",
            "redist/vcredist.exe",
            "Game.exe",
        ]
        .map(PathBuf::from);
        assert_eq!(choose(&paths, "Game", &[]), Some(PathBuf::from("Game.exe")));
    }
    #[test]
    fn ambiguous_games_require_a_known_or_title_match() {
        let paths = ["a.exe", "b.exe"].map(PathBuf::from);
        assert!(choose(&paths, "Unknown", &[]).is_none());
        assert_eq!(
            choose(&paths, "Unknown", &["b.exe".into()]),
            Some(PathBuf::from("b.exe"))
        );
    }
    #[test]
    fn legacy_jobs_do_not_automatically_prepare_or_execute() {
        let plan: Preparation = serde_json::from_str("{}").unwrap();
        assert!(!plan.enabled);
        assert!(plan.state.is_empty());
    }
}
