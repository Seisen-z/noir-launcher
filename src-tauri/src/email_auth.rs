use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{sync::Arc, time::Duration};
use tauri::Emitter;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    sync::{oneshot, Mutex},
};
use uuid::Uuid;
const SCRIPT: &str = include_str!("email-callback.js");
#[derive(Default)]
pub struct EmailAuth {
    pending: Mutex<Option<Pending>>,
}
struct Pending {
    id: String,
    result: Option<Value>,
    cancel: oneshot::Sender<()>,
}
impl EmailAuth {
    pub async fn start(self: &Arc<Self>, app: tauri::AppHandle) -> Result<Value, String> {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| e.to_string())?;
        let host = listener
            .local_addr()
            .map_err(|e| e.to_string())?
            .to_string();
        let id = Uuid::new_v4().to_string();
        let path = format!("/panther-auth/{id}");
        let url = format!("http://{host}{path}");
        let (cancel, mut cancelled) = oneshot::channel();
        let mut pending = self.pending.lock().await;
        if let Some(previous) = pending.take() {
            let _ = previous.cancel.send(());
        }
        *pending = Some(Pending {
            id: id.clone(),
            result: None,
            cancel,
        });
        drop(pending);
        let service = self.clone();
        let ticket = id.clone();
        tauri::async_runtime::spawn(async move {
            let deadline = tokio::time::sleep(Duration::from_secs(15 * 60));
            tokio::pin!(deadline);
            loop {
                tokio::select! {
                    _=&mut cancelled=>break,
                    _=&mut deadline=>{
                        let mut pending=service.pending.lock().await;
                        if let Some(p)=pending.as_mut().filter(|p|p.id==ticket) {if p.result.is_none() {p.result=Some(json!({"error":"This confirmation window has expired. Request a new email or sign in after confirming."}));let _=app.emit("panther-email-link",json!({"id":ticket}));}}
                        break;
                    },
                    accepted=listener.accept()=>{
                        let Ok((mut stream,peer))=accepted else {break};
                        if !peer.ip().is_loopback(){continue;}
                        let result=tokio::time::timeout(Duration::from_secs(5),serve(&mut stream,&host,&path)).await;
                        if let Ok(Ok(Some(value)))=result {
                            let mut pending=service.pending.lock().await;
                            if let Some(p)=pending.as_mut().filter(|p|p.id==ticket) {
                                if p.result.is_none() {p.result=Some(value);let _=app.emit("panther-email-link",json!({"id":ticket}));}
                            }
                        }
                    }
                }
            }
        });
        Ok(json!({"id":id,"url":url}))
    }
    pub async fn result(&self, id: &str) -> Result<Value, String> {
        let pending = self.pending.lock().await;
        let p = pending
            .as_ref()
            .filter(|p| p.id == id)
            .ok_or("This confirmation attempt is no longer active")?;
        Ok(p.result.clone().unwrap_or(Value::Null))
    }
    pub async fn cancel(&self, id: &str) -> Result<(), String> {
        let mut pending = self.pending.lock().await;
        if pending.as_ref().is_some_and(|p| p.id == id) {
            if let Some(p) = pending.take() {
                let _ = p.cancel.send(());
            }
        }
        Ok(())
    }
}
async fn respond(
    stream: &mut TcpStream,
    status: &str,
    kind: &str,
    body: &str,
) -> Result<(), String> {
    let csp=format!("default-src 'none'; script-src 'sha256-{}'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",STANDARD.encode(Sha256::digest(SCRIPT.replace("\r\n", "\n").as_bytes())));
    let headers=format!("HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nX-Content-Type-Options: nosniff\r\nContent-Security-Policy: {csp}\r\n\r\n",body.len());
    stream
        .write_all(headers.as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    stream
        .write_all(body.as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}
async fn serve(stream: &mut TcpStream, host: &str, path: &str) -> Result<Option<Value>, String> {
    let mut buffer = Vec::new();
    let header_end;
    loop {
        let mut block = [0u8; 2048];
        let n = stream.read(&mut block).await.map_err(|e| e.to_string())?;
        if n == 0 {
            return Ok(None);
        }
        buffer.extend_from_slice(&block[..n]);
        if let Some(end) = buffer.windows(4).position(|s| s == b"\r\n\r\n") {
            header_end = end + 4;
            break;
        }
        if buffer.len() > 8192 {
            respond(
                stream,
                "431 Request Header Fields Too Large",
                "text/plain",
                "Invalid request",
            )
            .await?;
            return Ok(None);
        }
    }
    if header_end > 8192 {
        return Err("Invalid request headers".into());
    }
    let headers = std::str::from_utf8(&buffer[..header_end]).map_err(|_| "Invalid request")?;
    let mut lines = headers.split("\r\n");
    let mut request = lines.next().ok_or("Missing request")?.split_whitespace();
    let method = request.next().unwrap_or("");
    let target = request.next().unwrap_or("");
    let values = lines
        .filter_map(|line| line.split_once(':'))
        .map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_string()))
        .collect::<Vec<_>>();
    let get = |key: &str| {
        values
            .iter()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.as_str())
    };
    if get("host") != Some(host) || target.split('?').next() != Some(path) {
        respond(
            stream,
            "404 Not Found",
            "text/plain",
            "This Noir confirmation attempt is not active.",
        )
        .await?;
        return Ok(None);
    }
    if method == "GET" {
        let html = format!(
            r#"<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Noir account confirmation</title></head><body style="background:#0e1110;color:#f5f7f5;font:16px/1.6 system-ui;margin:0;display:grid;min-height:100vh;place-items:center"><main style="max-width:540px;padding:40px"><p style="color:#b7d69e;letter-spacing:3px">NOIR</p><h1 id="heading">Finishing confirmation</h1><p id="message">Keep Noir open while your confirmation is received.</p><p>You can return to Noir and sign in if this window cannot finish.</p></main><script>{SCRIPT}</script></body></html>"#
        );
        respond(stream, "200 OK", "text/html; charset=utf-8", &html).await?;
        return Ok(None);
    }
    if method != "POST"
        || get("origin") != Some(format!("http://{host}").as_str())
        || get("content-type").map(|v| v.split(';').next()) != Some(Some("application/json"))
        || get("transfer-encoding").is_some()
        || values.iter().filter(|(k, _)| k == "content-length").count() != 1
    {
        respond(
            stream,
            "403 Forbidden",
            "text/plain",
            "Invalid confirmation request",
        )
        .await?;
        return Ok(None);
    }
    let length = get("content-length")
        .and_then(|v| v.parse::<usize>().ok())
        .filter(|v| *v > 0 && *v <= 32768)
        .ok_or("Invalid confirmation size")?;
    while buffer.len() < header_end + length {
        let mut block = [0u8; 2048];
        let remaining = (header_end + length - buffer.len()).min(block.len());
        let n = stream
            .read(&mut block[..remaining])
            .await
            .map_err(|e| e.to_string())?;
        if n == 0 {
            return Ok(None);
        }
        buffer.extend_from_slice(&block[..n]);
    }
    let value: Value = serde_json::from_slice(&buffer[header_end..header_end + length])
        .map_err(|_| "Invalid confirmation")?;
    let validated = validate_result(&value)?;
    respond(stream, "200 OK", "application/json", "{\"received\":true}").await?;
    Ok(Some(validated))
}
fn validate_result(value: &Value) -> Result<Value, String> {
    if let Some(error) = value["error"]
        .as_str()
        .filter(|v| !v.is_empty() && v.len() <= 2048)
    {
        return Ok(json!({"error":error}));
    }
    let access = value["access_token"]
        .as_str()
        .filter(|v| !v.is_empty() && v.len() <= 16384)
        .ok_or("Missing confirmation session")?;
    let refresh = value["refresh_token"]
        .as_str()
        .filter(|v| !v.is_empty() && v.len() <= 4096)
        .ok_or("Missing confirmation session")?;
    Ok(json!({"access_token":access,"refresh_token":refresh}))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn callback_data_is_bounded_and_only_accepts_session_or_error() {
        assert!(validate_result(&json!({})).is_err());
        assert!(validate_result(&json!({"access_token":"a","refresh_token":""})).is_err());
        assert!(
            validate_result(&json!({"access_token":"a".repeat(16385),"refresh_token":"b"}))
                .is_err()
        );
        assert_eq!(
            validate_result(&json!({"error":"Expired"})).unwrap(),
            json!({"error":"Expired"})
        );
    }
    #[tokio::test]
    async fn callback_rejects_foreign_origins_and_serves_no_external_assets() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let host = listener.local_addr().unwrap().to_string();
        let expected = host.clone();
        let task = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            serve(&mut socket, &expected, "/panther-auth/test")
                .await
                .unwrap()
        });
        let response = reqwest::Client::new()
            .post(format!("http://{host}/panther-auth/test"))
            .header("Origin", "https://evil.invalid")
            .json(&json!({"access_token":"fixture","refresh_token":"fixture"}))
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), 403);
        assert!(task.await.unwrap().is_none());
    }
}
