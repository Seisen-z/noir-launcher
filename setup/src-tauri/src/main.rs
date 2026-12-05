#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
//! Noir Setup: a branded installer window. The real (silent) installer is packed inside this program;
//! it is unpacked to a temporary folder and run while this window shows live progress.
use serde_json::json;
use std::{
    env, fs,
    io::Write,
    path::{Path, PathBuf},
    process::Command,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, State};

/// Switches Noir's updater started this program with (empty for a normal install).
struct Launch(Vec<String>);

static INSTALLER: &[u8] = include_bytes!(env!("NOIR_INSTALLER_PATH"));

fn expected_bytes() -> u64 {
    option_env!("NOIR_INSTALLED_BYTES")
        .and_then(|v| v.parse().ok())
        .unwrap_or(75_000_000)
}
fn install_dir() -> PathBuf {
    PathBuf::from(env::var("LOCALAPPDATA").unwrap_or_default()).join("Noir")
}
fn staging() -> PathBuf {
    env::temp_dir().join(format!("noir-setup-{}", std::process::id()))
}
fn unpack(target: &Path, mut on_progress: impl FnMut(u64, u64)) -> Result<(), String> {
    if INSTALLER.is_empty() {
        return Err("This setup was built without the Noir installer.".into());
    }
    fs::create_dir_all(target.parent().unwrap()).map_err(|e| e.to_string())?;
    let mut file = fs::File::create(target).map_err(|e| e.to_string())?;
    let total = INSTALLER.len() as u64;
    let mut done = 0u64;
    for chunk in INSTALLER.chunks(1 << 20) {
        file.write_all(chunk).map_err(|e| e.to_string())?;
        done += chunk.len() as u64;
        on_progress(done, total);
        std::thread::sleep(Duration::from_millis(40));
    }
    Ok(())
}
fn folder_size(dir: &Path) -> u64 {
    let mut total = 0;
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let Ok(meta) = entry.metadata() else { continue };
            total += if meta.is_dir() { folder_size(&entry.path()) } else { meta.len() };
        }
    }
    total
}
fn installed_exe() -> Option<PathBuf> {
    ["noir.exe", "Noir.exe"]
        .iter()
        .map(|n| install_dir().join(n))
        .find(|p| p.is_file())
}
fn run(app: AppHandle, switches: Vec<String>) -> Result<(), String> {
    let dir = staging();
    let installer = dir.join("installer.exe");
    unpack(&installer, |done, total| {
        let _ = app.emit("setup-progress", json!({"phase": "prepare", "done": done, "total": total}));
    })?;
    let expected = expected_bytes();
    let before = folder_size(&install_dir());
    let began = Instant::now();
    // This window is the only interface: the real installer always runs silently.
    let mut args: Vec<String> = switches
        .into_iter()
        .filter(|a| !a.eq_ignore_ascii_case("/P") && !a.eq_ignore_ascii_case("/S"))
        .collect();
    args.push("/S".into());
    let mut child = Command::new(&installer)
        .args(&args)
        .spawn()
        .map_err(|e| format!("Could not start the installer: {e}"))?;
    let (mut last_bytes, mut last_at, mut speed) = (0u64, Instant::now(), 0f64);
    let status = loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status;
        }
        std::thread::sleep(Duration::from_millis(120));
        let bytes = folder_size(&install_dir()).saturating_sub(before);
        let now = Instant::now();
        let seconds = now.duration_since(last_at).as_secs_f64().max(0.001);
        let instant = bytes.saturating_sub(last_bytes) as f64 / seconds;
        speed = if speed == 0.0 { instant } else { speed * 0.7 + instant * 0.3 };
        last_bytes = bytes;
        last_at = now;
        // An update rewrites files that are already there, so the folder barely grows. Blend in an
        // elapsed-time estimate so the bar keeps moving, and let real growth win when it is larger.
        let elapsed = began.elapsed().as_secs_f64();
        let timed = (expected as f64 * 0.97 * (1.0 - (-elapsed / 4.0).exp())) as u64;
        let shown = bytes.max(timed).min(expected / 100 * 98);
        let rate = if speed > 1.0 { speed } else { shown as f64 / elapsed.max(0.2) };
        let _ = app.emit(
            "setup-progress",
            json!({"phase": "unpack", "done": shown, "total": expected, "speed": rate}),
        );
    };
    let _ = fs::remove_dir_all(&dir);
    if !status.success() {
        return Err(format!("The installer stopped with code {}.", status.code().unwrap_or(-1)));
    }
    for step in 1..=4 {
        let _ = app.emit("setup-progress", json!({"phase": "check", "done": step, "total": 4}));
        std::thread::sleep(Duration::from_millis(220));
    }
    if installed_exe().is_none() {
        return Err("Noir was installed, but its program file could not be found.".into());
    }
    let _ = app.emit("setup-progress", json!({"phase": "done"}));
    Ok(())
}
#[tauri::command]
async fn install(app: AppHandle, launch: State<'_, Launch>) -> Result<(), String> {
    let switches = launch.0.clone();
    tauri::async_runtime::spawn_blocking(move || run(app, switches))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
fn is_update(launch: State<'_, Launch>) -> bool {
    !launch.0.is_empty()
}
#[tauri::command]
fn launch(app: AppHandle) -> Result<(), String> {
    let exe = installed_exe().ok_or("Noir is not installed yet")?;
    Command::new(exe).spawn().map_err(|e| e.to_string())?;
    app.exit(0);
    Ok(())
}
#[tauri::command]
fn close(app: AppHandle) {
    app.exit(0);
}
fn main() {
    // Noir's updater starts this file with installer switches (/P, /R, ...). The window still opens,
    // starts by itself and reopens Noir when done.
    let args: Vec<String> = env::args().skip(1).collect();
    tauri::Builder::default()
        .manage(Launch(args))
        .invoke_handler(tauri::generate_handler![install, launch, close, is_update])
        .run(tauri::generate_context!())
        .expect("Noir Setup could not start");
}
