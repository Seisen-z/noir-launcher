use crate::downloads::Config;
use serde_json::{json, Value};
use std::time::Duration;
pub fn bytes_per_second(mbps: f64) -> Result<u64, String> {
    if !mbps.is_finite() || mbps < 0.0 || mbps > 1000000.0 {
        return Err("Download speed must be 0 (unlimited) or a positive Mbps value".into());
    }
    Ok((mbps * 125000.0).round() as u64)
}
pub const RECOMMENDED_TRACKERS: &[&str] = &[
    "udp://tracker.cn.nyaa.net:6969/announce",
    "udp://tracker.dler.com:6969/announce",
    "udp://tracker.willy.pro:6969/announce",
    "udp://open.demonii.com:1337/announce",
    "udp://tracker.wildkat.net:6969/announce",
    "udp://tracker.alt.cx:6969/announce",
    "udp://v2.iperson.xyz:6969/announce",
    "udp://tracker-udp.gbitt.info:80/announce",
    "udp://tracker.opentrackr.org:1337/announce",
    "udp://kolankoalastree.newtrackon.co.nz:1337/announce",
    "udp://open.stealth.si:80/announce",
    "udp://tracker.qu.ax:6969/announce",
    "udp://tracker.torrents.observer:80/announce",
    "udp://tracker.nyaa.vc:6969/announce",
    "udp://mail.segso.net:6969/announce",
    "udp://tracker.torrent.eu.org:451/announce",
    "udp://tracker.corpscorp.online:80/announce",
    "udp://announce.augrains.com:6969/announce",
    "udp://open.ftorrent.com:443/announce",
    "udp://ns575949.ip-51-222-82.net:6969/announce",
    "udp://evan.im:6969/announce",
    "udp://tracker.peerfect.org:6969/announce",
    "udp://tracker.evergarden.uk:1914/announce",
    "udp://tr4ck3r.duckdns.org:6969/announce",
    "udp://torrent.tracker.durukanbal.com:6969/announce",
    "udp://tracker.opentrackr.com:6969/announce",
    "udp://tracker.transfur.org:6969/announce",
    "udp://discover.curiousfacts.blog:6969/announce",
    "udp://t1.itrus.su:1212/announce",
    "udp://su-data.com:6969/announce",
    "udp://tracker.fastpeer.top:6969/announce",
    "udp://tracker.ducks.party:1984/announce",
    "udp://bittorrent-tracker.e-n-c-r-y-p-t.net:1337/announce",
    "udp://stairs.lat:6969/announce",
    "udp://t2.itrus.su:1212/announce",
    "udp://tracker.nyaa.net:6969/announce",
    "udp://tracker.bunk.im:6969/announce",
    "udp://tracker.ilibr.org:6969/announce",
    "udp://t.overflow.biz:6969/announce",
    "udp://tracker.okade.pro:1337/announce",
    "udp://admin.52ywp.com:6969/announce",
    "https://t.213891.xyz:443/announce",
    "https://1.tracker.eu.org:443/announce",
    "https://tracker.yume-hatsuyuki.moe:443/announce",
    "https://tracker.7471.top:443/announce",
    "https://tracker.qingwapt.org:443/announce",
    "https://tracker.foreverpirates.co:443/announce",
    "http://tracker.mywaifu.best:6969/announce",
    "http://bt2.archive.org:6969/announce",
    "http://bt1.archive.org:6969/announce",
    "http://tracker.ipv6tracker.ru:80/announce",
    "https://004430.xyz:443/announce",
    "https://tracker.nekomi.cn:443/announce",
    "http://tracker.renfei.net:8080/announce",
    "https://tracker.augrains.com:443/announce",
    "http://tracker.23794.top:6969/announce",
    "http://tracker.internetwarriors.net:1337/announce",
    "http://wegkxfcivgx.ydns.eu:80/announce",
    "https://tracker.vectahosting.eu:443/announce",
    "http://tracker.dhitechnical.com:6969/announce",
    "udp://explodie.org:6969/announce",
    "udp://tracker.bittor.pw:1337/announce",
    "udp://zer0day.ch:1337/announce",
    "udp://tracker.ilibr.org:80/announce",
    "udp://tracker.internetwarriors.net:1337/announce",
    "http://tracker.dler.org:6969/announce",
    "http://open.touki.ru/announce.php",
    "http://tracker.opentrackr.org:1337/announce",
];
pub fn tracker_lines(text: &str) -> Result<Vec<String>, String> {
    if text.len() > 65536 {
        return Err("Tracker list is too large".into());
    }
    let mut result = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for line in text
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
    {
        let url = reqwest::Url::parse(line).map_err(|_| format!("Invalid tracker URL: {line}"))?;
        if !["http", "https", "udp"].contains(&url.scheme())
            || url.host_str().is_none()
            || line.contains(',')
        {
            return Err("Trackers must use HTTP, HTTPS or UDP URLs without literal commas".into());
        }
        if seen.insert(line.to_string()) {
            result.push(line.to_string());
        }
        if result.len() > 1000 {
            return Err("Use no more than 1000 trackers".into());
        }
    }
    Ok(result)
}
pub async fn for_download(config: &Config, dir: &str, seed: bool) -> Result<Value, String> {
    let mut options = json!({"dir":dir,"pause":"false","continue":"true","allow-overwrite":"false","auto-file-renaming":"false","seed-ratio":"0"});
    // Explicit per-job options also override restrictive values in older saved sessions.
    options["file-allocation"] = json!("trunc");
    options["bt-require-crypto"] = json!("false");
    options["bt-min-crypto-level"] = json!("plain");
    options["bt-save-metadata"] = json!("true");
    options["bt-load-saved-metadata"] = json!("true");
    if !seed {
        options["seed-time"] = json!("0");
    }
    let mut trackers = if config.append_trackers {
        tracker_lines(&config.trackers)?
    } else {
        Vec::new()
    };
    if config.append_trackers_url {
        let url = reqwest::Url::parse(&config.trackers_url)
            .map_err(|_| "Enter a valid HTTP(S) tracker-list URL")?;
        if !["https", "http"].contains(&url.scheme())
            || !url.username().is_empty()
            || url.password().is_some()
        {
            return Err(
                "Tracker list URL must use HTTP or HTTPS without embedded credentials".into(),
            );
        }
        let mut builder = reqwest::Client::builder().timeout(Duration::from_secs(15));
        if !config.network_adapter.is_empty() {
            builder = builder.local_address(
                config
                    .network_adapter
                    .parse::<std::net::IpAddr>()
                    .map_err(|_| "Invalid adapter address")?,
            );
        }
        let mut response = builder
            .build()
            .map_err(|e| e.to_string())?
            .get(url)
            .send()
            .await
            .map_err(|e| e.to_string())?
            .error_for_status()
            .map_err(|e| e.to_string())?;
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
            if bytes.len() + chunk.len() > 65536 {
                return Err("The remote tracker list is too large".into());
            }
            bytes.extend_from_slice(&chunk);
        }
        trackers.extend(tracker_lines(&String::from_utf8_lossy(&bytes))?);
    }
    let mut seen = std::collections::HashSet::new();
    trackers.retain(|s| seen.insert(s.clone()));
    if !trackers.is_empty() {
        options["bt-tracker"] = json!(trackers.join(","));
    }
    Ok(options)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn downloads_use_sparse_allocation_and_allow_all_peer_handshakes() {
        let options = for_download(&Config::default(), "E:\\Games", false)
            .await
            .unwrap();
        assert_eq!(options["file-allocation"], "trunc");
        assert_eq!(options["bt-require-crypto"], "false");
        assert_eq!(options["bt-min-crypto-level"], "plain");
        assert_eq!(options["bt-save-metadata"], "true");
        assert_eq!(options["bt-load-saved-metadata"], "true");
    }
    #[test]
    fn mbps_uses_bits_not_bytes() {
        assert_eq!(bytes_per_second(8.0).unwrap(), 1000000);
        assert_eq!(bytes_per_second(0.0).unwrap(), 0);
        assert!(bytes_per_second(-1.0).is_err());
    }
    #[test]
    fn trackers_are_validated_and_deduplicated() {
        assert_eq!(tracker_lines("#comment\nudp://tracker.example:6969/announce\nudp://tracker.example:6969/announce").unwrap().len(),1);
        assert!(tracker_lines("javascript:alert(1)").is_err());
    }
}
