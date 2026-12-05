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
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Device {
    pub content: Content,
    pub notifications: Notifications,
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
    Ok(value)
}
