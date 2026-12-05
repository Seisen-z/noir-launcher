mod catalogue;
mod desktop;
mod downloads;
mod email_auth;
mod installer;
mod integrations;
mod model;
mod network;
mod preparation;
mod save_archive;
mod save_mapping;
mod saves;
mod settings;
mod sources;
mod stats;
mod store;
mod transfer_options;

use model::*;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::Arc,
    time::{Duration, Instant},
};
use store::Store;
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};
use tauri::{Emitter, Manager, State};
use tokio::sync::Mutex;

struct Engine {
    store: Store,
    libraries: HashMap<String, Library>,
    clocks: HashMap<String, Instant>,
}
impl Engine {
    fn library(&mut self, user: &str) -> Result<&mut Library, String> {
        valid_user(user)?;
        if !self.libraries.contains_key(user) {
            let mut library = self.store.load(user)?;
            let mut system = System::new();
            system.refresh_processes_specifics(
                ProcessesToUpdate::All,
                true,
                ProcessRefreshKind::nothing(),
            );
            library.active.retain(|game| {
                system
                    .process(Pid::from_u32(game.pid))
                    .is_some_and(|process| {
                        game.process_start > 0 && process.start_time() == game.process_start
                    })
            });
            for game in &library.active {
                let recorded = library
                    .sessions
                    .iter()
                    .find(|session| session.id == game.session_id)
                    .map(|session| session.seconds)
                    .unwrap_or(0);
                self.clocks.insert(
                    game.session_id.clone(),
                    Instant::now()
                        .checked_sub(Duration::from_secs(recorded))
                        .unwrap_or_else(Instant::now),
                );
            }
            self.libraries.insert(user.into(), library);
        }
        Ok(self.libraries.get_mut(user).unwrap())
    }
    fn persist(&self, user: &str) -> Result<(), String> {
        self.store.save(
            user,
            self.libraries.get(user).ok_or("Library is not loaded")?,
        )
    }
}
struct AppState(
    Arc<Mutex<Engine>>,
    Arc<Mutex<sources::Sources>>,
    Arc<downloads::Downloads>,
    Arc<integrations::Integrations>,
);
fn ensure_saves_closed(library: &Library, id: &str, install: &Install) -> Result<(), String> {
    if library.active.iter().any(|game| game.game_id == id) {
        return Err("Close the game before scanning, backing up or restoring saves".into());
    }
    if !install.executable.is_empty() {
        let mut system = System::new();
        system.refresh_processes_specifics(
            ProcessesToUpdate::All,
            true,
            ProcessRefreshKind::nothing().with_exe(sysinfo::UpdateKind::OnlyIfNotSet),
        );
        let wanted = save_mapping::text(std::path::Path::new(&install.executable));
        if system.processes().values().any(|process| {
            process
                .exe()
                .is_some_and(|path| save_mapping::text(path).eq_ignore_ascii_case(&wanted))
        }) {
            return Err("Close the game before scanning, backing up or restoring saves".into());
        }
    }
    Ok(())
}
fn field<'a>(input: &'a Value, name: &str) -> Result<&'a str, String> {
    input[name]
        .as_str()
        .ok_or_else(|| format!("Missing {name}"))
}

#[tauri::command]
async fn request(
    action: String,
    input: Value,
    state: State<'_, AppState>,
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("Commands are only available in the Noir main window".into());
    }
    if action.starts_with("settings_") {
        let root = state.0.lock().await.store.root.clone();
        return match action.as_str() {
            "settings_get" => Ok(json!(settings::read(&root)?)),
            "settings_update" => Ok(json!(settings::write(
                &root,
                serde_json::from_value(input["settings"].clone()).map_err(|e| e.to_string())?
            )?)),
            "settings_notify" => {
                use tauri_plugin_notification::NotificationExt;
                let title = field(&input, "title")?.chars().take(80).collect::<String>();
                let body = field(&input, "body")?.chars().take(500).collect::<String>();
                app.notification()
                    .builder()
                    .title(title)
                    .body(body)
                    .show()
                    .map_err(|e| e.to_string())?;
                Ok(Value::Null)
            }
            _ => Err("Unknown settings command".into()),
        };
    }
    if action.starts_with("auth_link_") {
        let service = app.state::<Arc<email_auth::EmailAuth>>().inner().clone();
        return match action.as_str() {
            "auth_link_start" => service.start(app.clone()).await,
            "auth_link_result" => service.result(field(&input, "id")?).await,
            "auth_link_cancel" => {
                service.cancel(field(&input, "id")?).await?;
                Ok(Value::Null)
            }
            _ => Err("Unknown confirmation action".into()),
        };
    }
    if action.starts_with("integration_") {
        let user = field(&input, "user")?;
        valid_user(user)?;
        let service = &state.3;
        let _guard = service.operation.lock().await;
        return match action.as_str() {
            "integration_list" => service.list(user),
            "integration_connect" => match field(&input, "provider")? {
                "steam" => {
                    service.steam_connect(&app, user)?;
                    Ok(Value::Null)
                }
                "epic" => {
                    if let Some(code) = input["code"].as_str() {
                        service.epic_connect(user, code).await
                    } else {
                        service.epic_window(&app, user)?;
                        Ok(Value::Null)
                    }
                }
                _ => Err("Unsupported integration".into()),
            },
            "integration_sync" => match field(&input, "provider")? {
                "steam" => {
                    service.steam_connect(&app, user)?;
                    Ok(Value::Null)
                }
                "epic" => service.epic_sync(user).await,
                _ => Err("Unsupported integration".into()),
            },
            "integration_disconnect" => {
                service
                    .disconnect(&app, user, field(&input, "provider")?)
                    .await?;
                Ok(Value::Null)
            }
            "integration_store_action" => {
                service.store_action(
                    user,
                    field(&input, "provider")?,
                    field(&input, "objectId")?,
                    input["install"].as_bool().unwrap_or(false),
                )?;
                Ok(Value::Null)
            }
            _ => Err("Unknown integration action".into()),
        };
    }
    if action.starts_with("source_") {
        let mut sources = state.1.lock().await;
        return match action.as_str() {
            "source_list" => Ok(json!(sources.items)),
            "source_sync" => {
                let before = sources
                    .items
                    .iter()
                    .map(|s| (s.url.clone(), s.download_count))
                    .collect::<std::collections::HashMap<_, _>>();
                let result = sources
                    .sync(input["force"].as_bool().unwrap_or(false))
                    .await?;
                for source in &sources.items {
                    if before
                        .get(&source.url)
                        .is_some_and(|count| *count > 0 && source.download_count > *count)
                    {
                        let _=app.emit("panther-notification",json!({"kind":"new_release","user":"","title":"New game releases","body":format!("{} has new indexed releases.",source.name)}));
                    }
                }
                Ok(result)
            }
            _ => sources.edit(&action, &input),
        };
    }
    if action.starts_with("stats_") {
        let user = field(&input, "user")?;
        valid_user(user)?;
        let (root, library) = {
            let mut engine = state.0.lock().await;
            (engine.store.root.clone(), engine.library(user)?.clone())
        };
        return match action.as_str() {
            "stats_schema_set" => {
                let id = field(&input, "gameId")?;
                if !library
                    .games
                    .iter()
                    .any(|g| g.id == id && g.shop == "steam")
                {
                    return Err("Game is not in your history".into());
                }
                stats::set_schema(
                    &root,
                    user,
                    id,
                    input["schema"].as_array().map(Vec::as_slice).unwrap_or(&[]),
                )?;
                Ok(Value::Null)
            }
            "stats_overview" => stats::overview(&root, user, &library),
            "stats_game" => {
                let id = field(&input, "gameId")?;
                let game = library
                    .games
                    .iter()
                    .find(|g| g.id == id)
                    .ok_or("Game is not in your history")?;
                stats::game(&root, user, &library, id, &game.object_id, &game.shop).await
            }
            _ => Err("Unknown stats command".into()),
        };
    }
    if action == "game_details" {
        let ids = state.1.lock().await.ids();
        return sources::game_data(field(&input, "shop")?, field(&input, "objectId")?, &ids).await;
    }
    if action == "home_feed" {
        let ids = state.1.lock().await.ids();
        return sources::home_feed(&ids).await;
    }
    if action == "game_stats" {
        return sources::game_stats(field(&input, "shop")?, field(&input, "objectId")?).await;
    }
    if action == "game_extras" {
        return sources::game_extras(field(&input, "shop")?, field(&input, "objectId")?).await;
    }
    if action.starts_with("download_") {
        return match action.as_str() {
            "download_adapters" => Ok(json!(network::adapters()?)),
            "download_config" => Ok(json!(state.2.config().await)),
            "download_configure" => Ok(json!(state.2.configure(&input).await?)),
            "download_start" => state.2.start(&input).await,
            "download_list" => state.2.list().await,
            "download_history_remove" => {
                let id = if input["all"].as_bool() == Some(true) {
                    None
                } else {
                    Some(field(&input, "gid")?)
                };
                state
                    .2
                    .remove_history(
                        id,
                        input["deleteDownloads"].as_bool() == Some(true),
                        input["deleteGame"].as_bool() == Some(true),
                    )
                    .await
            }
            "download_action" => {
                state
                    .2
                    .action(field(&input, "gid")?, field(&input, "command")?)
                    .await
            }
            "download_files" => state.2.files(field(&input, "gid")?).await,
            "download_install" => {
                state
                    .2
                    .install(field(&input, "gid")?, field(&input, "file")?)
                    .await?;
                Ok(Value::Null)
            }
            "download_extract" => Ok(
                json!({"folder":state.2.extract(field(&input,"gid")?,field(&input,"file")?).await?}),
            ),
            _ => Err("Unknown download action".into()),
        };
    }
    if action == "open_url" {
        downloads::open_url(field(&input, "url")?)?;
        return Ok(Value::Null);
    }
    if action == "catalogue" {
        let root = state.0.lock().await.store.root.clone();
        let ids = state.1.lock().await.ids();
        return catalogue::search(
            &root,
            input["query"].as_str().unwrap_or(""),
            input["page"].as_u64().unwrap_or(1) as u32,
            &input,
            &ids,
        )
        .await;
    }
    if action == "save_mapping_update" {
        let root = state.0.lock().await.store.root.clone();
        return save_mapping::update(&root).await;
    }
    let mut engine = state.0.lock().await;
    match action.as_str() {
        "secret_get" => return Ok(json!(store::load_secret(&engine.store.root)?)),
        "secret_set" => {
            store::save_secret(
                &engine.store.root,
                input["value"].as_str().map(String::from),
            )?;
            return Ok(Value::Null);
        }
        "info" => {
            return Ok(
                json!({"deviceId":engine.store.device_id,"dataPath":engine.store.root,"version":env!("CARGO_PKG_VERSION")}),
            )
        }
        _ => {}
    }
    let user = field(&input, "user")?;
    match action.as_str() {
        "save_state" => {
            let values = save_archive::states(&engine.store.root, user)?;
            if let Some(id) = input["gameId"].as_str() {
                if !engine.library(user)?.games.iter().any(|game| game.id == id) {
                    return Err("Add this game to your library first".into());
                }
                if input["state"].is_object() {
                    let mut value: save_archive::SyncState =
                        serde_json::from_value(input["state"].clone())
                            .map_err(|e| e.to_string())?;
                    value.updated_at = now();
                    save_archive::set_state(&engine.store.root, user, id, value)?;
                    return Ok(Value::Null);
                }
                Ok(json!(values.get(id).cloned().unwrap_or_default()))
            } else {
                Ok(json!(values))
            }
        }
        "save_settings" => {
            let id = field(&input, "gameId")?;
            let library = engine.library(user)?;
            if !library
                .games
                .iter()
                .any(|game| game.id == id && !game.deleted)
            {
                return Err("Game is not in your library".into());
            }
            library.installs.entry(id.into()).or_default().auto_cloud = input["enabled"]
                .as_bool()
                .ok_or("Choose whether automatic cloud saves are enabled")?;
            engine.persist(user)?;
            Ok(json!(engine.library(user)?))
        }
        "save_running" => {
            let library = engine.library(user)?;
            let mut system = System::new();
            system.refresh_processes_specifics(
                ProcessesToUpdate::All,
                true,
                ProcessRefreshKind::nothing().with_exe(sysinfo::UpdateKind::OnlyIfNotSet),
            );
            let paths = system
                .processes()
                .values()
                .filter_map(|process| process.exe())
                .map(save_mapping::text)
                .map(|path| path.to_lowercase())
                .collect::<std::collections::HashSet<_>>();
            Ok(json!(library
                .games
                .iter()
                .filter(|game| !game.deleted
                    && library
                        .installs
                        .get(&game.id)
                        .is_some_and(|install| !install.executable.is_empty()
                            && paths.contains(
                                &save_mapping::text(std::path::Path::new(&install.executable))
                                    .to_lowercase()
                            )))
                .map(|game| game.id.clone())
                .collect::<Vec<_>>()))
        }
        "save_scan"
        | "save_pack"
        | "save_live_scan"
        | "save_live_pack"
        | "save_restore"
        | "save_legacy_restore" => {
            let id = field(&input, "gameId")?;
            let library = engine.library(user)?;
            let game = library
                .games
                .iter()
                .find(|game| game.id == id)
                .ok_or("Add this game to your library first")?
                .clone();
            let install = library.installs.get(id).cloned().unwrap_or_default();
            let live = action == "save_live_scan" || action == "save_live_pack";
            if !live {
                ensure_saves_closed(library, id, &install)?;
            }
            if action == "save_legacy_restore" {
                if install.save_dir.is_empty() || !install.save_dirs.is_empty() {
                    return Err("This older backup needs its original single save folder. Set a manual Save folder first.".into());
                }
                let plan = save_mapping::plan(&engine.store.root, &game, &install)?;
                if plan.fingerprint != field(&input, "expected")? {
                    return Err("SAVE_LOCAL_CHANGED: Local progress changed. Choose again.".into());
                }
                save_archive::validate_legacy(field(&input, "data")?)?;
                save_mapping::safe_custom(std::path::Path::new(&install.save_dir))?;
                std::fs::create_dir_all(&install.save_dir).map_err(|e| e.to_string())?;
                let recovery = saves::restore(
                    &install.save_dir,
                    field(&input, "data")?,
                    field(&input, "sha256")?,
                )?;
                return Ok(json!({"recovery":recovery}));
            }
            if action == "save_restore" {
                save_archive::restore(
                    &engine.store.root,
                    &game,
                    &install,
                    field(&input, "data")?,
                    field(&input, "sha256")?,
                    field(&input, "expected")?,
                )
            } else {
                let plan = save_mapping::plan(&engine.store.root, &game, &install)?;
                if action == "save_pack" || action == "save_live_pack" {
                    let archive = save_archive::pack(&game, &plan, field(&input, "expected")?)?;
                    if live
                        && save_mapping::plan(&engine.store.root, &game, &install)?.fingerprint
                            != plan.fingerprint
                    {
                        return Err("SAVE_LOCAL_CHANGED: Save files changed during backup. The next automatic backup will retry.".into());
                    }
                    Ok(archive)
                } else {
                    Ok(plan.preview())
                }
            }
        }
        "library" => Ok(json!(engine.library(user)?)),
        "save_library" => {
            let incoming: Library =
                serde_json::from_value(input["library"].clone()).map_err(|e| e.to_string())?;
            let current = engine.library(user)?;
            current.games = incoming.games;
            current.preferences = incoming.preferences;
            // Merge remote sessions without replacing this PC's active measurements or paths.
            for session in incoming.sessions {
                if let Some(existing) = current.sessions.iter_mut().find(|s| s.id == session.id) {
                    if session.seconds > existing.seconds {
                        existing.seconds = session.seconds;
                    }
                } else {
                    current.sessions.push(session);
                }
            }
            engine.persist(user)?;
            Ok(json!(engine.library(user)?))
        }
        "install" => {
            let id = field(&input, "gameId")?;
            let install: Install =
                serde_json::from_value(input["install"].clone()).map_err(|e| e.to_string())?;
            let library = engine.library(user)?;
            if library.active.iter().any(|g| g.game_id == id) {
                return Err("Close the game before editing its paths".into());
            }
            if !install.executable.is_empty() && !PathBuf::from(&install.executable).is_file() {
                return Err("The selected executable does not exist".into());
            }
            if !library.games.iter().any(|g| g.id == id && !g.deleted) {
                let game: Game = serde_json::from_value(input["game"].clone())
                    .map_err(|_| "Add this game to your library first")?;
                if game.id != id || game.shop != "custom" || game.deleted {
                    return Err("Invalid custom game".into());
                }
                library.games.push(game);
            }
            library.installs.insert(id.into(), install);
            engine.persist(user)?;
            Ok(json!(engine.library(user)?))
        }
        "launch" => {
            let id = field(&input, "gameId")?;
            let library = engine.library(user)?;
            if !library.games.iter().any(|g| g.id == id && !g.deleted) {
                return Err("Game is not in your library".into());
            }
            if library.active.iter().any(|g| g.game_id == id) {
                return Err("This game is already running".into());
            }
            let install = library
                .installs
                .get(id)
                .ok_or("Set this PC's executable first")?
                .clone();
            ensure_saves_closed(engine.library(user)?, id, &install)
                .map_err(|_| "This game is already running")?;
            let exe = PathBuf::from(&install.executable)
                .canonicalize()
                .map_err(|_| "Choose a valid game executable")?;
            if !exe.is_file()
                || exe
                    .extension()
                    .is_none_or(|ext| !ext.eq_ignore_ascii_case("exe"))
            {
                return Err("Choose a Windows .exe game file".into());
            }
            let mut command = std::process::Command::new(&exe);
            command
                .args(&install.arguments)
                .current_dir(exe.parent().ok_or("Invalid executable path")?);
            let child = command
                .spawn()
                .map_err(|e| format!("Could not launch game: {e}"))?;
            let pid = child.id();
            // Dropping Child leaves the game running. Its PID is measured by the one supervisor below.
            drop(child);
            let mut system = System::new();
            system.refresh_processes_specifics(
                ProcessesToUpdate::Some(&[Pid::from_u32(pid)]),
                true,
                ProcessRefreshKind::nothing(),
            );
            let process_start = system
                .process(Pid::from_u32(pid))
                .map(|p| p.start_time())
                .unwrap_or(0);
            let session_id = uuid::Uuid::new_v4().to_string();
            let device_id = engine.store.device_id.clone();
            let library = engine.library(user)?;
            library.sessions.push(PlaySession {
                id: session_id.clone(),
                game_id: id.into(),
                device_id,
                started_at: now(),
                seconds: 0,
            });
            library.active.push(ActiveGame {
                session_id: session_id.clone(),
                game_id: id.into(),
                pid,
                process_start,
            });
            engine.clocks.insert(session_id, Instant::now());
            engine.persist(user)?;
            Ok(json!(engine.library(user)?))
        }
        "backup" | "restore" => {
            let id = field(&input, "gameId")?;
            let library = engine.library(user)?;
            if library.active.iter().any(|g| g.game_id == id) {
                return Err("Close the game before backing up or restoring saves".into());
            }
            let folder = library
                .installs
                .get(id)
                .ok_or("Configure this game's save folder")?
                .save_dir
                .clone();
            if folder.is_empty() {
                return Err("Choose this game's save folder first".into());
            }
            if action == "backup" {
                saves::backup(&folder)
            } else {
                Ok(
                    json!({"recovery":saves::restore(&folder,field(&input,"data")?,field(&input,"sha256")?)?}),
                )
            }
        }
        "can_sign_out" => {
            if !engine.library(user)?.active.is_empty() {
                return Err("Close running games before changing accounts".into());
            }
            Ok(Value::Null)
        }
        _ => Err("Unknown Noir command".into()),
    }
}

/// Earlier builds were called Panther and stored data under com.panther.launcher; carry it over once.
fn migrate_app_data(new_dir: std::path::PathBuf) {
    let Some(parent) = new_dir.parent() else { return };
    let old = parent.join("com.panther.launcher");
    if !new_dir.exists() && old.is_dir() {
        let _ = std::fs::rename(&old, &new_dir);
    }
}
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default().plugin(tauri_plugin_dialog::init()).plugin(tauri_plugin_notification::init()).plugin(tauri_plugin_process::init()).plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            migrate_app_data(app.path().app_data_dir()?);
            app.manage(Arc::new(email_auth::EmailAuth::default()));
            let store=Store::new(app.path().app_data_dir()?).map_err(std::io::Error::other)?;
            let engine=Arc::new(Mutex::new(Engine{store,libraries:HashMap::new(),clocks:HashMap::new()}));
            let source_state=Arc::new(Mutex::new(sources::Sources::new(engine.blocking_lock().store.root.clone()).map_err(std::io::Error::other)?));
            let download_state=Arc::new(downloads::Downloads::new(engine.blocking_lock().store.root.clone(),app.path().resource_dir()?,app.path().download_dir()?.join("Noir")).map_err(std::io::Error::other)?);
            let integrations=Arc::new(integrations::Integrations{root:engine.blocking_lock().store.root.clone(),resources:app.path().resource_dir()?,operation:Mutex::new(())});
            app.manage(AppState(engine.clone(),source_state,download_state.clone(),integrations));
            let handle=app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let mut interval=tokio::time::interval(Duration::from_secs(5));
                let mut system=System::new();
                loop {
                    interval.tick().await;
                    if download_state.has_live_jobs().await { let _=download_state.guard_adapter().await;let _ = download_state.list().await; }
                    download_state.schedule_preparation().await;
                    download_state.maintenance().await;
                    for event in download_state.notification_events().await {let _=handle.emit("panther-notification",event);}
                    let ready=download_state.ready_games().await;
                    let mut engine=engine.lock().await;
                    for job in ready {
                        let user=job.preparation.user.clone();
                        let result=(|| -> Result<bool,String> {
                            valid_user(&user)?;
                            let (shop,object_id)=job.game_id.split_once(':').ok_or("The downloaded game has no catalogue identity")?;
                            if !std::path::Path::new(&job.preparation.executable).is_file(){return Err("The prepared executable is no longer available".into());}
                            let library=engine.library(&user)?;
                            if library.active.iter().any(|g|g.game_id==job.game_id){return Ok(false);}
                            if library.games.iter().any(|g|g.id==job.game_id&&g.deleted){return Err("Game files are ready, but the game was removed from your library. Add it again to connect it.".into());}
                            if !library.games.iter().any(|g|g.id==job.game_id){library.games.push(Game{id:job.game_id.clone(),shop:shop.into(),object_id:object_id.into(),title:job.title.clone(),image:job.preparation.image.clone(),favorite:false,deleted:false,updated_at:now()});}
                            library.installs.entry(job.game_id.clone()).or_default().executable=job.preparation.executable.clone();
                            engine.persist(&user)?;Ok(true)
                        })();
                        let mut plan=job.preparation;
                        match result {
                            Ok(true)=>{plan.linked=true;plan.shortcut_arguments=engine.libraries[&user].installs.get(&job.game_id).map(|i|i.arguments.clone()).unwrap_or_default();let _=download_state.update_preparation(&job.gid,plan).await;let _=handle.emit("panther-library",json!({"user":user,"library":engine.libraries[&user],"ended":false,"autoPrepared":true}));},
                            Ok(false)=>{},
                            Err(message)=>{plan.state="needs_attention".into();plan.message=message;let _=download_state.update_preparation(&job.gid,plan).await;}
                        }
                    }
                    if !engine.libraries.values().any(|l|!l.active.is_empty()) { continue; }
                    system.refresh_processes_specifics(ProcessesToUpdate::All,true,ProcessRefreshKind::nothing());
                    let users=engine.libraries.keys().cloned().collect::<Vec<_>>();
                    for user in users {
                        let active=engine.libraries[&user].active.clone();
                        if active.is_empty() { continue; }
                        let mut ended=Vec::new();
                        let ended_game_ids=active.iter().map(|game|(game.session_id.clone(),game.game_id.clone())).collect::<Vec<_>>();
                        for game in active {
                            let elapsed=engine.clocks.get(&game.session_id).map(|c|c.elapsed().as_secs()).unwrap_or(0);
                            let alive=system.process(Pid::from_u32(game.pid)).is_some_and(|p| game.process_start==0 || p.start_time()==game.process_start);
                            if let Some(session)=engine.libraries.get_mut(&user).unwrap().sessions.iter_mut().find(|s|s.id==game.session_id) { session.seconds=elapsed; }
                            if !alive { ended.push(game.session_id); }
                        }
                        engine.libraries.get_mut(&user).unwrap().active.retain(|g|!ended.contains(&g.session_id));
                        for id in &ended { engine.clocks.remove(id); }
                        if let Err(error)=engine.persist(&user) { let _=handle.emit("panther-error",error); }
                        let _=handle.emit("panther-library",json!({"user":user,"library":engine.libraries[&user],"ended":!ended.is_empty(),"endedGames":ended_game_ids.iter().filter(|(session,_)|ended.contains(session)).map(|(_,game)|game).collect::<Vec<_>>()}));
                    }
                }
            });
            Ok(())
        })
        .on_window_event(|window,event| {
            if window.label() != "main" { return; }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                static CLOSING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
                api.prevent_close();
                if !CLOSING.swap(true,std::sync::atomic::Ordering::SeqCst) {
                    let app=window.app_handle().clone();
                    let downloads=app.state::<AppState>().2.clone();
                    tauri::async_runtime::spawn(async move { downloads.flush().await; app.exit(0); });
                }
            }
        })
        .invoke_handler(tauri::generate_handler![request])
        .run(tauri::generate_context!()).expect("Noir could not start");
}
