use crate::{
    model::{Game, Install},
    save_mapping::{self, Plan, SaveFile},
    store,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashSet},
    fs,
    io::{Cursor, Read, Write},
    path::{Path, PathBuf},
};
use uuid::Uuid;
use zip::{write::SimpleFileOptions, ZipArchive, ZipWriter};
const MAX_ARCHIVE: usize = 64 * 1024 * 1024;
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Record {
    logical: String,
    sha256: String,
    bytes: u64,
    entry: String,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    version: u32,
    game_id: String,
    fingerprint: String,
    files: Vec<Record>,
}
fn checksum(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn read(path: &Path) -> Result<Vec<u8>, String> {
    let mut data = Vec::new();
    fs::File::open(path)
        .map_err(|e| e.to_string())?
        .take(save_mapping::MAX_SIZE + 1)
        .read_to_end(&mut data)
        .map_err(|e| e.to_string())?;
    if data.len() as u64 > save_mapping::MAX_SIZE {
        return Err("Save file exceeds 256 MiB".into());
    }
    Ok(data)
}
pub fn pack(game: &Game, plan: &Plan, expected: &str) -> Result<Value, String> {
    if plan.fingerprint != expected {
        return Err("SAVE_LOCAL_CHANGED: Saves changed before backup. Scan again.".into());
    }
    if plan.files.is_empty() {
        return Err("No save files were found. Play once or configure the save folder.".into());
    }
    let mut archive = ZipWriter::new(Cursor::new(Vec::new()));
    let options = SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .compression_level(Some(9));
    let mut entries = Vec::new();
    for (index, file) in plan.files.iter().enumerate() {
        save_mapping::no_links(Path::new(&file.path))?;
        let bytes = read(Path::new(&file.path))?;
        if bytes.len() as u64 != file.bytes || checksum(&bytes) != file.sha256 {
            return Err(
                "SAVE_LOCAL_CHANGED: A save changed during backup. Close the game and retry."
                    .into(),
            );
        }
        let entry = format!("files/{index:08}");
        archive
            .start_file(&entry, options)
            .map_err(|e| e.to_string())?;
        archive.write_all(&bytes).map_err(|e| e.to_string())?;
        entries.push(Record {
            logical: file.logical.clone(),
            sha256: file.sha256.clone(),
            bytes: file.bytes,
            entry,
        });
    }
    let manifest = Manifest {
        version: 2,
        game_id: game.id.clone(),
        fingerprint: plan.fingerprint.clone(),
        files: entries,
    };
    archive
        .start_file("panther-save.json", options)
        .map_err(|e| e.to_string())?;
    let metadata = serde_json::to_vec(&manifest).map_err(|e| e.to_string())?;
    if metadata.len() > 8 * 1024 * 1024
        || plan.files.iter().map(|file| file.bytes).sum::<u64>() + metadata.len() as u64
            > save_mapping::MAX_SIZE
    {
        return Err("Save files and their manifest exceed the supported archive limit".into());
    }
    archive.write_all(&metadata).map_err(|e| e.to_string())?;
    let bytes = archive.finish().map_err(|e| e.to_string())?.into_inner();
    if bytes.len() > MAX_ARCHIVE {
        return Err("Compressed saves exceed the 64 MiB cloud limit".into());
    }
    Ok(
        json!({"format":2,"data":STANDARD.encode(&bytes),"sha256":checksum(&bytes),"contentHash":plan.fingerprint,"bytes":bytes.len(),"files":plan.files.len(),"locations":plan.roots.iter().filter(|root|plan.files.iter().any(|file|file.logical.starts_with(&format!("{}:",root.id)))).map(|root|root.id.clone()).collect::<Vec<_>>()}),
    )
}
fn unpack(
    data: &str,
    sha: &str,
    game: &Game,
    plan: &Plan,
) -> Result<(Manifest, Vec<(PathBuf, Vec<u8>)>), String> {
    if data.len() > MAX_ARCHIVE * 4 / 3 + 8 {
        return Err("Cloud save exceeds 64 MiB".into());
    }
    let bytes = STANDARD.decode(data).map_err(|e| e.to_string())?;
    if bytes.len() > MAX_ARCHIVE || checksum(&bytes) != sha {
        return Err("Save checksum does not match. Nothing was restored.".into());
    }
    let mut zip = ZipArchive::new(Cursor::new(bytes)).map_err(|e| e.to_string())?;
    if zip.len() < 2 || zip.len() > save_mapping::MAX_FILES + 1 {
        return Err("Invalid save archive file count".into());
    }
    let mut total = 0u64;
    let mut names = HashSet::new();
    for i in 0..zip.len() {
        let f = zip.by_index(i).map_err(|e| e.to_string())?;
        if f.unix_mode()
            .is_some_and(|mode| mode & 0o170000 == 0o120000)
            || f.is_dir()
        {
            return Err("Save archive contains unsupported entries".into());
        }
        if !names.insert(f.name().to_string()) {
            return Err("Save archive contains duplicate entries".into());
        }
        crate::saves::portable_name(Path::new(f.name()))?;
        total = total
            .checked_add(f.size())
            .ok_or("Save archive is too large")?;
        if total > save_mapping::MAX_SIZE {
            return Err("Expanded saves exceed 256 MiB".into());
        }
    }
    let metadata = {
        let mut f = zip
            .by_name("panther-save.json")
            .map_err(|_| "Not a Noir multi-location save archive")?;
        if f.size() > 8 * 1024 * 1024 {
            return Err("Save manifest is too large".into());
        }
        let mut b = Vec::new();
        std::io::Read::by_ref(&mut f)
            .take(8 * 1024 * 1024 + 1)
            .read_to_end(&mut b)
            .map_err(|e| e.to_string())?;
        if b.len() > 8 * 1024 * 1024 {
            return Err("Save manifest is too large".into());
        }
        b
    };
    let manifest: Manifest = serde_json::from_slice(&metadata).map_err(|e| e.to_string())?;
    if manifest.version != 2
        || manifest.game_id != game.id
        || manifest.files.is_empty()
        || manifest.files.len() + 1 != zip.len()
    {
        return Err("Cloud save belongs to a different game or format".into());
    }
    let mut logical = HashSet::new();
    let mut destinations = HashSet::new();
    let mut used = HashSet::new();
    let mut output = Vec::new();
    let mut fingerprint_files = Vec::new();
    for record in &manifest.files {
        if !logical.insert(record.logical.to_lowercase())
            || !used.insert(record.entry.clone())
            || !record.entry.starts_with("files/")
        {
            return Err("Cloud save contains duplicate file mappings".into());
        }
        let destination = save_mapping::destination(&record.logical, plan)?;
        if !destinations.insert(save_mapping::text(&destination).to_lowercase()) {
            return Err("Cloud save destinations overlap".into());
        }
        let mut f = zip.by_name(&record.entry).map_err(|e| e.to_string())?;
        if f.size() != record.bytes {
            return Err("Save file size does not match its manifest".into());
        }
        let mut b = Vec::new();
        std::io::Read::by_ref(&mut f)
            .take(record.bytes + 1)
            .read_to_end(&mut b)
            .map_err(|e| e.to_string())?;
        if b.len() as u64 != record.bytes {
            return Err("Save file size does not match its manifest".into());
        }
        if checksum(&b) != record.sha256 {
            return Err("Save file checksum does not match its manifest".into());
        }
        fingerprint_files.push(SaveFile {
            logical: record.logical.clone(),
            path: String::new(),
            bytes: record.bytes,
            sha256: record.sha256.clone(),
        });
        output.push((destination, b));
    }
    fingerprint_files.sort_by_key(|file| file.logical.to_lowercase());
    if save_mapping::digest(&fingerprint_files) != manifest.fingerprint {
        return Err("Cloud save fingerprint does not match its files".into());
    }
    Ok((manifest, output))
}
pub fn restore(
    root: &Path,
    game: &Game,
    install: &Install,
    data: &str,
    sha: &str,
    expected: &str,
) -> Result<Value, String> {
    let plan = save_mapping::plan(root, game, install)?;
    if plan.fingerprint != expected {
        return Err(
            "SAVE_LOCAL_CHANGED: Local progress changed before restore. Choose again.".into(),
        );
    }
    let (manifest, incoming) = unpack(data, sha, game, &plan)?;
    let recovery = root.join("save-recovery").join(Uuid::new_v4().to_string());
    fs::create_dir_all(&recovery).map_err(|e| e.to_string())?;
    let mut originals = BTreeMap::new();
    for (index, file) in plan.files.iter().enumerate() {
        let destination = PathBuf::from(&file.path);
        let backup = recovery.join(format!("original-{index:08}"));
        save_mapping::no_links(&destination)?;
        let bytes = read(&destination)?;
        if checksum(&bytes) != file.sha256 {
            return Err("SAVE_LOCAL_CHANGED: A save changed while creating its recovery copy. Nothing was restored.".into());
        }
        fs::write(&backup, &bytes).map_err(|e| e.to_string())?;
        originals.insert(
            save_mapping::text(&destination).to_lowercase(),
            (destination, backup),
        );
    }
    let targets = incoming
        .iter()
        .map(|(path, _)| save_mapping::text(path).to_lowercase())
        .collect::<HashSet<_>>();
    for (path, _) in &incoming {
        if path.exists() && !originals.contains_key(&save_mapping::text(path).to_lowercase()) {
            return Err("An existing destination was not included in the local save scan. Nothing was restored.".into());
        }
    }
    store::atomic_json(
        &recovery.join("recovery.json"),
        &json!({"gameId":game.id,"createdAt":crate::model::now(),"files":originals.values().map(|(path,backup)|json!({"path":path,"backup":backup})).collect::<Vec<_>>()}),
    )?;
    if save_mapping::plan(root, game, install)?.fingerprint != plan.fingerprint {
        return Err("SAVE_LOCAL_CHANGED: Local saves changed while preparing restoration. Nothing was restored.".into());
    }
    let mut actual_fingerprint = String::new();
    let mut applied: Vec<PathBuf> = Vec::new();
    let attempt = (|| -> Result<(), String> {
        for (path, bytes) in &incoming {
            save_mapping::no_links(path)?;
            let parent = path.parent().ok_or("Invalid save path")?;
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            let temporary = parent.join(format!(".panther-save-{}.tmp", Uuid::new_v4()));
            let mut file = fs::File::create(&temporary).map_err(|e| e.to_string())?;
            if let Err(error) = file.write_all(bytes).and_then(|_| file.sync_all()) {
                let _ = fs::remove_file(&temporary);
                return Err(error.to_string());
            }
            drop(file);
            if let Err(error) = fs::rename(&temporary, path) {
                let _ = fs::remove_file(&temporary);
                return Err(error.to_string());
            }
            applied.push(path.clone());
        }
        for (key, (path, _)) in &originals {
            if !targets.contains(key) {
                save_mapping::no_links(path)?;
                fs::remove_file(path).map_err(|e| e.to_string())?;
                applied.push(path.clone());
            }
        }
        let after = save_mapping::plan(root, game, install)?;
        if after.files.len() != incoming.len()
            || incoming.iter().any(|(path, bytes)| {
                !after.files.iter().any(|file| {
                    save_mapping::text(Path::new(&file.path))
                        .eq_ignore_ascii_case(&save_mapping::text(path))
                        && file.bytes == bytes.len() as u64
                        && file.sha256 == checksum(bytes)
                })
            })
        {
            return Err("Save files changed during restore; recovery was attempted.".into());
        }
        actual_fingerprint = after.fingerprint;
        Ok(())
    })();
    if let Err(error) = attempt {
        let mut failed = Vec::new();
        for path in applied.iter().rev() {
            let result = save_mapping::no_links(path).and_then(|_| {
                if let Some((_, backup)) = originals.get(&save_mapping::text(path).to_lowercase()) {
                    fs::copy(backup, path)
                        .map(|_| ())
                        .map_err(|e| e.to_string())
                } else if path.is_file() {
                    fs::remove_file(path).map_err(|e| e.to_string())
                } else {
                    Ok(())
                }
            });
            if result.is_err() {
                failed.push(save_mapping::text(path));
            }
        }
        return Err(format!(
            "Restore failed: {error}. Original saves are preserved at {}. {}",
            recovery.display(),
            if failed.is_empty() {
                "Local files were rolled back.".to_string()
            } else {
                format!("Some files need manual recovery: {}", failed.join(", "))
            }
        ));
    }
    Ok(json!({"recovery":recovery,"fingerprint":actual_fingerprint,"files":manifest.files.len()}))
}
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct SyncState {
    pub snapshot_id: Option<String>,
    pub fingerprint: String,
    pub pending: bool,
    pub updated_at: String,
}
pub fn states(root: &Path, user: &str) -> Result<BTreeMap<String, SyncState>, String> {
    let file = root.join(format!("save-state-{user}.json"));
    if file.exists() {
        store::read_json(&file)
    } else {
        Ok(BTreeMap::new())
    }
}
pub fn set_state(root: &Path, user: &str, id: &str, state: SyncState) -> Result<(), String> {
    if state
        .snapshot_id
        .as_ref()
        .is_some_and(|id| Uuid::parse_str(id).is_err())
        || (!state.fingerprint.is_empty()
            && (state.fingerprint.len() != 64
                || !state.fingerprint.chars().all(|c| c.is_ascii_hexdigit())))
    {
        return Err("Invalid cloud save state".into());
    }
    let mut values = states(root, user)?;
    values.insert(id.into(), state);
    store::atomic_json(&root.join(format!("save-state-{user}.json")), &values)
}

pub fn validate_legacy(data: &str) -> Result<(), String> {
    if data.len() > MAX_ARCHIVE * 4 / 3 + 8 {
        return Err("Cloud save exceeds 64 MiB".into());
    }
    let bytes = STANDARD.decode(data).map_err(|e| e.to_string())?;
    let mut zip = ZipArchive::new(Cursor::new(bytes)).map_err(|e| e.to_string())?;
    for index in 0..zip.len() {
        let file = zip.by_index(index).map_err(|e| e.to_string())?;
        if !file.is_dir() && !save_mapping::allowed_file(Path::new(file.name())) {
            return Err("Legacy automatic restore cannot write executable files".into());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> (PathBuf, Game, Install) {
        let root = std::env::temp_dir().join(format!("panther-cloud-tests-{}", Uuid::new_v4()));
        let data = root.join("metadata");
        fs::create_dir_all(&data).unwrap();
        store::atomic_json(&data.join("save-mappings.json"),&json!({"version":1,"updatedAt":"2026-12-04","source":"test fixture","games":[{"title":"Portable fixture","steam":["650000000"],"epic":[],"files":["<base>/saves/*.sav","<base>/profile/*.dat"],"registry":false}]})).unwrap();
        let base = root.join("pc-a");
        fs::create_dir_all(base.join("saves")).unwrap();
        fs::create_dir_all(base.join("profile")).unwrap();
        fs::write(base.join("game.exe"), b"never executed").unwrap();
        fs::write(base.join("saves/slot.sav"), b"level-7").unwrap();
        fs::write(base.join("profile/settings.dat"), b"profile-1").unwrap();
        let game = Game {
            id: "steam:650000000".into(),
            shop: "steam".into(),
            object_id: "650000000".into(),
            title: "Portable fixture".into(),
            image: String::new(),
            favorite: false,
            updated_at: crate::model::now(),
            deleted: false,
        };
        let install = Install {
            executable: base.join("game.exe").to_string_lossy().into(),
            ..Install::default()
        };
        (root, game, install)
    }
    fn cleanup(root: &Path) {
        let temporary = std::env::temp_dir().canonicalize().unwrap();
        let resolved = root.canonicalize().unwrap();
        assert!(
            resolved.starts_with(temporary)
                && root
                    .file_name()
                    .unwrap()
                    .to_string_lossy()
                    .starts_with("panther-cloud-tests-")
        );
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn automatic_paths_restore_after_reinstall_and_preserve_recovery() {
        let (root, game, install) = fixture();
        let metadata = root.join("metadata");
        let plan = save_mapping::plan(&metadata, &game, &install).unwrap();
        assert_eq!(plan.files.len(), 2);
        assert!(plan.source.contains("Ludusavi"));
        let packed = pack(&game, &plan, &plan.fingerprint).unwrap();
        let data = packed["data"].as_str().unwrap();
        let sha = packed["sha256"].as_str().unwrap();
        let base = Path::new(&install.executable).parent().unwrap();
        fs::write(base.join("saves/slot.sav"), b"local-newer").unwrap();
        fs::write(base.join("saves/extra.sav"), b"extra-local").unwrap();
        let changed = save_mapping::plan(&metadata, &game, &install).unwrap();
        let restored =
            restore(&metadata, &game, &install, data, sha, &changed.fingerprint).unwrap();
        assert_eq!(fs::read(base.join("saves/slot.sav")).unwrap(), b"level-7");
        assert!(!base.join("saves/extra.sav").exists());
        let recovery = Path::new(restored["recovery"].as_str().unwrap());
        assert!(recovery.join("recovery.json").exists());
        assert!(fs::read_dir(recovery)
            .unwrap()
            .filter_map(Result::ok)
            .any(|entry| fs::read(entry.path()).ok().as_deref() == Some(b"local-newer")));
        let new_base = root.join("other-user/new-install");
        fs::create_dir_all(&new_base).unwrap();
        fs::write(new_base.join("game.exe"), b"never executed").unwrap();
        let moved = Install {
            executable: new_base.join("game.exe").to_string_lossy().into(),
            ..Install::default()
        };
        assert!(save_mapping::plan(&metadata, &game, &moved)
            .unwrap()
            .files
            .is_empty());
        restore(&metadata, &game, &moved, data, sha, "").unwrap();
        assert_eq!(
            fs::read(new_base.join("saves/slot.sav")).unwrap(),
            b"level-7"
        );
        assert_eq!(
            fs::read(new_base.join("profile/settings.dat")).unwrap(),
            b"profile-1"
        );
        cleanup(&root);
    }
    #[test]
    fn old_automatic_archives_restore_after_equivalent_manual_override() {
        let (root, game, mut install) = fixture();
        let data = root.join("metadata");
        let before = save_mapping::plan(&data, &game, &install).unwrap();
        let packed = pack(&game, &before, &before.fingerprint).unwrap();
        let base = Path::new(&install.executable)
            .parent()
            .unwrap()
            .to_path_buf();
        install.save_dir = base.join("saves").to_string_lossy().into();
        install.save_dirs = vec![base.join("profile").to_string_lossy().into()];
        fs::write(base.join("saves/slot.sav"), b"changed").unwrap();
        let current = save_mapping::plan(&data, &game, &install).unwrap();
        restore(
            &data,
            &game,
            &install,
            packed["data"].as_str().unwrap(),
            packed["sha256"].as_str().unwrap(),
            &current.fingerprint,
        )
        .unwrap();
        assert_eq!(fs::read(base.join("saves/slot.sav")).unwrap(), b"level-7");
        cleanup(&root);
    }
    #[test]
    fn wrong_game_changed_local_and_traversal_archives_are_rejected() {
        let (root, game, install) = fixture();
        let metadata = root.join("metadata");
        let plan = save_mapping::plan(&metadata, &game, &install).unwrap();
        let packed = pack(&game, &plan, &plan.fingerprint).unwrap();
        let data = packed["data"].as_str().unwrap();
        let sha = packed["sha256"].as_str().unwrap();
        let mut other = game.clone();
        other.id = "steam:different".into();
        assert!(
            restore(&metadata, &other, &install, data, sha, &plan.fingerprint)
                .unwrap_err()
                .contains("different game")
        );
        fs::write(
            Path::new(&install.executable)
                .parent()
                .unwrap()
                .join("saves/slot.sav"),
            b"changed-mid-sync",
        )
        .unwrap();
        assert!(
            restore(&metadata, &game, &install, data, sha, &plan.fingerprint)
                .unwrap_err()
                .contains("SAVE_LOCAL_CHANGED")
        );
        let mut malicious = save_mapping::plan(&metadata, &game, &install).unwrap();
        malicious.files[0].logical = "install:../escape.sav".into();
        malicious.fingerprint = save_mapping::digest(&malicious.files);
        let bad = pack(&game, &malicious, &malicious.fingerprint).unwrap();
        let current = save_mapping::plan(&metadata, &game, &install).unwrap();
        assert!(restore(
            &metadata,
            &game,
            &install,
            bad["data"].as_str().unwrap(),
            bad["sha256"].as_str().unwrap(),
            &current.fingerprint
        )
        .is_err());
        assert!(!root.join("escape.sav").exists());
        cleanup(&root);
    }
    #[test]
    fn multiple_manual_locations_are_portable() {
        let (root, game, mut install) = fixture();
        let metadata = root.join("metadata");
        let first = root.join("pc-a/saves");
        let second = root.join("pc-a/profile");
        install.save_dir = first.to_string_lossy().into();
        install.save_dirs = vec![second.to_string_lossy().into()];
        let plan = save_mapping::plan(&metadata, &game, &install).unwrap();
        assert!(plan
            .files
            .iter()
            .any(|file| file.logical.starts_with("custom0:")));
        assert!(plan
            .files
            .iter()
            .any(|file| file.logical.starts_with("custom1:")));
        let packed = pack(&game, &plan, &plan.fingerprint).unwrap();
        let moved = Install {
            save_dir: root.join("pc-b/save-slot").to_string_lossy().into(),
            save_dirs: vec![root.join("pc-b/profile-slot").to_string_lossy().into()],
            ..Install::default()
        };
        restore(
            &metadata,
            &game,
            &moved,
            packed["data"].as_str().unwrap(),
            packed["sha256"].as_str().unwrap(),
            "",
        )
        .unwrap();
        assert_eq!(
            fs::read(root.join("pc-b/save-slot/slot.sav")).unwrap(),
            b"level-7"
        );
        cleanup(&root);
    }
}
