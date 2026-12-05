use crate::{model::valid_user, store};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use tokio::process::Command;
use uuid::Uuid;

#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OwnedGame {
    pub object_id: String,
    pub title: String,
    pub image: String,
    #[serde(default)]
    pub minutes: u64,
    #[serde(default)]
    pub namespace: String,
    #[serde(default)]
    pub catalog_id: String,
}
#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Connection {
    pub provider: String,
    pub account_id: String,
    pub display_name: String,
    pub synced_at: String,
    pub games: Vec<OwnedGame>,
}
pub struct Integrations {
    pub root: PathBuf,
    pub resources: PathBuf,
    pub operation: tokio::sync::Mutex<()>,
}
fn provider(value: &str) -> Result<&str, String> {
    if matches!(value, "steam" | "epic") {
        Ok(value)
    } else {
        Err("Unsupported integration".into())
    }
}
impl Integrations {
    fn directory(&self, user: &str) -> Result<PathBuf, String> {
        valid_user(user)?;
        let path = self.root.join("integrations").join(user);
        fs::create_dir_all(&path).map_err(|e| e.to_string())?;
        Ok(path)
    }
    pub fn list(&self, user: &str) -> Result<Value, String> {
        let root = self.directory(user)?;
        let mut connections = Vec::<Connection>::new();
        for p in ["steam", "epic"] {
            let file = root.join(format!("{p}.json"));
            if file.exists() {
                connections.push(store::read_json(&file)?);
            }
        }
        Ok(json!(connections))
    }
    /// Re-creates account-synced Steam connections on this PC. Only identity and
    /// owned-game metadata are restored; no credentials ever leave a device.
    pub fn restore(&self, user: &str, items: &Value) -> Result<(), String> {
        let list = items.as_array().ok_or("Missing connections")?;
        for item in list.iter().take(2) {
            let Ok(connection) = serde_json::from_value::<Connection>(item.clone()) else {
                continue;
            };
            if connection.provider != "steam" || validate_connection(&connection).is_err() {
                continue;
            }
            let file = self.directory(user)?.join("steam.json");
            if !file.exists() {
                self.save(user, &connection)?;
            }
        }
        Ok(())
    }
    fn save(&self, user: &str, connection: &Connection) -> Result<(), String> {
        validate_connection(connection)?;
        store::atomic_json(
            &self
                .directory(user)?
                .join(format!("{}.json", provider(&connection.provider)?)),
            connection,
        )
    }
    pub async fn disconnect(
        &self,
        app: &tauri::AppHandle,
        user: &str,
        p: &str,
    ) -> Result<(), String> {
        provider(p)?;
        let root = self.directory(user)?;
        if let Some(window) = app.get_webview_window(&format!("{p}-connect")) {
            window.destroy().map_err(|e| e.to_string())?;
        }
        for name in [format!("{p}.json"), format!("{p}-session.dpapi")] {
            let file = root.join(name);
            if file.exists() {
                fs::remove_file(file).map_err(|e| e.to_string())?;
            }
        }
        {
            let profile = root.join(format!("{p}-browser"));
            if profile.exists() {
                tokio::time::sleep(Duration::from_secs(2)).await;
                fs::remove_dir_all(profile).map_err(|_| {
                    "Disconnected. Close Noir and retry disconnect to clear browser cookies."
                        .to_string()
                })?;
            }
        }
        Ok(())
    }
    pub fn steam_connect(
        self: &Arc<Self>,
        app: &tauri::AppHandle,
        user: &str,
    ) -> Result<(), String> {
        let root = self.directory(user)?;
        if app.get_webview_window("steam-connect").is_some() {
            return Err("Finish or close the existing Steam sign-in window first".into());
        }
        let callback = format!("https://panther.invalid/{}", Uuid::new_v4());
        let script =
            include_str!("steam-session.js").replace("__CALLBACK__", &json!(callback).to_string());
        let expected: reqwest::Url = callback.parse().map_err(|_| "Invalid callback")?;
        let handle = app.clone();
        let service = self.clone();
        let user = user.to_string();
        let pending = Arc::new(Mutex::new((
            0u64,
            String::new(),
            String::new(),
            Vec::<OwnedGame>::new(),
            None::<u64>,
        )));
        WebviewWindowBuilder::new(
            app,
            "steam-connect",
            WebviewUrl::External(
                "https://store.steampowered.com/login/?redir=explore%2F"
                    .parse()
                    .unwrap(),
            ),
        )
        .title("Noir - Connect Steam")
        .inner_size(960.0, 800.0)
        .data_directory(root.join("steam-browser"))
        .on_navigation(move |url| {
            if url.origin() == expected.origin() && url.path() == expected.path() {
                let result = (|| -> Result<bool, String> {
                    let raw = url
                        .query_pairs()
                        .find(|(k, _)| k == "data")
                        .ok_or("Missing Steam response")?
                        .1
                        .into_owned();
                    if raw.len() > 256 * 1024 {
                        return Err("Steam response chunk is too large".into());
                    }
                    let value: Value =
                        serde_json::from_str(&raw).map_err(|_| "Invalid Steam response")?;
                    if value["error"].is_string() {
                        return Err(
                            "Steam library could not be read. Check the sign-in and retry sync."
                                .into(),
                        );
                    }
                    let mut data = pending
                        .lock()
                        .map_err(|_| "Steam connection was interrupted")?;
                    let seq = value["sequence"].as_u64().ok_or("Missing sequence")?;
                    let count = value["count"]
                        .as_u64()
                        .filter(|v| *v <= 20000)
                        .ok_or("Invalid library count")?;
                    let id = value["accountId"]
                        .as_str()
                        .ok_or("Missing Steam identity")?;
                    if seq != data.0 || (data.0 > 0 && (data.1 != id || data.4 != Some(count))) {
                        return Err("Steam library response order changed. Retry sync.".into());
                    }
                    data.1 = id.to_string();
                    data.2 = value["displayName"].as_str().unwrap_or(id).to_string();
                    data.4 = Some(count);
                    let chunk: Vec<OwnedGame> = serde_json::from_value(value["games"].clone())
                        .map_err(|_| "Invalid Steam games")?;
                    if chunk.len() > 40 || data.3.len() + chunk.len() > count as usize {
                        return Err("Invalid Steam library size".into());
                    }
                    data.3.extend(chunk);
                    data.0 += 1;
                    let done = value["done"].as_bool().ok_or("Missing completion flag")?;
                    if done {
                        if data.3.len() != count as usize {
                            return Err("Steam library is incomplete".into());
                        }
                        service.save(
                            &user,
                            &Connection {
                                provider: "steam".into(),
                                account_id: data.1.clone(),
                                display_name: data.2.clone(),
                                synced_at: chrono::Utc::now().to_rfc3339(),
                                games: data.3.clone(),
                            },
                        )?;
                    }
                    Ok(done)
                })();
                let app = handle.clone();
                let event_user = user.clone();
                tauri::async_runtime::spawn(async move {
                    match result {
                        Ok(true) => {
                            let _ = app.emit(
                                "panther-integration",
                                json!({"provider":"steam","user":event_user,"ok":true}),
                            );
                            if let Some(w) = app.get_webview_window("steam-connect") {
                                let _ = w.destroy();
                            }
                        }
                        Ok(false) => {
                            if let Some(w) = app.get_webview_window("steam-connect") {
                                let _ = w.eval("window.__pantherNext?.()");
                            }
                        }
                        Err(error) => {
                            let _ = app.emit(
                                "panther-integration",
                                json!({"provider":"steam","user":event_user,"error":error}),
                            );
                        }
                    }
                });
                return false;
            }
            url.scheme() == "https"
                && url.username().is_empty()
                && url.password().is_none()
                && url.host_str() != Some("panther.invalid")
        })
        .on_page_load(move |window, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished)
                && payload.url().host_str() == Some("store.steampowered.com")
                && payload.url().path().starts_with("/explore")
            {
                let _ = window.eval(&script);
            }
        })
        .build()
        .map_err(|e| e.to_string())?;
        Ok(())
    }
    pub fn epic_window(self: &Arc<Self>, app: &tauri::AppHandle, user: &str) -> Result<(), String> {
        let root = self.directory(user)?;
        if app.get_webview_window("epic-connect").is_some() {
            return Err("Finish or close the existing Epic sign-in window first".into());
        }
        let nonce = Uuid::new_v4().to_string();
        let callback = format!("https://panther.invalid/{nonce}");
        let cb = callback.clone();
        let app_handle = app.clone();
        let service = self.clone();
        let user = user.to_string();
        let received = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let script = format!(
            r#"(() => {{ try {{ const value=JSON.parse(document.body.innerText); if(typeof value.authorizationCode==='string') location.href={}+'?data='+encodeURIComponent(JSON.stringify({{code:value.authorizationCode}})); }} catch {{}} }})();"#,
            json!(callback)
        );
        WebviewWindowBuilder::new(
            app,
            "epic-connect",
            WebviewUrl::External(epic_login_url().parse().unwrap()),
        )
        .title("Noir - Connect Epic Games")
        .inner_size(850.0, 850.0)
        .data_directory(root.join("epic-browser"))
        .on_navigation(move |url| {
            if url.as_str().starts_with(&format!("{cb}?")) {
                if received.swap(true, std::sync::atomic::Ordering::SeqCst) {
                    return false;
                }
                let code = url
                    .query_pairs()
                    .find(|(k, _)| k == "data")
                    .and_then(|(_, v)| serde_json::from_str::<Value>(&v).ok())
                    .and_then(|v| v["code"].as_str().map(str::to_string))
                    .unwrap_or_default();
                let service = service.clone();
                let handle = app_handle.clone();
                let user = user.clone();
                tauri::async_runtime::spawn(async move {
                    if let Some(w) = handle.get_webview_window("epic-connect") {
                        let _ = w.destroy();
                    }
                    let _guard = service.operation.lock().await;
                    let result = service.epic_connect(&user, &code).await;
                    let event = match result {
                        Ok(_) => json!({"provider":"epic","user":user,"ok":true}),
                        Err(error) => json!({"provider":"epic","user":user,"error":error}),
                    };
                    let _ = handle.emit("panther-integration", event);
                });
                return false;
            }
            url.scheme() == "https"
                && url.username().is_empty()
                && url.password().is_none()
                && url.host_str() != Some("panther.invalid")
        })
        .on_page_load(move |window, payload| {
            let url = payload.url();
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished)
                && epic_return_url(url)
            {
                let _ = window.eval(&script);
            }
        })
        .build()
        .map_err(|e| e.to_string())?;
        Ok(())
    }
    fn legendary(&self) -> Result<PathBuf, String> {
        let adjacent = std::env::current_exe()
            .map_err(|e| e.to_string())?
            .parent()
            .ok_or("Missing app directory")?
            .join("legendary/legendary.exe");
        [
            adjacent,
            self.resources.join("legendary/legendary.exe"),
            Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/legendary/legendary.exe"),
        ]
        .into_iter()
        .find(|p| p.is_file())
        .ok_or("Legendary is missing. Keep the legendary folder beside Noir.exe.".into())
    }
    async fn epic_run(&self, user: &str, args: &[&str], restore: bool) -> Result<Vec<u8>, String> {
        let root = self.directory(user)?;
        let work = root.join("epic-runtime");
        fs::create_dir_all(&work).map_err(|e| e.to_string())?;
        fs::write(work.join("config.ini"),"[Legendary]\ndisable_update_check = true\ndisable_update_notice = true\ndisable_auto_aliasing = true\n").map_err(|e|e.to_string())?;
        let session = root.join("epic-session.dpapi");
        let plain = work.join("user.json");
        // Recover credentials from an interrupted previous operation before doing any new work.
        if plain.exists() {
            seal_session(&plain, &session)?;
        }
        if restore {
            if !session.exists() {
                return Err("Connect your Epic Games account first".into());
            }
            fs::write(
                &plain,
                store::protect(&fs::read(&session).map_err(|e| e.to_string())?, false)?,
            )
            .map_err(|e| e.to_string())?;
        }
        let result = async {
            let mut cmd = Command::new(self.legendary()?);
            cmd.args(["--api-timeout", "15"])
                .args(args)
                .env("LEGENDARY_CONFIG_PATH", &work)
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::piped())
                .stderr(std::process::Stdio::null())
                .kill_on_drop(true);
            #[cfg(windows)]
            cmd.creation_flags(0x08000000);
            let mut child = cmd.spawn().map_err(|_| "Could not start Legendary")?;
            let pid = child.id().ok_or("Legendary did not start")?;
            let stdout = child.stdout.take().ok_or("Missing Legendary response")?;
            let reader = tokio::spawn(async move {
                use tokio::io::AsyncReadExt;
                let mut bytes = Vec::new();
                stdout
                    .take(32 * 1024 * 1024 + 1)
                    .read_to_end(&mut bytes)
                    .await
                    .map(|_| bytes)
            });
            let status = match tokio::time::timeout(Duration::from_secs(120), child.wait()).await {
                Ok(status) => status.map_err(|_| "Epic operation failed")?,
                Err(_) => {
                    #[cfg(windows)]
                    {
                        let mut kill = Command::new(
                            PathBuf::from(
                                std::env::var_os("SystemRoot")
                                    .ok_or("Windows directory not found")?,
                            )
                            .join("System32/taskkill.exe"),
                        );
                        kill.args(["/PID", &pid.to_string(), "/T", "/F"])
                            .creation_flags(0x08000000)
                            .stdout(std::process::Stdio::null())
                            .stderr(std::process::Stdio::null());
                        let _ = kill.status().await;
                    }
                    let _ = child.kill().await;
                    reader.abort();
                    return Err("Epic request timed out. Retry the connection.".into());
                }
            };
            let bytes = reader
                .await
                .map_err(|_| "Epic response interrupted")?
                .map_err(|_| "Epic response failed")?;
            if !status.success() {
                return Err(
                    "Epic rejected the request. Sign in again if the code or session has expired."
                        .into(),
                );
            }
            if bytes.len() > 32 * 1024 * 1024 {
                return Err("Epic library response is too large".into());
            }
            Ok(bytes)
        }
        .await;
        let sealed = if plain.exists() {
            seal_session(&plain, &session)
        } else {
            Ok(())
        };
        sealed?;
        result
    }
    pub async fn epic_connect(&self, user: &str, input: &str) -> Result<Value, String> {
        let code = parse_epic_code(input)?;
        self.epic_run(user, &["auth", "--code", &code], false)
            .await?;
        let old = self.directory(user)?.join("epic.json");
        if old.exists() {
            fs::remove_file(old).map_err(|e| e.to_string())?;
        }
        self.epic_sync(user).await
    }
    pub async fn epic_sync(&self, user: &str) -> Result<Value, String> {
        let bytes = self.epic_run(user, &["list-games", "--json"], true).await?;
        let raw: Value =
            serde_json::from_slice(&bytes).map_err(|_| "Epic returned an invalid library")?;
        let games = epic_games(&raw)?;
        let root = self.directory(user)?;
        let identity: Value = serde_json::from_slice(&store::protect(
            &fs::read(root.join("epic-session.dpapi")).map_err(|e| e.to_string())?,
            false,
        )?)
        .map_err(|_| "Invalid Epic session")?;
        let account = identity["account_id"]
            .as_str()
            .ok_or("Missing Epic identity")?;
        let display = identity["displayName"]
            .as_str()
            .ok_or("Missing Epic display name")?;
        let connection = Connection {
            provider: "epic".into(),
            account_id: account.into(),
            display_name: display.into(),
            games,
            synced_at: chrono::Utc::now().to_rfc3339(),
        };
        self.save(user, &connection)?;
        Ok(json!(connection))
    }
    pub fn store_action(&self, user: &str, p: &str, id: &str, install: bool) -> Result<(), String> {
        provider(p)?;
        let connection: Connection =
            store::read_json(&self.directory(user)?.join(format!("{p}.json")))?;
        validate_connection(&connection)?;
        let game = connection
            .games
            .iter()
            .find(|g| g.object_id == id)
            .ok_or("Sync this game from your owned library first")?;
        let url = if p == "steam" {
            format!(
                "steam://{}/{}",
                if install { "install" } else { "rungameid" },
                game.object_id
            )
        } else {
            let artifact = if game.namespace.is_empty() || game.catalog_id.is_empty() {
                game.object_id.clone()
            } else {
                format!("{}:{}:{}", game.namespace, game.catalog_id, game.object_id)
            };
            let encoded = artifact.replace(':', "%3A");
            format!(
                "com.epicgames.launcher://apps/{encoded}?action={}&silent=false",
                if install { "install" } else { "launch" }
            )
        };
        open_store_uri(&url)
    }
}
pub fn epic_login_url() -> &'static str {
    "https://www.epicgames.com/id/login?redirectUrl=https%3A%2F%2Fwww.epicgames.com%2Fid%2Fapi%2Fredirect%3FclientId%3D34a02cf8f4414e29b15921876da36f9a%26responseType%3Dcode"
}
fn epic_return_url(url: &reqwest::Url) -> bool {
    url.scheme() == "https"
        && url.host_str() == Some("www.epicgames.com")
        && url.port_or_known_default() == Some(443)
        && url.username().is_empty()
        && url.password().is_none()
        && url.path() == "/id/api/redirect"
        && url
            .query_pairs()
            .filter(|(k, _)| k == "clientId")
            .map(|(_, v)| v.into_owned())
            .collect::<Vec<_>>()
            == ["34a02cf8f4414e29b15921876da36f9a"]
        && url
            .query_pairs()
            .filter(|(k, _)| k == "responseType")
            .map(|(_, v)| v.into_owned())
            .collect::<Vec<_>>()
            == ["code"]
}
fn validate_connection(c: &Connection) -> Result<(), String> {
    provider(&c.provider)?;
    let id_valid = if c.provider == "steam" {
        c.account_id.len() == 17 && c.account_id.bytes().all(|b| b.is_ascii_digit())
    } else {
        c.account_id.len() == 32 && c.account_id.bytes().all(|b| b.is_ascii_hexdigit())
    };
    if !id_valid || c.display_name.is_empty() || c.display_name.len() > 256 || c.games.len() > 20000
    {
        return Err("Invalid store identity or library".into());
    }
    let mut seen = std::collections::HashSet::new();
    for g in &c.games {
        if g.object_id.is_empty()
            || g.object_id.len() > 255
            || !g
                .object_id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
            || g.title.is_empty()
            || g.title.len() > 2048
            || !seen.insert(&g.object_id)
            || (c.provider == "steam" && !g.object_id.bytes().all(|b| b.is_ascii_digit()))
        {
            return Err("Invalid or duplicate store game".into());
        }
        for id in [&g.namespace, &g.catalog_id] {
            if id.len() > 255
                || !id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
            {
                return Err("Invalid Epic launch identity".into());
            }
        }
    }
    Ok(())
}
fn seal_session(plain: &Path, sealed: &Path) -> Result<(), String> {
    let result = seal_session_inner(plain, sealed);
    if plain.exists() {
        fs::remove_file(plain).map_err(|_| {
            "Could not clear temporary Epic credentials. Close Noir and retry.".to_string()
        })?;
    }
    result
}
fn seal_session_inner(plain: &Path, sealed: &Path) -> Result<(), String> {
    let bytes = fs::read(plain).map_err(|e| e.to_string())?;
    let value: Value = serde_json::from_slice(&bytes).map_err(|_| "Invalid Epic credentials")?;
    for name in ["access_token", "refresh_token", "account_id", "displayName"] {
        if value[name].as_str().unwrap_or("").is_empty() {
            return Err("Epic sign-in did not return a valid session".into());
        }
    }
    let temp = sealed.with_extension("tmp");
    fs::write(&temp, store::protect(&bytes, true)?).map_err(|e| e.to_string())?;
    fs::rename(temp, sealed).map_err(|e| e.to_string())?;
    fs::remove_file(plain).map_err(|e| e.to_string())
}
fn parse_epic_code(input: &str) -> Result<String, String> {
    let code = if input.trim().starts_with('{') {
        let v: Value = serde_json::from_str(input.trim())
            .map_err(|_| "Paste Epic's authorizationCode response")?;
        v["authorizationCode"].as_str().unwrap_or("").to_string()
    } else {
        input.trim().to_string()
    };
    if !(16..=512).contains(&code.len())
        || !code
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err("Paste the authorization code from the Epic browser response".into());
    }
    Ok(code)
}
fn epic_games(raw: &Value) -> Result<Vec<OwnedGame>, String> {
    let list = raw
        .as_array()
        .filter(|g| g.len() <= 20000)
        .ok_or("Epic library is invalid")?;
    let mut games = Vec::new();
    for value in list {
        if value["metadata"]["mainGameItem"].is_array()
            && !value["metadata"]["mainGameItem"]
                .as_array()
                .unwrap()
                .is_empty()
        {
            continue;
        }
        let id = value["app_name"]
            .as_str()
            .ok_or("Epic game is missing its app name")?;
        let title = value["app_title"]
            .as_str()
            .ok_or("Epic game is missing its title")?;
        let meta = &value["metadata"];
        let image = meta["keyImages"]
            .as_array()
            .and_then(|a| {
                a.iter()
                    .find(|i| i["type"] == "DieselGameBoxWide")
                    .or_else(|| a.first())
            })
            .and_then(|i| i["url"].as_str())
            .unwrap_or("");
        games.push(OwnedGame {
            object_id: id.into(),
            title: title.into(),
            image: image.into(),
            minutes: 0,
            namespace: meta["namespace"].as_str().unwrap_or("").into(),
            catalog_id: meta["id"].as_str().unwrap_or("").into(),
        });
    }
    Ok(games)
}
fn open_store_uri(uri: &str) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        use winreg::{enums::HKEY_CLASSES_ROOT, RegKey};
        let scheme = uri.split(':').next().ok_or("Invalid store URI")?;
        RegKey::predef(HKEY_CLASSES_ROOT)
            .open_subkey(format!("{scheme}\\shell\\open\\command"))
            .map_err(|_| {
                format!(
                    "Install the {} client before using this action",
                    if scheme == "steam" {
                        "Steam"
                    } else {
                        "Epic Games Launcher"
                    }
                )
            })?;
        let root = std::env::var_os("SystemRoot").ok_or("Windows directory not found")?;
        std::process::Command::new(PathBuf::from(root).join("explorer.exe"))
            .arg(uri)
            .creation_flags(0x08000000)
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = uri;
        Err("Store handoff currently requires Windows".into())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn epic_code_is_bounded_and_never_accepts_shell_text() {
        assert!(parse_epic_code("abc & calc.exe").is_err());
        assert!(parse_epic_code(&"a".repeat(513)).is_err());
        assert_eq!(
            parse_epic_code(r#"{"authorizationCode":"1234567890abcdef"}"#).unwrap(),
            "1234567890abcdef"
        );
    }
    #[test]
    fn reject_invalid_identity_and_duplicate_games() {
        let mut c = Connection {
            provider: "steam".into(),
            account_id: "76561198000000000".into(),
            display_name: "Test".into(),
            synced_at: String::new(),
            games: vec![],
        };
        assert!(validate_connection(&c).is_ok());
        c.games.push(OwnedGame {
            object_id: "1 & calc".into(),
            title: "Invalid".into(),
            image: String::new(),
            minutes: 0,
            namespace: String::new(),
            catalog_id: String::new(),
        });
        assert!(validate_connection(&c).is_err());
    }
    #[test]
    fn epic_callback_requires_exact_provider_and_unique_client_parameters() {
        let base="https://www.epicgames.com/id/api/redirect?clientId=34a02cf8f4414e29b15921876da36f9a&responseType=code";
        assert!(epic_return_url(&base.parse().unwrap()));
        for url in [
            base.replace("https:", "http:"),
            base.replace("www.epicgames.com", "www.epicgames.com.evil.invalid"),
            format!("{base}&responseType=code"),
            base.replace("/id/api/redirect", "/id/api/redirect/"),
            base.replace("www.epicgames.com", "www.epicgames.com:444"),
        ] {
            assert!(!epic_return_url(&url.parse().unwrap()));
        }
    }
    #[test]
    fn epic_library_keeps_launch_identity_and_excludes_dlc() {
        let raw = json!([
            {"app_name":"Artifact1","app_title":"Owned game","metadata":{"namespace":"namespace1","id":"catalog1","keyImages":[{"type":"DieselGameBoxWide","url":"https://example.com/art.jpg"}]}},
            {"app_name":"DLC1","app_title":"DLC","metadata":{"mainGameItem":[{"id":"parent"}]}}
        ]);
        let games = epic_games(&raw).unwrap();
        assert_eq!(games.len(), 1);
        assert_eq!(games[0].namespace, "namespace1");
        assert_eq!(games[0].catalog_id, "catalog1");
        assert_eq!(games[0].image, "https://example.com/art.jpg");
    }
    #[test]
    fn integration_snapshots_are_isolated_by_panther_account() {
        let root = std::env::temp_dir().join(format!("panther-integrations-{}", Uuid::new_v4()));
        let service = Integrations {
            root: root.clone(),
            resources: root.clone(),
            operation: tokio::sync::Mutex::new(()),
        };
        let user = Uuid::new_v4().to_string();
        let other = Uuid::new_v4().to_string();
        service
            .save(
                &user,
                &Connection {
                    provider: "steam".into(),
                    account_id: "76561198000000000".into(),
                    display_name: "Fixture".into(),
                    synced_at: String::new(),
                    games: vec![],
                },
            )
            .unwrap();
        assert_eq!(service.list(&user).unwrap().as_array().unwrap().len(), 1);
        assert_eq!(service.list(&other).unwrap(), json!([]));
        assert!(service.list("../escape").is_err());
        fs::remove_dir_all(root).unwrap();
    }
    #[cfg(windows)]
    #[test]
    fn epic_session_is_encrypted_and_plaintext_is_removed_even_if_invalid() {
        let root = std::env::temp_dir().join(format!("panther-epic-secret-{}", Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let plain = root.join("user.json");
        let sealed = root.join("epic-session.dpapi");
        let value = json!({"access_token":"fixture-access-secret","refresh_token":"fixture-refresh-secret","account_id":"a".repeat(32),"displayName":"Fixture"});
        fs::write(&plain, serde_json::to_vec(&value).unwrap()).unwrap();
        seal_session(&plain, &sealed).unwrap();
        assert!(!plain.exists());
        let bytes = fs::read(&sealed).unwrap();
        assert!(!bytes.windows(22).any(|b| b == b"fixture-refresh-secret"));
        let restored: Value =
            serde_json::from_slice(&store::protect(&bytes, false).unwrap()).unwrap();
        assert_eq!(restored, value);
        fs::write(&plain, b"invalid plaintext").unwrap();
        assert!(seal_session(&plain, &sealed).is_err());
        assert!(!plain.exists());
        assert_eq!(fs::read(&sealed).unwrap(), bytes);
        fs::remove_dir_all(root).unwrap();
    }
}
