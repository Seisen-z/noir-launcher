use crate::{
    model::{Game, Install},
    saves, store,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashSet},
    fs,
    io::Read,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, OnceLock},
};
pub const MAX_FILES: usize = 20000;
pub const MAX_SIZE: u64 = 256 * 1024 * 1024;
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Mapping {
    pub title: String,
    pub steam: Vec<String>,
    pub epic: Vec<String>,
    pub files: Vec<String>,
    pub registry: bool,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Dataset {
    version: u32,
    updated_at: String,
    source: String,
    games: Vec<Mapping>,
}
static DATA: OnceLock<Mutex<Option<(PathBuf, Arc<Dataset>)>>> = OnceLock::new();
fn dataset(root: &Path) -> Result<Arc<Dataset>, String> {
    let mut cached = DATA
        .get_or_init(|| Mutex::new(None))
        .lock()
        .map_err(|_| "Save mapping cache unavailable")?;
    if let Some((path, data)) = &*cached {
        if path == root {
            return Ok(data.clone());
        }
    }
    let file = root.join("save-mappings.json");
    let data: Dataset = if file.exists() {
        store::read_json(&file)?
    } else {
        serde_json::from_str(include_str!("../resources/save-mappings.json"))
            .map_err(|e| e.to_string())?
    };
    let data = Arc::new(data);
    *cached = Some((root.into(), data.clone()));
    Ok(data)
}
pub fn mapping(root: &Path, game: &Game) -> Result<Option<Mapping>, String> {
    let data = dataset(root)?;
    let id = data.games.iter().find(|entry| match game.shop.as_str() {
        "steam" => entry.steam.contains(&game.object_id),
        "epic" => entry.epic.contains(&game.object_id),
        _ => false,
    });
    if let Some(entry) = id {
        return Ok(Some(entry.clone()));
    }
    let normalize = |s: &str| {
        s.chars()
            .filter(|c| c.is_alphanumeric())
            .flat_map(char::to_lowercase)
            .collect::<String>()
    };
    let title = normalize(&game.title);
    let entries = data
        .games
        .iter()
        .filter(|entry| normalize(&entry.title) == title)
        .collect::<Vec<_>>();
    Ok(if entries.len() == 1 {
        Some(entries[0].clone())
    } else {
        None
    })
}
pub async fn update(root: &Path) -> Result<Value, String> {
    let url =
        "https://raw.githubusercontent.com/mtkennerly/ludusavi-manifest/master/data/manifest.yaml";
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())?;
    let mut response = client
        .get(url)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .error_for_status()
        .map_err(|e| e.to_string())?;
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
        if bytes.len() + chunk.len() > 64 * 1024 * 1024 {
            return Err("Save mapping download is too large".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    let raw: Value = serde_yaml::from_slice(&bytes).map_err(|e| e.to_string())?;
    let raw = raw.as_object().ok_or("Invalid save mapping dataset")?;
    let mut games = Vec::new();
    for (title, value) in raw {
        let source = value["alias"]
            .as_str()
            .and_then(|alias| raw.get(alias))
            .unwrap_or(value);
        let files = source["files"]
            .as_object()
            .map(|files| {
                files
                    .iter()
                    .filter(|(_, meta)| {
                        meta["when"].as_array().is_none_or(|when| {
                            when.iter()
                                .any(|w| w["os"].as_str().is_none_or(|os| os == "windows"))
                        })
                    })
                    .map(|(path, _)| path.clone())
                    .collect()
            })
            .unwrap_or_default();
        let mut steam = Vec::new();
        if let Some(id) = value["steam"]["id"].as_u64() {
            steam.push(id.to_string());
        }
        if let Some(ids) = value["id"]["steamExtra"].as_array() {
            steam.extend(
                ids.iter()
                    .filter_map(Value::as_u64)
                    .map(|id| id.to_string()),
            );
        }
        let epic = value["id"]["epic"]
            .as_array()
            .map(|ids| {
                ids.iter()
                    .filter_map(Value::as_str)
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default();
        games.push(Mapping {
            title: title.clone(),
            steam,
            epic,
            files,
            registry: source["registry"]
                .as_object()
                .is_some_and(|keys| !keys.is_empty()),
        });
    }
    if games.len() < 1000 {
        return Err("Incomplete save mapping dataset; original mappings kept".into());
    }
    let count = games.len();
    let data = Dataset {
        version: 1,
        updated_at: crate::model::now(),
        source: url.into(),
        games,
    };
    store::atomic_json(&root.join("save-mappings.json"), &data)?;
    *DATA
        .get_or_init(|| Mutex::new(None))
        .lock()
        .map_err(|_| "Save mapping cache unavailable")? = Some((root.into(), Arc::new(data)));
    Ok(json!({"games":count,"updatedAt":crate::model::now()}))
}
#[derive(Clone)]
pub struct Root {
    pub id: String,
    pub path: PathBuf,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveFile {
    pub logical: String,
    pub path: String,
    pub bytes: u64,
    pub sha256: String,
}
pub struct Plan {
    pub roots: Vec<Root>,
    pub patterns: Vec<String>,
    pub files: Vec<SaveFile>,
    pub fingerprint: String,
    pub source: String,
    pub warnings: Vec<String>,
    pub supported: bool,
}
pub fn text(path: &Path) -> String {
    path.to_string_lossy()
        .replace(char::from(92), "/")
        .trim_start_matches("//?/")
        .to_string()
}
fn same(a: &Path, b: &Path) -> bool {
    text(a).eq_ignore_ascii_case(&text(b))
}
fn relative(file: &Path, root: &Path) -> Option<PathBuf> {
    let a = file.components().collect::<Vec<_>>();
    let b = root.components().collect::<Vec<_>>();
    if a.len() < b.len()
        || !a.iter().zip(b.iter()).all(|(a, b)| {
            a.as_os_str()
                .to_string_lossy()
                .eq_ignore_ascii_case(&b.as_os_str().to_string_lossy())
        })
    {
        return None;
    }
    Some(a[b.len()..].iter().map(|c| c.as_os_str()).collect())
}
pub fn no_links(path: &Path) -> Result<(), String> {
    for parent in path.ancestors() {
        if parent.exists() && saves::linked(parent)? {
            return Err("Save paths cannot contain links or junctions".into());
        }
    }
    Ok(())
}
pub fn safe_custom(path: &Path) -> Result<(), String> {
    if !path.is_absolute()
        || path.parent().and_then(Path::parent).is_none()
        || path.components().any(|c| {
            matches!(
                c,
                std::path::Component::ParentDir | std::path::Component::CurDir
            )
        })
    {
        return Err("Choose a dedicated absolute save folder".into());
    }
    no_links(path)?;
    for key in [
        "USERPROFILE",
        "APPDATA",
        "LOCALAPPDATA",
        "WINDIR",
        "ProgramFiles",
        "ProgramFiles(x86)",
        "PROGRAMDATA",
        "PUBLIC",
    ] {
        if let Some(value) = std::env::var_os(key) {
            let root = PathBuf::from(value);
            if same(path, &root) || (key == "WINDIR" && relative(path, &root).is_some()) {
                return Err("Choose a game's save folder, not a profile or system folder".into());
            }
        }
    }
    Ok(())
}
#[cfg(windows)]
fn known_folder(saved_games: bool) -> Option<PathBuf> {
    use windows_sys::Win32::{
        System::Com::CoTaskMemFree,
        UI::Shell::{FOLDERID_Documents, FOLDERID_SavedGames, SHGetKnownFolderPath},
    };
    let id = if saved_games {
        &FOLDERID_SavedGames
    } else {
        &FOLDERID_Documents
    };
    let mut p = std::ptr::null_mut();
    if unsafe { SHGetKnownFolderPath(id, 0, std::ptr::null_mut(), &mut p) } < 0 || p.is_null() {
        return None;
    }
    let result = unsafe {
        let mut len = 0;
        while *p.add(len) != 0 {
            len += 1;
        }
        let value = PathBuf::from(String::from_utf16_lossy(std::slice::from_raw_parts(p, len)));
        CoTaskMemFree(p as *const _);
        value
    };
    Some(result)
}
#[cfg(not(windows))]
fn known_folder(saved_games: bool) -> Option<PathBuf> {
    std::env::var_os("HOME").map(PathBuf::from).map(|p| {
        p.join(if saved_games {
            "Saved Games"
        } else {
            "Documents"
        })
    })
}
fn steam_root() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};
        if let Ok(key) = RegKey::predef(HKEY_CURRENT_USER).open_subkey("Software\\Valve\\Steam") {
            if let Ok(value) = key.get_value::<String, _>("SteamPath") {
                let path = PathBuf::from(value);
                if path.is_dir() {
                    return Some(path);
                }
            }
        }
    }
    std::env::var_os("ProgramFiles(x86)")
        .map(PathBuf::from)
        .map(|path| path.join("Steam"))
        .filter(|path| path.is_dir())
}
fn steam_user(root: &Path) -> Option<PathBuf> {
    #[cfg(windows)]
    {
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};
        if let Ok(key) =
            RegKey::predef(HKEY_CURRENT_USER).open_subkey("Software\\Valve\\Steam\\ActiveProcess")
        {
            if let Ok(value) = key.get_value::<u32, _>("ActiveUser") {
                let path = root.join("userdata").join(value.to_string());
                if value > 0 && path.is_dir() {
                    return Some(path);
                }
            }
        }
    }
    let paths = fs::read_dir(root.join("userdata"))
        .ok()?
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter(|path| {
            path.is_dir()
                && path
                    .file_name()
                    .is_some_and(|n| n.to_string_lossy().chars().all(|c| c.is_ascii_digit()))
        })
        .collect::<Vec<_>>();
    if paths.len() == 1 {
        Some(paths[0].clone())
    } else {
        None
    }
}
pub fn install_root(install: &Install) -> Option<PathBuf> {
    let mut path = Path::new(&install.executable).parent()?.to_path_buf();
    for _ in 0..4 {
        let name = path.file_name()?.to_string_lossy().to_ascii_lowercase();
        if ["win64", "win32", "binaries", "bin", "x64", "x86"].contains(&name.as_str()) {
            path = path.parent()?.to_path_buf();
        } else {
            break;
        }
    }
    Some(path)
}
fn roots(install: &Install) -> Result<Vec<Root>, String> {
    let mut roots = Vec::new();
    let mut custom = Vec::new();
    if !install.save_dir.trim().is_empty() {
        custom.push(install.save_dir.clone());
    }
    custom.extend(
        install
            .save_dirs
            .iter()
            .filter(|path| !path.trim().is_empty())
            .cloned(),
    );
    if custom.len() > 8 {
        return Err("Use at most eight manual save locations per game".into());
    }
    for (index, path) in custom.iter().enumerate() {
        let path = PathBuf::from(path);
        safe_custom(&path)?;
        roots.push(Root {
            id: format!("custom{index}"),
            path,
        });
    }
    if let Some(path) = install_root(install).filter(|_| Path::new(&install.executable).is_file()) {
        roots.push(Root {
            id: "install".into(),
            path,
        });
    }
    for (id, key) in [
        ("appdata", "APPDATA"),
        ("localappdata", "LOCALAPPDATA"),
        ("programdata", "PROGRAMDATA"),
        ("public", "PUBLIC"),
    ] {
        if let Some(path) = std::env::var_os(key) {
            roots.push(Root {
                id: id.into(),
                path: PathBuf::from(path),
            });
        }
    }
    for (id, folder) in [
        ("documents", known_folder(false)),
        ("savedgames", known_folder(true)),
    ] {
        if let Some(path) = folder {
            roots.push(Root {
                id: id.into(),
                path,
            });
        }
    }
    if let Some(home) = std::env::var_os("USERPROFILE") {
        let home = PathBuf::from(home);
        roots.push(Root {
            id: "locallow".into(),
            path: home.join("AppData/LocalLow"),
        });
        roots.push(Root {
            id: "home".into(),
            path: home,
        });
    }
    if let Some(path) = steam_root() {
        if let Some(user) = steam_user(&path) {
            roots.insert(
                roots
                    .iter()
                    .take_while(|root| root.id.starts_with("custom"))
                    .count(),
                Root {
                    id: "steam-user".into(),
                    path: user,
                },
            );
        }
        roots.push(Root {
            id: "steam".into(),
            path,
        });
    }
    Ok(roots)
}
fn expand(raw: &str, game: &Game, roots: &[Root]) -> Option<String> {
    let mut s = raw.to_string();
    for (token, id) in [
        ("<winAppData>", "appdata"),
        ("<winLocalAppData>", "localappdata"),
        ("<winLocalAppDataLow>", "locallow"),
        ("<winDocuments>", "documents"),
        ("<winSavedGames>", "savedgames"),
        ("<winProgramData>", "programdata"),
        ("<winPublic>", "public"),
        ("<home>", "home"),
        ("<base>", "install"),
        ("<root>", "steam"),
    ] {
        if s.contains(token) {
            let path = roots.iter().find(|r| r.id == id)?;
            s = s.replace(token, &glob::Pattern::escape(&text(&path.path)));
        }
    }
    if s.to_ascii_lowercase().contains("/userdata/<storeuserid>") {
        let user = roots
            .iter()
            .find(|r| r.id == "steam-user")?
            .path
            .file_name()?
            .to_string_lossy()
            .into_owned();
        s = s.replace("<storeUserId>", &glob::Pattern::escape(&user));
    } else {
        s = s.replace("<storeUserId>", "*");
    }
    s = s.replace("<storeGameId>", &game.object_id).replace(
        "<osUserName>",
        &glob::Pattern::escape(&std::env::var("USERNAME").unwrap_or_default()),
    );
    if s.contains('<') || s.contains('>') {
        None
    } else {
        Some(s.replace('\\', "/"))
    }
}
pub fn allowed_file(path: &Path) -> bool {
    !path.extension().is_some_and(|ext| {
        [
            "exe", "dll", "sys", "com", "bat", "cmd", "ps1", "lnk", "msi", "scr",
        ]
        .iter()
        .any(|s| ext.eq_ignore_ascii_case(s))
    })
}
pub fn logical(path: &Path, roots: &[Root]) -> Result<String, String> {
    for root in roots {
        if let Some(rel) = relative(path, &root.path) {
            if rel.as_os_str().is_empty() {
                continue;
            }
            let rel = text(&rel);
            saves::portable_name(Path::new(&rel))?;
            let logical = format!("{}:{rel}", root.id);
            if logical.len() > 4096 {
                return Err("A save path is too long for a portable backup".into());
            }
            return Ok(logical);
        }
    }
    Err(
        "A detected save is outside supported portable locations. Set its save folder manually."
            .into(),
    )
}
pub fn destination(logical: &str, plan: &Plan) -> Result<PathBuf, String> {
    if logical.len() > 4096 {
        return Err("Invalid save destination".into());
    }
    let (id, relative) = logical.split_once(':').ok_or("Invalid save destination")?;
    saves::portable_name(Path::new(relative))?;
    let root = plan
        .roots
        .iter()
        .find(|root| root.id == id)
        .ok_or_else(||if id.starts_with("custom"){"Choose this game's manual save locations on this PC before restoring.".to_string()}else if id=="install"{"Set the installed game executable before restoring saves kept in its game folder.".to_string()}else{"This PC's original save location could not be resolved. Configure the game before restoring.".to_string()})?;
    let target = root.path.join(relative);
    no_links(&target)?;
    if !allowed_file(&target) {
        return Err("A cloud save cannot restore executable files".into());
    }
    if !id.starts_with("custom")
        && !plan.patterns.iter().any(|pattern| {
            glob::Pattern::new(pattern).ok().is_some_and(|p| {
                target.ancestors().any(|parent| {
                    p.matches_with(
                        &text(parent),
                        glob::MatchOptions {
                            case_sensitive: false,
                            require_literal_separator: true,
                            require_literal_leading_dot: false,
                        },
                    )
                })
            })
        })
    {
        return Err("The cloud save contains a path outside this game's save mappings".into());
    }
    Ok(target)
}
pub fn digest(files: &[SaveFile]) -> String {
    if files.is_empty() {
        return String::new();
    }
    let mut hash = Sha256::new();
    for file in files {
        hash.update(file.logical.to_lowercase().as_bytes());
        hash.update([0]);
        hash.update(file.sha256.as_bytes());
        hash.update([0]);
    }
    format!("{:x}", hash.finalize())
}
fn hash_file(path: &Path) -> Result<(u64, String), String> {
    let before = fs::metadata(path).map_err(|e| e.to_string())?;
    if before.len() > MAX_SIZE {
        return Err("A save file exceeds 256 MiB".into());
    }
    let mut file = fs::File::open(path).map_err(|e| e.to_string())?;
    let mut hash = Sha256::new();
    let mut total = 0;
    loop {
        let mut b = [0u8; 65536];
        let n = file.read(&mut b).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        total += n as u64;
        if total > MAX_SIZE {
            return Err("Save files exceed 256 MiB".into());
        }
        hash.update(&b[..n]);
    }
    let after = fs::metadata(path).map_err(|e| e.to_string())?;
    if total != before.len() || before.modified().ok() != after.modified().ok() {
        return Err("Save files changed during scanning. Close the game and retry.".into());
    }
    Ok((total, format!("{:x}", hash.finalize())))
}
pub fn plan(root: &Path, game: &Game, install: &Install) -> Result<Plan, String> {
    let roots = roots(install)?;
    let custom = roots
        .iter()
        .filter(|r| r.id.starts_with("custom"))
        .collect::<Vec<_>>();
    let entry = mapping(root, game)?;
    let mut warnings = Vec::new();
    let patterns = if !custom.is_empty() {
        custom
            .iter()
            .map(|r| glob::Pattern::escape(&text(&r.path)))
            .collect::<Vec<_>>()
    } else if let Some(entry) = &entry {
        if entry.registry {
            warnings.push("This title also declares registry data. Noir currently backs up its file-based saves only.".into());
        }
        let mut missing = 0;
        let values = entry
            .files
            .iter()
            .filter_map(|raw| {
                let result = expand(raw, game, &roots);
                if result.is_none() {
                    missing += 1;
                }
                result
            })
            .collect::<Vec<_>>();
        if missing > 0 {
            warnings.push(format!("{missing} mapping rules need a location unavailable on this PC. Manual paths remain available."));
        }
        values
    } else {
        Vec::new()
    };
    let mut found = BTreeMap::new();
    let mut visited = HashSet::new();
    let mut total = 0u64;
    for pattern in &patterns {
        for path in glob::glob_with(
            pattern,
            glob::MatchOptions {
                case_sensitive: false,
                require_literal_separator: true,
                require_literal_leading_dot: false,
            },
        )
        .map_err(|e| e.to_string())?
        {
            let path = path.map_err(|e| e.to_string())?;
            no_links(&path)?;
            if !path.exists() {
                continue;
            }
            for entry in walkdir::WalkDir::new(&path)
                .follow_links(false)
                .max_depth(64)
            {
                let entry = entry.map_err(|e| e.to_string())?;
                if entry.depth() == 64 && entry.file_type().is_dir() {
                    return Err("Save directory nesting exceeds the supported limit".into());
                }
                if !entry.file_type().is_file() {
                    continue;
                }
                let path = entry.path();
                no_links(path)?;
                if !allowed_file(path) {
                    continue;
                }
                let key = text(path).to_lowercase();
                if !visited.insert(key) {
                    continue;
                }
                let logical = logical(path, &roots)?;
                let (bytes, sha256) = hash_file(path)?;
                total += bytes;
                if total > MAX_SIZE || found.len() >= MAX_FILES {
                    return Err("Save files exceed the 256 MiB or 20,000-file limit".into());
                }
                found.insert(
                    logical.to_lowercase(),
                    SaveFile {
                        logical,
                        path: text(path),
                        bytes,
                        sha256,
                    },
                );
            }
        }
    }
    let files = found.into_values().collect::<Vec<_>>();
    let fingerprint = digest(&files);
    let source = if !custom.is_empty() {
        "Manual paths".into()
    } else {
        entry
            .as_ref()
            .map(|e| format!("Ludusavi mapping: {}", e.title))
            .unwrap_or("No mapping found".into())
    };
    let supported = !patterns.is_empty();
    Ok(Plan {
        roots,
        patterns,
        files,
        fingerprint,
        source,
        warnings,
        supported,
    })
}
impl Plan {
    pub fn preview(&self) -> Value {
        json!({"source":self.source,"supported":self.supported,"warnings":self.warnings,"fingerprint":self.fingerprint,"count":self.files.len(),"bytes":self.files.iter().map(|f|f.bytes).sum::<u64>(),"files":self.files.iter().take(250).collect::<Vec<_>>(),"locations":self.roots.iter().filter(|root|self.files.iter().any(|file|file.logical.starts_with(&format!("{}:",root.id)))).map(|root|json!({"id":root.id,"path":text(&root.path)})).collect::<Vec<_>>()})
    }
}

#[cfg(test)]
mod tests {
    #[tokio::test]
    #[ignore = "Downloads the official mapping dataset; run explicitly for live verification"]
    async fn official_mapping_update() {
        let verification = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../verification");
        let root = verification.join(format!("mapping-update-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let result = super::update(&root).await.unwrap();
        assert!(result["games"].as_u64().unwrap() > 1000);
        let data = super::dataset(&root).unwrap();
        assert!(data
            .games
            .iter()
            .any(|entry| !entry.files.is_empty() && !entry.steam.is_empty()));
        crate::store::atomic_json(
            &verification.join("save-mapping-update.json"),
            &serde_json::json!({"passed":true,"version":env!("CARGO_PKG_VERSION"),"games":result["games"],"updatedAt":result["updatedAt"]}),
        ).unwrap();
        println!(
            "Official save mapping update verified: {} games",
            result["games"]
        );
    }
}
