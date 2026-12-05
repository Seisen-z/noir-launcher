use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Game {
    pub id: String,
    pub shop: String,
    pub object_id: String,
    pub title: String,
    pub image: String,
    pub favorite: bool,
    pub updated_at: String,
    pub deleted: bool,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Install {
    pub executable: String,
    pub save_dir: String,
    pub arguments: Vec<String>,
    #[serde(default)]
    pub save_dirs: Vec<String>,
    #[serde(default = "cloud_enabled")]
    pub auto_cloud: bool,
}
fn cloud_enabled() -> bool {
    true
}
impl Default for Install {
    fn default() -> Self {
        Self {
            executable: String::new(),
            save_dir: String::new(),
            arguments: Vec::new(),
            save_dirs: Vec::new(),
            auto_cloud: true,
        }
    }
}
#[derive(Clone, Serialize, Deserialize)]
pub struct PlaySession {
    pub id: String,
    pub game_id: String,
    pub device_id: String,
    pub started_at: String,
    pub seconds: u64,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct ActiveGame {
    pub session_id: String,
    pub game_id: String,
    pub pid: u32,
    pub process_start: u64,
}
/// A named list of library games (synced with the account).
#[derive(Clone, Serialize, Deserialize)]
pub struct Collection {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub game_ids: Vec<String>,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Preferences {
    pub sort: String,
    pub start_page: String,
    #[serde(default)]
    pub content: crate::settings::Content,
    #[serde(default)]
    pub notifications: crate::settings::Notifications,
    /// Store connections (identity + owned games only, never credentials).
    #[serde(default)]
    pub integrations: Vec<serde_json::Value>,
    #[serde(default)]
    pub collections: Vec<Collection>,
    pub updated_at: String,
}
impl Default for Preferences {
    fn default() -> Self {
        Self {
            sort: "recent".into(),
            start_page: "discover".into(),
            content: Default::default(),
            notifications: Default::default(),
            integrations: Vec::new(),
            collections: Vec::new(),
            updated_at: "1970-01-01T00:00:00.000Z".into(),
        }
    }
}
#[derive(Clone, Default, Serialize, Deserialize)]
pub struct Library {
    pub games: Vec<Game>,
    pub installs: BTreeMap<String, Install>,
    pub sessions: Vec<PlaySession>,
    pub active: Vec<ActiveGame>,
    pub preferences: Preferences,
}
pub fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}
pub fn valid_user(user: &str) -> Result<(), String> {
    uuid::Uuid::parse_str(user)
        .map(|_| ())
        .map_err(|_| "Invalid account identifier".into())
}
