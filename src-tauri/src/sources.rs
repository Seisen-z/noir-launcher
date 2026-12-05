use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{path::PathBuf, time::Duration};

pub const DEFAULTS: [(&str, &str); 7] = [
    ("FitGirl", "https://hydralinks.cloud/sources/fitgirl.json"),
    ("DODI", "https://hydralinks.cloud/sources/dodi.json"),
    ("SteamRip", "https://hydralinks.cloud/sources/steamrip.json"),
    (
        "OnlineFix",
        "https://hydralinks.cloud/sources/onlinefix.json",
    ),
    ("Redump", "https://wkeynhk.online/redump.json"),
    ("GOG", "https://hydralinks.cloud/sources/gog.json"),
    ("EMPRESS", "https://hydralinks.cloud/sources/empress.json"),
];
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub name: String,
    pub url: String,
    pub enabled: bool,
    pub id: Option<String>,
    pub fingerprint: Option<String>,
    pub download_count: u64,
    pub synced_at: Option<String>,
    pub error: Option<String>,
    #[serde(default)]
    pub builtin: bool,
}
pub struct Sources {
    root: PathBuf,
    pub items: Vec<Source>,
}
impl Sources {
    pub fn new(root: PathBuf) -> Result<Self, String> {
        let path = root.join("download-sources.json");
        let mut items: Vec<Source> = if path.exists() {
            crate::store::read_json(&path)?
        } else {
            Vec::new()
        };
        // Built-in sources always exist, are flagged, and cannot be removed.
        for item in &mut items {
            item.builtin = DEFAULTS.iter().any(|d| d.1 == item.url);
        }
        for (name, url) in DEFAULTS {
            if !items.iter().any(|s| s.url == url) {
                items.push(Source {
                    name: name.into(),
                    url: url.into(),
                    enabled: true,
                    id: None,
                    fingerprint: None,
                    download_count: 0,
                    synced_at: None,
                    error: None,
                    builtin: true,
                });
            }
        }
        let result = Self { root, items };
        result.save()?;
        Ok(result)
    }
    pub fn ids(&self) -> Vec<String> {
        self.items
            .iter()
            .filter(|s| s.enabled)
            .filter_map(|s| s.id.clone())
            .collect()
    }
    fn save(&self) -> Result<(), String> {
        crate::store::atomic_json(&self.root.join("download-sources.json"), &self.items)
    }
    pub fn edit(&mut self, action: &str, input: &Value) -> Result<Value, String> {
        let url = input["url"].as_str().ok_or("Missing source URL")?;
        if action == "source_add" {
            let parsed =
                reqwest::Url::parse(url).map_err(|_| "Enter a valid HTTPS JSON source URL")?;
            if parsed.scheme() != "https"
                || parsed.host_str().is_none()
                || !parsed.username().is_empty()
                || parsed.password().is_some()
            {
                return Err("Use an HTTPS JSON source URL without credentials".into());
            }
            if self.items.iter().any(|s| s.url == url) {
                return Err("That source is already configured".into());
            }
            self.items.push(Source {
                name: input["name"]
                    .as_str()
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or(parsed.host_str().unwrap())
                    .into(),
                url: url.into(),
                enabled: true,
                id: None,
                fingerprint: None,
                download_count: 0,
                synced_at: None,
                error: None,
                builtin: false,
            });
        } else if action == "source_remove" {
            if self.items.iter().any(|s| s.url == url && s.builtin) {
                return Err("Built-in sources can be disabled but not removed".into());
            }
            self.items.retain(|s| s.url != url);
        } else if action == "source_toggle" {
            let item = self
                .items
                .iter_mut()
                .find(|s| s.url == url)
                .ok_or("Source was not found")?;
            item.enabled = input["enabled"].as_bool().ok_or("Missing enabled value")?;
        } else {
            return Err("Unknown source action".into());
        }
        self.save()?;
        Ok(json!(self.items))
    }
    pub async fn sync(&mut self, force: bool) -> Result<Value, String> {
        let client = client()?;
        for item in &mut self.items {
            if !item.enabled {
                continue;
            }
            if !force
                && item.id.is_some()
                && item
                    .synced_at
                    .as_ref()
                    .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
                    .is_some_and(|d| chrono::Utc::now().signed_duration_since(d).num_hours() < 6)
            {
                continue;
            }
            let response = async {
                let r = client
                    .post("https://api.hydralauncher.gg/download-sources")
                    .json(&json!({"url":item.url}))
                    .send()
                    .await
                    .map_err(|e| e.to_string())?;
                if !r.status().is_success() {
                    return Err(format!("Source registration returned HTTP {}", r.status()));
                }
                let data: Value = r.json().await.map_err(|e| e.to_string())?;
                if data["id"].as_str().is_none() {
                    return Err("The source is still being indexed. Sync again shortly.".into());
                }
                Ok(data)
            }
            .await;
            match response {
                Ok(data) => {
                    item.id = data["id"].as_str().map(String::from);
                    item.name = data["name"].as_str().unwrap_or(&item.name).into();
                    item.fingerprint = data["fingerprint"].as_str().map(String::from);
                    item.download_count = data["downloadCount"].as_u64().unwrap_or(0);
                    item.synced_at = Some(crate::model::now());
                    item.error = None;
                }
                Err(error) => item.error = Some(error),
            }
        }
        self.save()?;
        Ok(json!(self.items))
    }
}
pub fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .user_agent("Noir/0.2.0")
        .build()
        .map_err(|e| e.to_string())
}
pub async fn game_data(shop: &str, id: &str, ids: &[String]) -> Result<Value, String> {
    if !["steam", "epic", "launchbox"].contains(&shop) || id.is_empty() || id.len() > 200 {
        return Err("Unsupported catalogue identity".into());
    }
    let base = format!(
        "https://api.hydralauncher.gg/games/{}/{}",
        shop,
        url_segment(id)
    );
    let client = client()?;
    let assets = async {
        let r = client
            .get(format!("{base}/assets"))
            .send()
            .await
            .map_err(|e| e.to_string())?;
        r.error_for_status()
            .map_err(|e| e.to_string())?
            .json::<Value>()
            .await
            .map_err(|e| e.to_string())
    };
    let repacks = async {
        if ids.is_empty() {
            return Ok::<Value, String>(json!([]));
        }
        let mut params = vec![("take", "100".to_string()), ("skip", "0".to_string())];
        for id in ids {
            params.push(("downloadSourceIds[]", id.clone()));
        }
        let r = client
            .get(format!("{base}/download-sources"))
            .query(&params)
            .send()
            .await
            .map_err(|e| e.to_string())?;
        let data = r
            .error_for_status()
            .map_err(|e| e.to_string())?
            .json::<Value>()
            .await
            .map_err(|e| e.to_string())?;
        if !data.is_array() {
            return Err("Download options response changed".into());
        }
        Ok(data)
    };
    let details = async {
        if shop != "steam" {
            return Value::Null;
        }
        let r = client
            .get("https://store.steampowered.com/api/appdetails")
            .query(&[("appids", id), ("l", "english")])
            .send()
            .await;
        match r {
            Ok(r) => r
                .json::<Value>()
                .await
                .ok()
                .and_then(|d| d[id]["data"].as_object().cloned())
                .map(Value::Object)
                .unwrap_or(Value::Null),
            Err(_) => Value::Null,
        }
    };
    let (assets, repacks, details) = tokio::join!(assets, repacks, details);
    Ok(json!({"assets":assets?,"repacks":repacks?,"details":details}))
}
/// Extra game-page facts: HowLongToBeat (Hydra's public endpoint) and Steam's language support.
/// Either part may be null when its service is unavailable; the page still renders without it.
/// Hydra's home-page lists: featured game plus the hot, weekly and achievements feeds.
pub async fn home_feed(ids: &[String]) -> Result<Value, String> {
    let client = client()?;
    let list = |name: &'static str, take: u32| {
        let client = client.clone();
        let mut query: Vec<(String, String)> = vec![
            ("take".into(), take.to_string()),
            ("skip".into(), "0".into()),
            ("language".into(), "en".into()),
        ];
        for id in ids {
            query.push(("downloadSourceIds[]".into(), id.clone()));
        }
        async move {
            let r = client
                .get(format!("https://api.hydralauncher.gg/catalogue/{name}"))
                .query(&query)
                .send()
                .await
                .ok()?;
            let v = r.error_for_status().ok()?.json::<Value>().await.ok()?;
            v.is_array().then_some(v)
        }
    };
    let featured = {
        let client = client.clone();
        async move {
            let r = client
                .get("https://api.hydralauncher.gg/catalogue/featured")
                .query(&[("language", "en")])
                .send()
                .await
                .ok()?;
            let v = r.error_for_status().ok()?.json::<Value>().await.ok()?;
            v.get(0).cloned()
        }
    };
    let (featured, hot, weekly, achievements) = tokio::join!(
        featured,
        list("hot", 20),
        list("weekly", 20),
        list("achievements", 20)
    );
    if hot.is_none() && weekly.is_none() && achievements.is_none() {
        return Err("Hydra's home lists are unavailable right now".into());
    }
    Ok(json!({
        "featured": featured,
        "hot": hot.unwrap_or(json!([])),
        "weekly": weekly.unwrap_or(json!([])),
        "achievements": achievements.unwrap_or(json!([]))
    }))
}
/// Hydra's public per-game counters: downloads, players and average score.
pub async fn game_stats(shop: &str, id: &str) -> Result<Value, String> {
    if shop != "steam" || id.is_empty() || id.len() > 20 || !id.chars().all(|c| c.is_ascii_digit())
    {
        return Ok(Value::Null);
    }
    let response = client()?
        .get(format!(
            "https://api.hydralauncher.gg/games/steam/{id}/stats"
        ))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let value = response
        .error_for_status()
        .map_err(|e| e.to_string())?
        .json::<Value>()
        .await
        .map_err(|e| e.to_string())?;
    Ok(json!({
        "downloadCount": value["downloadCount"].as_u64().unwrap_or(0),
        "playerCount": value["playerCount"].as_u64().unwrap_or(0),
        "averageScore": value["averageScore"].as_f64()
    }))
}
pub async fn game_extras(shop: &str, id: &str) -> Result<Value, String> {
    if shop != "steam" || id.is_empty() || id.len() > 20 || !id.chars().all(|c| c.is_ascii_digit())
    {
        return Ok(json!({"howLongToBeat":null,"languages":null}));
    }
    let client = client()?;
    let hltb = async {
        let r = client
            .get(format!(
                "https://api.hydralauncher.gg/games/steam/{id}/how-long-to-beat"
            ))
            .send()
            .await
            .ok()?;
        let v = r.error_for_status().ok()?.json::<Value>().await.ok()?;
        v.is_array().then_some(v)
    };
    let languages = async {
        let input = json!({
            "ids": [{"appid": id.parse::<u64>().ok()?}],
            "context": {"language": "english", "country_code": "US"},
            "data_request": {"include_supported_languages": true}
        });
        let r = client
            .get("https://api.steampowered.com/IStoreBrowseService/GetItems/v1")
            .query(&[("input_json", input.to_string())])
            .send()
            .await
            .ok()?;
        let v = r.error_for_status().ok()?.json::<Value>().await.ok()?;
        let list = v["response"]["store_items"][0]["supported_languages"].clone();
        list.is_array().then_some(list)
    };
    let (hltb, languages) = tokio::join!(hltb, languages);
    Ok(json!({"howLongToBeat":hltb,"languages":languages}))
}
fn url_segment(value: &str) -> String {
    let mut url = reqwest::Url::parse("https://example.invalid").unwrap();
    url.path_segments_mut().unwrap().push(value);
    url.path().trim_start_matches('/').into()
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn defaults_are_complete_and_unique() {
        let mut urls = DEFAULTS.iter().map(|v| v.1).collect::<Vec<_>>();
        urls.sort();
        urls.dedup();
        assert_eq!(urls.len(), 7);
        assert!(urls.contains(&"https://wkeynhk.online/redump.json"));
    }
}
