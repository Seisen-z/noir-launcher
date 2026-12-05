use serde::{Deserialize, Serialize};
use std::path::Path;
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Content {
    pub autoplay_trailers: bool,
    pub hide_mature_warnings: bool,
    pub show_new_options: bool,
    pub remember_filters: bool,
    pub hide_playtime: bool,
    pub hide_ready: bool,
    pub hide_classics_badge: bool,
    pub hide_steam_badge: bool,
    pub hide_epic_badge: bool,
    pub animated_artwork: bool,
}
impl Default for Content {
    fn default() -> Self {
        Self {
            autoplay_trailers: true,
            hide_mature_warnings: false,
            show_new_options: true,
            remember_filters: false,
            hide_playtime: false,
            hide_ready: false,
            hide_classics_badge: false,
            hide_steam_badge: false,
            hide_epic_badge: false,
            animated_artwork: false,
        }
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Notifications {
    pub download_complete: bool,
    pub game_ready: bool,
    pub new_release: bool,
    pub desktop: bool,
    pub position: String,
    pub volume: f64,
}
impl Default for Notifications {
    fn default() -> Self {
        Self {
            download_complete: true,
            game_ready: true,
            new_release: false,
            desktop: true,
            position: "bottom-right".into(),
            volume: 0.15,
        }
    }
}
/// Window and startup behaviour (stored per PC, never synced).
#[derive(Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct System {
    pub close_to_tray: bool,
    pub launch_at_startup: bool,
    pub start_minimized: bool,
    pub reduce_motion: bool,
    pub discord_presence: bool,
}
impl Default for System {
    fn default() -> Self {
        Self {
            close_to_tray: true,
            launch_at_startup: false,
            start_minimized: true,
            reduce_motion: false,
            discord_presence: true,
        }
    }
}
pub static DISCORD_PRESENCE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(true);
pub static CLOSE_TO_TRAY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(true);
const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
/// Adds or removes Noir's per-user startup entry. Debug builds never register themselves.
pub fn apply_system(system: &System) -> Result<(), String> {
    CLOSE_TO_TRAY.store(system.close_to_tray, std::sync::atomic::Ordering::SeqCst);
    DISCORD_PRESENCE.store(system.discord_presence, std::sync::atomic::Ordering::SeqCst);
    #[cfg(windows)]
    {
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};
        if cfg!(debug_assertions) {
            return Ok(());
        }
        let (key, _) = RegKey::predef(HKEY_CURRENT_USER)
            .create_subkey(RUN_KEY)
            .map_err(|e| e.to_string())?;
        if system.launch_at_startup {
            let exe = std::env::current_exe().map_err(|e| e.to_string())?;
            let mut command = format!("\"{}\"", exe.display());
            if system.start_minimized {
                command.push_str(" --minimized");
            }
            key.set_value("Noir", &command).map_err(|e| e.to_string())?;
        } else {
            let _ = key.delete_value("Noir");
        }
    }
    Ok(())
}
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Device {
    pub content: Content,
    pub notifications: Notifications,
    pub system: System,
}
pub fn read(root: &Path) -> Result<Device, String> {
    let file = root.join("device-settings.json");
    if file.exists() {
        crate::store::read_json(&file)
    } else {
        Ok(Device::default())
    }
}
pub fn write(root: &Path, value: Device) -> Result<Device, String> {
    if ![
        "top-left",
        "top-center",
        "top-right",
        "bottom-left",
        "bottom-center",
        "bottom-right",
    ]
    .contains(&value.notifications.position.as_str())
    {
        return Err("Choose a valid notification position".into());
    }
    if !value.notifications.volume.is_finite() || !(0.0..=1.0).contains(&value.notifications.volume)
    {
        return Err("Notification volume must be between 0 and 100 percent".into());
    }
    crate::store::atomic_json(&root.join("device-settings.json"), &value)?;
    apply_system(&value.system)?;
    Ok(value)
}
