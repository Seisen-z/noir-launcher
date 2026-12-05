use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{fs, path::Path, time::Duration};

pub async fn search(
    root: &Path,
    title: &str,
    page: u32,
    filters: &Value,
    ids: &[String],
) -> Result<Value, String> {
    let page = page.clamp(1, 1000);
    let query = title.trim().chars().take(120).collect::<String>();
    let hash = format!(
        "{:x}",
        Sha256::digest(format!("{query}:{page}:{filters}:{ids:?}"))
    );
    let cache = root.join("catalogue");
    fs::create_dir_all(&cache).map_err(|e| e.to_string())?;
    let path = cache.join(format!("{hash}.json"));
    if let Ok(meta) = fs::metadata(&path) {
        if meta
            .modified()
            .ok()
            .and_then(|t| t.elapsed().ok())
            .is_some_and(|age| age < Duration::from_secs(3600))
        {
            if let Ok(value) = crate::store::read_json::<Value>(&path) {
                return Ok(value);
            }
        }
    }
    let result = async {
        let client = reqwest::Client::builder().timeout(Duration::from_secs(25)).user_agent("Noir/0.1.0").build().map_err(|e| e.to_string())?;
        let mut payload=json!({
            "title":query,"take":24,"skip":(page-1)*24,"sortBy":"popularity","sortOrder":"desc",
            "downloadSourceIds":ids,"downloadSourceFingerprints":[],"tags":[],"genres":filters["genres"].as_array().cloned().unwrap_or_default(),"publishers":[],"developers":[],"protondbSupportBadges":[],"deckCompatibility":[],"platforms":[]
        });
        if filters["classics"].as_bool().unwrap_or(false) { payload["shops"]=json!(["launchbox"]); }
        let response=client.post("https://api.hydralauncher.gg/catalogue/search").json(&payload).send().await.map_err(|e|format!("Catalogue unavailable: {e}"))?;
        if !response.status().is_success() { return Err(format!("Catalogue returned HTTP {}", response.status())); }
        let data: Value = response.json().await.map_err(|e| e.to_string())?;
        if !data["edges"].is_array() || !data["count"].is_number() { return Err("Catalogue response format changed".into()); }
        let result = json!({"edges":data["edges"],"count":data["count"],"cached":false});
        crate::store::atomic_json(&path, &result)?;
        Ok(result)
    }.await;
    match result {
        Ok(data) => Ok(data),
        Err(error) => {
            if let Ok(mut cached) = crate::store::read_json::<Value>(&path) {
                cached["cached"] = json!(true);
                cached["warning"] = json!(error);
                Ok(cached)
            } else {
                Err(error)
            }
        }
    }
}
