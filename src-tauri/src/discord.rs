//! Discord Rich Presence: shows "<game> - Using Noir Launcher" while a game runs.
use discord_rich_presence::{
    activity::{Activity, Assets, StatusDisplayType, Timestamps},
    DiscordIpc, DiscordIpcClient,
};
use std::sync::{Mutex, OnceLock};

/// Public application id from the Discord developer portal (not a secret).
const APP_ID: &str = match option_env!("NOIR_DISCORD_APP_ID") {
    Some(id) => id,
    None => "1578678932524499024",
};

struct State {
    client: Option<DiscordIpcClient>,
    /// Title currently shown, with the unix time (ms) the game started.
    shown: Option<String>,
}
fn state() -> &'static Mutex<State> {
    static STATE: OnceLock<Mutex<State>> = OnceLock::new();
    STATE.get_or_init(|| {
        Mutex::new(State {
            client: None,
            shown: None,
        })
    })
}
pub fn configured() -> bool {
    !APP_ID.trim().is_empty()
}
/// Makes Discord show `playing` (or nothing). Cheap when nothing changed; blocking, so call it off the async runtime.
pub fn sync(playing: Option<&str>, enabled: bool) {
    if !configured() {
        return;
    }
    let want = if enabled { playing } else { None };
    let Ok(mut guard) = state().lock() else { return };
    if guard.shown.as_deref() == want && (want.is_none() || guard.client.is_some()) {
        return;
    }
    let Some(title) = want else {
        if let Some(client) = guard.client.as_mut() {
            let _ = client.clear_activity();
            let _ = client.close();
        }
        guard.client = None;
        guard.shown = None;
        return;
    };
    if guard.client.is_none() {
        let mut client = DiscordIpcClient::new(APP_ID);
        // Discord not running: try again on the next tick.
        if client.connect().is_err() {
            return;
        }
        guard.client = Some(client);
    }
    let started = chrono::Utc::now().timestamp_millis();
    let activity = Activity::new()
        .details(title)
        .state("Using Noir Launcher")
        .status_display_type(StatusDisplayType::Details)
        .timestamps(Timestamps::new().start(started))
        .assets(
            Assets::new()
                .large_image("noir")
                .large_text("Noir Launcher"),
        );
    let client = guard.client.as_mut().unwrap();
    if client.set_activity(activity).is_ok() {
        guard.shown = Some(title.to_string());
    } else {
        // Discord closed or restarted: reconnect next tick.
        let _ = client.close();
        guard.client = None;
        guard.shown = None;
    }
}
/// For the settings page: whether an application id is built in, and whether Discord is currently linked.
pub fn status() -> serde_json::Value {
    let connected = state().lock().map(|g| g.client.is_some()).unwrap_or(false);
    serde_json::json!({"configured": configured(), "connected": connected})
}
