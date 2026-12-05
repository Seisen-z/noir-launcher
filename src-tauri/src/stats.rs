//! Per-game progress history: local achievement files and install state.
//!
//! The achievement file locations and formats are ported from the MIT-licensed Hydra
//! launcher (github.com/hydralauncher/hydra, src/main/services/achievements). Unlocks are
//! stored permanently per account so they remain visible after the game is uninstalled.
use crate::{
    model::{now, valid_user, Library},
    store::{atomic_json, read_json},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
};

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Achievement {
    pub id: String,
    pub name: String,
    /// Unix milliseconds reported by the game; 0 when unknown.
    pub unlocked_at: i64,
    pub source: String,
    pub first_seen: String,
}
/// Display details of one achievement, kept so they remain available after uninstall.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Meta {
    pub name: String,
    pub description: String,
    pub image: String,
    /// Percentage of all players who unlocked it.
    pub rarity: Option<f64>,
}
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Record {
    pub schema: BTreeMap<String, Meta>,
    pub achievements: BTreeMap<String, Achievement>,
    pub total: Option<u32>,
    pub total_checked: String,
    pub last_scan: String,
    pub first_installed_at: String,
    pub last_installed_at: String,
    pub uninstalled_at: String,
    pub last_executable: String,
}
type Records = BTreeMap<String, Record>;

fn file(root: &Path, user: &str) -> Result<PathBuf, String> {
    valid_user(user)?;
    Ok(root.join(format!("stats-{user}.json")))
}
pub fn load(root: &Path, user: &str) -> Result<Records, String> {
    let path = file(root, user)?;
    if !path.exists() {
        return Ok(Records::new());
    }
    read_json(&path)
}
pub fn save(root: &Path, user: &str, records: &Records) -> Result<(), String> {
    atomic_json(&file(root, user)?, records)
}

// ---------- file formats ----------

type Ini = BTreeMap<String, BTreeMap<String, String>>;
fn read_text(path: &Path) -> Result<String, String> {
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    if bytes.len() > 8 * 1024 * 1024 {
        return Err("Achievement file is unexpectedly large".into());
    }
    let text = if bytes.starts_with(&[0xFF, 0xFE]) {
        let units = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect::<Vec<_>>();
        String::from_utf16_lossy(&units)
    } else {
        String::from_utf8_lossy(&bytes).into_owned()
    };
    Ok(text.trim_start_matches('\u{feff}').to_string())
}
fn ini(path: &Path) -> Result<Ini, String> {
    let mut out = Ini::new();
    let mut section = String::new();
    for line in read_text(path)?.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with(';') {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            section = line[1..line.len() - 1].to_string();
            out.entry(section.clone()).or_default();
            continue;
        }
        let (key, value) = line.split_once('=').unwrap_or((line, ""));
        out.entry(section.clone())
            .or_default()
            .insert(key.trim().into(), value.trim().into());
    }
    Ok(out)
}
fn json(path: &Path) -> Result<Value, String> {
    serde_json::from_str(&read_text(path)?).map_err(|e| e.to_string())
}
fn unlock(id: &str, at_ms: i64) -> (String, i64) {
    (id.trim().trim_matches('"').to_string(), at_ms.max(0))
}
/// Seconds, or the 7-digit microsecond-style marker Hydra also handles -> milliseconds.
fn seconds_ms(value: &str) -> i64 {
    let n = value.trim().parse::<i64>().unwrap_or(0);
    if value.trim().len() == 7 {
        n.saturating_mul(1_000_000)
    } else {
        n.saturating_mul(1000)
    }
}
fn hex_u32(value: &str) -> Option<u32> {
    let bytes = (0..value.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(value.get(i..i + 2)?, 16).ok())
        .collect::<Option<Vec<_>>>()?;
    Some(u32::from_le_bytes(bytes.get(..4)?.try_into().ok()?))
}
fn default_ini(data: &Ini, achieved: &str, time: &str) -> Vec<(String, i64)> {
    data.iter()
        .filter(|(_, v)| v.get(achieved).is_some_and(|x| x == "1"))
        .map(|(k, v)| {
            unlock(
                k,
                seconds_ms(v.get(time).map(String::as_str).unwrap_or("0")),
            )
        })
        .collect()
}
fn goldberg(data: &Value) -> Vec<(String, i64)> {
    let ms = |v: &Value| v["earned_time"].as_i64().unwrap_or(0).saturating_mul(1000);
    match data {
        Value::Array(items) => items
            .iter()
            .filter(|v| v["earned"].as_bool().unwrap_or(false))
            .filter_map(|v| Some(unlock(v["name"].as_str()?, ms(v))))
            .collect(),
        Value::Object(map) => map
            .iter()
            .filter(|(_, v)| v["earned"].as_bool().unwrap_or(false))
            .map(|(k, v)| unlock(k, ms(v)))
            .collect(),
        _ => vec![],
    }
}
fn parse(kind: &str, path: &Path) -> Result<Vec<(String, i64)>, String> {
    Ok(match kind {
        "codex" | "rune" => default_ini(&ini(path)?, "Achieved", "UnlockTime"),
        "onlinefix" => ini(path)?
            .iter()
            .filter_map(|(k, v)| {
                if v.get("achieved").is_some_and(|x| x == "true") {
                    Some(unlock(k, seconds_ms(v.get("timestamp")?)))
                } else if v.get("Achieved").is_some_and(|x| x == "true") {
                    Some(unlock(k, seconds_ms(v.get("TimeUnlocked")?)))
                } else {
                    None
                }
            })
            .collect(),
        "creamapi" => ini(path)?
            .iter()
            .filter(|(_, v)| v.get("achieved").is_some_and(|x| x == "true"))
            .map(|(k, v)| {
                unlock(
                    k,
                    seconds_ms(v.get("unlocktime").map(String::as_str).unwrap_or("0")),
                )
            })
            .collect(),
        "skidrow" => ini(path)?
            .get("Achievements")
            .map(|section| {
                section
                    .iter()
                    .filter_map(|(k, v)| {
                        let parts = v.split('@').collect::<Vec<_>>();
                        (parts.first() == Some(&"1"))
                            .then(|| unlock(k, seconds_ms(parts.last().unwrap_or(&"0"))))
                    })
                    .collect()
            })
            .unwrap_or_default(),
        "rld" => ini(path)?
            .iter()
            .filter(|(k, _)| k.as_str() != "Steam")
            .filter_map(|(k, v)| {
                let time = hex_u32(v.get("Time")?).unwrap_or(0) as i64;
                (hex_u32(v.get("State")?)? == 1).then(|| unlock(k, time * 1000))
            })
            .collect(),
        "goldberg" | "empress" => goldberg(&json(path)?),
        "razor1911" => read_text(path)?
            .lines()
            .filter_map(|line| {
                let mut parts = line.split(' ');
                let (name, flag, time) = (parts.next()?, parts.next()?, parts.next()?);
                (flag == "1").then(|| unlock(name, seconds_ms(time)))
            })
            .collect(),
        "steam" => {
            let data = json(path)?;
            data.as_array()
                .and_then(|items| {
                    items
                        .iter()
                        .find(|item| item[0].as_str() == Some("achievements"))
                })
                .map(|item| {
                    ["vecHighlight", "vecAchievedHidden"]
                        .iter()
                        .flat_map(|list| {
                            item[1]["data"][list]
                                .as_array()
                                .cloned()
                                .unwrap_or_default()
                        })
                        .collect::<Vec<_>>()
                })
                .unwrap_or_default()
                .iter()
                .filter(|a| a["bAchieved"].as_bool().unwrap_or(false))
                .filter_map(|a| {
                    Some(unlock(
                        a["strID"].as_str()?,
                        a["rtUnlocked"].as_i64().unwrap_or(0).saturating_mul(1000),
                    ))
                })
                .collect()
        }
        _ => vec![],
    })
}

fn env_path(key: &str) -> Option<PathBuf> {
    std::env::var_os(key).map(PathBuf::from)
}
/// (kind, folder that contains `<appid>` directories, path below the `<appid>` directory)
fn locations() -> Vec<(&'static str, PathBuf, Vec<&'static str>)> {
    let appdata = env_path("APPDATA").unwrap_or_default();
    let local = env_path("LOCALAPPDATA").unwrap_or_default();
    let program_data = env_path("ProgramData").unwrap_or_else(|| PathBuf::from(r"C:\ProgramData"));
    let public = env_path("PUBLIC").unwrap_or_else(|| PathBuf::from(r"C:\Users\Public"));
    let public_docs = public.join("Documents");
    let docs = env_path("USERPROFILE")
        .unwrap_or_default()
        .join("Documents");
    vec![
        (
            "codex",
            public_docs.join("Steam").join("CODEX"),
            vec!["achievements.ini"],
        ),
        (
            "codex",
            appdata.join("Steam").join("CODEX"),
            vec!["achievements.ini"],
        ),
        (
            "rune",
            public_docs.join("Steam").join("RUNE"),
            vec!["achievements.ini"],
        ),
        (
            "onlinefix",
            public_docs.join("OnlineFix"),
            vec!["Stats", "Achievements.ini"],
        ),
        (
            "onlinefix",
            public_docs.join("OnlineFix"),
            vec!["Achievements.ini"],
        ),
        (
            "goldberg",
            appdata.join("Goldberg SteamEmu Saves"),
            vec!["achievements.json"],
        ),
        (
            "goldberg",
            appdata.join("GSE Saves"),
            vec!["achievements.json"],
        ),
        ("rld", program_data.join("RLD!"), vec!["achievements.ini"]),
        (
            "rld",
            program_data.join("Steam").join("Player"),
            vec!["stats", "achievements.ini"],
        ),
        (
            "rld",
            program_data.join("Steam").join("RLD!"),
            vec!["stats", "achievements.ini"],
        ),
        (
            "rld",
            program_data.join("Steam").join("dodi"),
            vec!["stats", "achievements.ini"],
        ),
        (
            "empress",
            appdata.join("EMPRESS").join("remote"),
            vec!["achievements.json"],
        ),
        (
            "skidrow",
            docs.join("SKIDROW"),
            vec!["SteamEmu", "UserStats", "achiev.ini"],
        ),
        (
            "skidrow",
            docs.join("Player"),
            vec!["SteamEmu", "UserStats", "achiev.ini"],
        ),
        (
            "skidrow",
            local.join("SKIDROW"),
            vec!["SteamEmu", "UserStats", "achiev.ini"],
        ),
        (
            "creamapi",
            appdata.join("CreamAPI"),
            vec!["stats", "CreamAPI.Achievements.cfg"],
        ),
        ("razor1911", appdata.join(".1911"), vec!["achievement"]),
    ]
}
#[cfg(windows)]
fn steam_userdata() -> Vec<PathBuf> {
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    let Ok(key) = RegKey::predef(HKEY_CURRENT_USER).open_subkey(r"Software\Valve\Steam") else {
        return vec![];
    };
    let Ok(root) = key.get_value::<String, _>("SteamPath") else {
        return vec![];
    };
    fs::read_dir(PathBuf::from(root).join("userdata"))
        .map(|entries| entries.flatten().map(|e| e.path()).collect())
        .unwrap_or_default()
}
#[cfg(not(windows))]
fn steam_userdata() -> Vec<PathBuf> {
    vec![]
}
/// Dishonored shipped under several app ids (same special case Hydra keeps).
fn app_ids(object_id: &str) -> Vec<String> {
    if object_id == "205100" {
        return ["205100", "217980", "31292"].map(String::from).to_vec();
    }
    vec![object_id.to_string()]
}
fn numeric(id: &str) -> bool {
    !id.is_empty() && id.len() < 20 && id.chars().all(|c| c.is_ascii_digit())
}
pub fn scan_local(object_id: &str) -> Vec<Achievement> {
    if !numeric(object_id) {
        return vec![];
    }
    let mut files: Vec<(&str, PathBuf)> = vec![];
    for (kind, folder, tail) in locations() {
        for id in app_ids(object_id) {
            let mut path = folder.join(&id);
            path.extend(&tail);
            files.push((kind, path));
        }
    }
    if let Some(public) = env_path("PUBLIC") {
        for id in app_ids(object_id) {
            files.push((
                "empress",
                public
                    .join("Documents")
                    .join("EMPRESS")
                    .join(&id)
                    .join("remote")
                    .join(&id)
                    .join("achievements.json"),
            ));
        }
    }
    for user in steam_userdata() {
        files.push((
            "steam",
            user.join("config")
                .join("librarycache")
                .join(format!("{object_id}.json")),
        ));
    }
    let stamp = now();
    let mut found = BTreeMap::<String, Achievement>::new();
    for (kind, path) in files {
        if !path.is_file() {
            continue;
        }
        let Ok(items) = parse(kind, &path) else {
            continue;
        };
        for (id, at) in items.into_iter().filter(|(id, _)| !id.is_empty()) {
            let entry = found.entry(id.clone()).or_insert_with(|| Achievement {
                id: id.clone(),
                name: id.clone(),
                unlocked_at: at,
                source: kind.into(),
                first_seen: stamp.clone(),
            });
            // Prefer the earliest reported unlock if several sources reported it.
            if at > 0 && (entry.unlocked_at == 0 || at < entry.unlocked_at) {
                entry.unlocked_at = at;
                entry.source = kind.into();
            }
        }
    }
    found.into_values().collect()
}

/// Full achievement list (locked and unlocked, with names, descriptions and icon URLs) from
/// Steam's own cache on this PC. Returns nothing if the Steam client never cached the game.
pub fn steam_schema(object_id: &str) -> (Vec<(String, Meta)>, Option<u32>) {
    if !numeric(object_id) {
        return (vec![], None);
    }
    let image_ok = |url: &str| url.starts_with("https://") && !url.contains(char::is_whitespace);
    for user in steam_userdata() {
        let path = user
            .join("config")
            .join("librarycache")
            .join(format!("{object_id}.json"));
        let Ok(data) = json(&path) else { continue };
        let Some(block) = data
            .as_array()
            .and_then(|items| items.iter().find(|i| i[0].as_str() == Some("achievements")))
            .map(|i| i[1]["data"].clone())
        else {
            continue;
        };
        let total = block["nTotal"].as_u64().map(|n| n as u32);
        let mut out = vec![];
        for list in ["vecHighlight", "vecUnachieved", "vecAchievedHidden"] {
            for a in block[list].as_array().into_iter().flatten() {
                let Some(id) = a["strID"].as_str().filter(|id| !id.is_empty()) else {
                    continue;
                };
                out.push((
                    id.to_string(),
                    Meta {
                        name: a["strName"].as_str().unwrap_or(id).into(),
                        description: a["strDescription"].as_str().unwrap_or("").into(),
                        image: a["strImage"]
                            .as_str()
                            .filter(|u| image_ok(u))
                            .unwrap_or("")
                            .into(),
                        rarity: a["flAchieved"].as_f64(),
                    },
                ));
            }
        }
        if !out.is_empty() {
            return (out, total.filter(|t| *t > 0));
        }
    }
    (vec![], None)
}
/// Stores an achievement list fetched from Noir's own server so it stays available offline
/// and after uninstall. Input comes from the frontend, so it is bounded and sanitized.
pub fn set_schema(root: &Path, user: &str, game_id: &str, items: &[Value]) -> Result<(), String> {
    let mut records = load(root, user)?;
    let record = records.entry(game_id.to_string()).or_default();
    let cut = |v: &Value, n: usize| v.as_str().unwrap_or("").chars().take(n).collect::<String>();
    for item in items.iter().take(2000) {
        let id = cut(&item["id"], 200);
        if id.is_empty() {
            continue;
        }
        let image = cut(&item["image"], 500);
        record.schema.insert(
            id.clone(),
            Meta {
                name: match cut(&item["name"], 200) {
                    n if n.is_empty() => id,
                    n => n,
                },
                description: cut(&item["description"], 1000),
                image: if image.starts_with("https://") {
                    image
                } else {
                    String::new()
                },
                rarity: item["rarity"]
                    .as_f64()
                    .filter(|r| (0.0..=100.0).contains(r)),
            },
        );
    }
    if !items.is_empty() {
        record.total = Some(record.schema.len().min(u32::MAX as usize) as u32);
        record.total_checked = now();
    }
    save(root, user, &records)
}

/// Steam's public store API reports how many achievements a game has.
pub async fn steam_total(object_id: &str) -> Option<u32> {
    if !numeric(object_id) {
        return None;
    }
    let client = crate::sources::client().ok()?;
    let url = format!(
        "https://store.steampowered.com/api/appdetails?appids={object_id}&filters=achievements"
    );
    let value: Value = client.get(url).send().await.ok()?.json().await.ok()?;
    let data = &value[object_id];
    if data["success"].as_bool() != Some(true) {
        return None;
    }
    // Games without achievements return an empty `data`; that is a real answer of zero.
    Some(data["data"]["achievements"]["total"].as_u64().unwrap_or(0) as u32)
}

fn executable_exists(library: &Library, id: &str) -> (bool, String) {
    let path = library
        .installs
        .get(id)
        .map(|i| i.executable.clone())
        .unwrap_or_default();
    (!path.is_empty() && Path::new(&path).is_file(), path)
}
/// Updates install history. An executable that was seen before and is now missing means the
/// game was uninstalled (or moved); the timestamp is kept even if the library entry is removed.
fn track_install(record: &mut Record, exists: bool, path: &str) {
    let stamp = now();
    if exists {
        if record.first_installed_at.is_empty() {
            record.first_installed_at = stamp.clone();
        }
        record.last_installed_at = stamp;
        record.uninstalled_at.clear();
        record.last_executable = path.into();
    } else if !record.last_installed_at.is_empty() && record.uninstalled_at.is_empty() {
        record.uninstalled_at = stamp;
    }
}
fn status(record: &Record, exists: bool) -> &'static str {
    if exists {
        "installed"
    } else if !record.last_installed_at.is_empty() {
        "uninstalled"
    } else {
        "not_installed"
    }
}
fn view(record: &Record, exists: bool) -> Value {
    // Every achievement we know about: unlocked ones first (newest first), then locked ones.
    let mut list = record
        .schema
        .keys()
        .chain(record.achievements.keys())
        .collect::<std::collections::BTreeSet<_>>()
        .into_iter()
        .map(|id| {
            let meta = record.schema.get(id);
            let got = record.achievements.get(id);
            serde_json::json!({
                "id": id,
                "name": meta.map(|m| m.name.as_str()).filter(|n| !n.is_empty()).unwrap_or(id),
                "description": meta.map(|m| m.description.as_str()).unwrap_or(""),
                "image": meta.map(|m| m.image.as_str()).unwrap_or(""),
                "rarity": meta.and_then(|m| m.rarity),
                "unlocked": got.is_some(),
                "unlocked_at": got.map(|a| a.unlocked_at).unwrap_or(0),
                "source": got.map(|a| a.source.as_str()).unwrap_or(""),
            })
        })
        .collect::<Vec<_>>();
    list.sort_by(|a, b| {
        b["unlocked"]
            .as_bool()
            .cmp(&a["unlocked"].as_bool())
            .then(b["unlocked_at"].as_i64().cmp(&a["unlocked_at"].as_i64()))
            .then(a["name"].as_str().cmp(&b["name"].as_str()))
    });
    serde_json::json!({
        "status": status(record, exists),
        "installed": exists,
        "firstInstalledAt": record.first_installed_at,
        "lastInstalledAt": record.last_installed_at,
        "uninstalledAt": record.uninstalled_at,
        "lastExecutable": record.last_executable,
        "achievements": list,
        "unlockedCount": record.achievements.len(),
        "totalAchievements": record.total,
        "lastScan": record.last_scan,
    })
}

/// Scans one game and returns its stats, merging new unlocks into the permanent history.
pub async fn game(
    root: &Path,
    user: &str,
    library: &Library,
    id: &str,
    object_id: &str,
    shop: &str,
) -> Result<Value, String> {
    let mut records = load(root, user)?;
    let record = records.entry(id.to_string()).or_default();
    let (exists, path) = executable_exists(library, id);
    track_install(record, exists, &path);
    if shop == "steam" {
        merge(record, scan_local(object_id));
        let (schema, total) = steam_schema(object_id);
        for (id, meta) in schema {
            record.schema.insert(id, meta);
        }
        if let Some(total) = total {
            record.total = Some(total);
            record.total_checked = now();
        }
        let stale = chrono::DateTime::parse_from_rfc3339(&record.total_checked)
            .map(|t| {
                chrono::Utc::now()
                    .signed_duration_since(t.with_timezone(&chrono::Utc))
                    .num_days()
                    >= 7
            })
            .unwrap_or(true);
        if record.total.is_none() || stale {
            if let Some(total) = steam_total(object_id).await {
                record.total = Some(total);
                record.total_checked = now();
            }
        }
    }
    record.last_scan = now();
    let mut result = view(record, exists);
    save(root, user, &records)?;
    Ok(result)
}
fn merge(record: &mut Record, found: Vec<Achievement>) {
    for item in found {
        let existing = record
            .achievements
            .entry(item.id.clone())
            .or_insert_with(|| item.clone());
        if item.unlocked_at > 0
            && (existing.unlocked_at == 0 || item.unlocked_at < existing.unlocked_at)
        {
            existing.unlocked_at = item.unlocked_at;
            existing.source = item.source;
        }
    }
}
/// Cheap library-wide summary (no network): install state and unlock counts.
pub fn overview(root: &Path, user: &str, library: &Library) -> Result<Value, String> {
    let mut records = load(root, user)?;
    let mut out = serde_json::Map::new();
    for game in &library.games {
        let record = records.entry(game.id.clone()).or_default();
        let (exists, path) = executable_exists(library, &game.id);
        track_install(record, exists, &path);
        if game.shop == "steam" && !game.deleted {
            merge(record, scan_local(&game.object_id));
        }
        out.insert(
            game.id.clone(),
            serde_json::json!({
                "status": status(record, exists),
                "unlocked": record.achievements.len(),
                "total": record.total,
                "uninstalledAt": record.uninstalled_at,
            }),
        );
    }
    save(root, user, &records)?;
    Ok(Value::Object(out))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn temp(name: &str, body: &str) -> PathBuf {
        let path =
            std::env::temp_dir().join(format!("panther-stats-{}-{name}", uuid::Uuid::new_v4()));
        fs::write(&path, body).unwrap();
        path
    }
    #[test]
    fn codex_and_goldberg_formats_parse() {
        let codex = temp(
            "a.ini",
            "\u{feff}[ACH_ONE]\r\nAchieved=1\r\nUnlockTime=1700000000\r\n[ACH_TWO]\r\nAchieved=0\r\n",
        );
        assert_eq!(
            parse("codex", &codex).unwrap(),
            vec![("ACH_ONE".to_string(), 1_700_000_000_000)]
        );
        let gold = temp(
            "b.json",
            r#"{"A":{"earned":true,"earned_time":5},"B":{"earned":false}}"#,
        );
        assert_eq!(
            parse("goldberg", &gold).unwrap(),
            vec![("A".to_string(), 5000)]
        );
        let list = temp("c.json", r#"[{"name":"X","earned":true,"earned_time":2}]"#);
        assert_eq!(
            parse("empress", &list).unwrap(),
            vec![("X".to_string(), 2000)]
        );
    }
    #[test]
    fn rld_skidrow_and_onlinefix_formats_parse() {
        let rld = temp(
            "d.ini",
            "[Steam]\nx=1\n[ONE]\nState=01000000\nTime=80f9b265\n[TWO]\nState=00000000\n",
        );
        assert_eq!(parse("rld", &rld).unwrap().len(), 1);
        let sk = temp("e.ini", "[Achievements]\nONE=1@x@1700000000\nTWO=0@x@0\n");
        assert_eq!(
            parse("skidrow", &sk).unwrap(),
            vec![("ONE".to_string(), 1_700_000_000_000)]
        );
        let of = temp(
            "f.ini",
            "[ONE]\nachieved=true\ntimestamp=10\n[TWO]\nAchieved=true\nTimeUnlocked=1700000\n",
        );
        assert_eq!(parse("onlinefix", &of).unwrap().len(), 2);
    }
    #[test]
    fn install_history_survives_uninstall_and_reinstall() {
        let mut record = Record::default();
        track_install(&mut record, false, "");
        assert_eq!(status(&record, false), "not_installed");
        track_install(&mut record, true, "C:/g/game.exe");
        assert_eq!(status(&record, true), "installed");
        track_install(&mut record, false, "");
        assert_eq!(status(&record, false), "uninstalled");
        assert!(!record.uninstalled_at.is_empty());
        let first = record.first_installed_at.clone();
        track_install(&mut record, true, "C:/g/game.exe");
        assert!(record.uninstalled_at.is_empty());
        assert_eq!(record.first_installed_at, first);
    }
    #[test]
    fn unlocks_are_never_forgotten() {
        let mut record = Record::default();
        let item = |id: &str, at| Achievement {
            id: id.into(),
            name: id.into(),
            unlocked_at: at,
            ..Default::default()
        };
        merge(&mut record, vec![item("A", 100), item("B", 0)]);
        merge(&mut record, vec![item("A", 50)]);
        assert_eq!(record.achievements.len(), 2);
        assert_eq!(record.achievements["A"].unlocked_at, 50);
    }
    #[test]
    fn view_lists_locked_and_unlocked_with_details() {
        let mut record = Record::default();
        for (id, name) in [("a", "Alpha"), ("b", "Beta")] {
            record.schema.insert(
                id.into(),
                Meta {
                    name: name.into(),
                    description: format!("{name} desc"),
                    image: "https://cdn.example/x.jpg".into(),
                    rarity: Some(12.5),
                },
            );
        }
        merge(
            &mut record,
            vec![Achievement {
                id: "b".into(),
                unlocked_at: 9,
                source: "steam".into(),
                ..Default::default()
            }],
        );
        // An unlock whose details are unknown (emulator-only game) still appears.
        merge(
            &mut record,
            vec![Achievement {
                id: "z".into(),
                ..Default::default()
            }],
        );
        let view = view(&record, false);
        let ids = view["achievements"]
            .as_array()
            .unwrap()
            .iter()
            .map(|a| {
                (
                    a["id"].as_str().unwrap().to_string(),
                    a["unlocked"].as_bool().unwrap(),
                )
            })
            .collect::<Vec<_>>();
        assert_eq!(ids[0], ("b".to_string(), true));
        assert!(ids.contains(&("a".to_string(), false)));
        assert!(ids.contains(&("z".to_string(), true)));
        assert_eq!(view["achievements"][0]["description"], "Beta desc");
        assert_eq!(view["unlockedCount"], 2);
    }
    #[test]
    fn server_schema_is_sanitized_and_kept() {
        let root = std::env::temp_dir().join(format!("panther-schema-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let user = uuid::Uuid::new_v4().to_string();
        let items = vec![
            serde_json::json!({"id":"A","name":"Alpha","description":"d","image":"https://cdn.example/a.jpg","rarity":12.5}),
            serde_json::json!({"id":"B","name":"","image":"javascript:alert(1)","rarity":900}),
            serde_json::json!({"id":""}),
        ];
        set_schema(&root, &user, "steam:1", &items).unwrap();
        let record = &load(&root, &user).unwrap()["steam:1"];
        assert_eq!(record.schema.len(), 2);
        assert_eq!(record.total, Some(2));
        assert_eq!(record.schema["A"].rarity, Some(12.5));
        assert_eq!(record.schema["B"].name, "B");
        assert!(record.schema["B"].image.is_empty());
        assert_eq!(record.schema["B"].rarity, None);
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn non_numeric_ids_are_not_scanned() {
        assert!(scan_local("../evil").is_empty());
        assert!(scan_local("").is_empty());
    }
}
