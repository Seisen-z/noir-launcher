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
        let list=|key:&str,max:usize| -> Vec<Value> { filters[key].as_array().map(|a| a.iter().take(max).cloned().collect()).unwrap_or_default() };
        // Only genres/developers/publishers (strings) and tag ids (numbers) are forwarded.
        let strings=|key:&str| -> Vec<Value> { list(key,100).into_iter().filter(|v| v.is_string()).collect() };
        let tags:Vec<Value>=list("tags",100).into_iter().filter(|v| v.is_u64()).collect();
        let chosen:Vec<String>=filters["sources"].as_array().map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).filter(|id| ids.contains(id)).collect()).unwrap_or_default();
        let source_ids:Vec<String>=if chosen.is_empty() { ids.to_vec() } else { chosen };
        let mut payload=json!({
            "title":query,"take":24,"skip":(page-1)*24,"sortBy":"popularity","sortOrder":"desc",
            "downloadSourceIds":source_ids,"downloadSourceFingerprints":[],"tags":tags,"genres":strings("genres"),"publishers":strings("publishers"),"developers":strings("developers"),"protondbSupportBadges":[],"deckCompatibility":[],"platforms":[]
        });
        // Release-year range, applied by the catalogue itself so it covers every page.
        if let Some(range) = filters["years"].as_array() {
            let (from, to) = (range.first().and_then(|v| v.as_i64()), range.get(1).and_then(|v| v.as_i64()));
            let this_year = i64::from(chrono::Datelike::year(&chrono::Utc::now()));
            let mut year = serde_json::Map::new();
            if let Some(from) = from.filter(|y| *y > 1970 && *y <= this_year) { year.insert("gte".into(), json!(from)); }
            if let Some(to) = to.filter(|y| *y >= 1970 && *y < this_year) { year.insert("lte".into(), json!(to)); }
            if !year.is_empty() { payload["releaseYear"] = Value::Object(year); }
        }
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

/// Hydra's public filter lists (genres, tags, developers, publishers), cached for a week.
pub async fn filters(root: &Path) -> Result<Value, String> {
    let path = root.join("catalogue-filters.json");
    if let Ok(meta) = fs::metadata(&path) {
        if meta.modified().ok().and_then(|t| t.elapsed().ok()).is_some_and(|age| age < Duration::from_secs(7 * 24 * 3600)) {
            if let Ok(value) = crate::store::read_json::<Value>(&path) {
                return Ok(value);
            }
        }
    }
    let client = reqwest::Client::builder().timeout(Duration::from_secs(40)).user_agent("Noir/1.0").build().map_err(|e| e.to_string())?;
    let get = |name: &'static str| {
        let client = client.clone();
        async move {
            let r = client.get(format!("https://assets.hydralauncher.gg/{name}.json")).send().await.map_err(|e| e.to_string())?;
            if !r.status().is_success() {
                return Err(format!("{name} returned HTTP {}", r.status()));
            }
            r.json::<Value>().await.map_err(|e| e.to_string())
        }
    };
    let fetched = tokio::try_join!(get("steam-genres"), get("steam-user-tags"), get("steam-developers"), get("steam-publishers"));
    match fetched {
        Ok((genres, tags, developers, publishers)) => {
            let mut tag_list: Vec<Value> = tags["en"].as_object().map(|m| m.iter().filter_map(|(name, id)| id.as_u64().map(|id| json!({"name":name,"id":id}))).collect()).unwrap_or_default();
            tag_list.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
            let value = json!({"genres":genres["en"],"tags":tag_list,"developers":developers,"publishers":publishers});
            if !value["genres"].is_array() || !value["developers"].is_array() || !value["publishers"].is_array() {
                return Err("Filter lists changed format".into());
            }
            crate::store::atomic_json(&path, &value)?;
            Ok(value)
        }
        Err(error) => crate::store::read_json::<Value>(&path).map_err(|_| error),
    }
}
