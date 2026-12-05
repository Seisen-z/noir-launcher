use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    fs,
    io::{Cursor, Read, Write},
    path::{Component, Path, PathBuf},
};
use uuid::Uuid;
use zip::{write::SimpleFileOptions, ZipArchive, ZipWriter};
const MAX_BYTES: u64 = 64 * 1024 * 1024;
const MAX_EXPANDED: u64 = 256 * 1024 * 1024;
const MAX_FILES: usize = 20_000;

pub(crate) fn linked(path: &Path) -> Result<bool, String> {
    let meta = fs::symlink_metadata(path).map_err(|e| e.to_string())?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        return Ok(meta.file_type().is_symlink() || meta.file_attributes() & 0x400 != 0);
    }
    #[cfg(not(windows))]
    {
        Ok(meta.file_type().is_symlink())
    }
}
fn save_root(path: &str) -> Result<PathBuf, String> {
    let path = Path::new(path);
    if path.as_os_str().is_empty() || !path.is_absolute() || !path.is_dir() {
        return Err("Choose an existing, dedicated game-save folder".into());
    }
    for parent in path.ancestors() {
        if linked(parent)? {
            return Err("Save folders cannot contain symbolic links or junctions".into());
        }
    }
    let path = path.canonicalize().map_err(|e| e.to_string())?;
    if path.parent().and_then(Path::parent).is_none() {
        return Err("A drive root cannot be a save folder".into());
    }
    for name in [
        "USERPROFILE",
        "APPDATA",
        "LOCALAPPDATA",
        "WINDIR",
        "ProgramFiles",
        "ProgramFiles(x86)",
    ] {
        if let Some(value) = std::env::var_os(name) {
            if let Ok(protected) = fs::canonicalize(value) {
                if protected.starts_with(&path)
                    || ((name == "WINDIR" || name.starts_with("ProgramFiles"))
                        && path.starts_with(&protected))
                {
                    return Err(
                        "Choose a dedicated game-save folder, not a system or profile folder"
                            .into(),
                    );
                }
            }
        }
    }
    Ok(path)
}
pub(crate) fn portable_name(path: &Path) -> Result<(), String> {
    if path.as_os_str().is_empty() || path.is_absolute() {
        return Err("Invalid archive path".into());
    }
    for part in path.components() {
        let Component::Normal(name) = part else {
            return Err("Archive contains a path outside the save folder".into());
        };
        let name = name.to_str().ok_or("Invalid filename encoding")?;
        let stem = name.split('.').next().unwrap_or("").to_ascii_uppercase();
        if name.contains([':', '\\', '\0'])
            || name.ends_with(['.', ' '])
            || ["CON", "PRN", "AUX", "NUL"].contains(&stem.as_str())
            || ((stem.starts_with("COM") || stem.starts_with("LPT"))
                && stem.len() == 4
                && stem.ends_with(['1', '2', '3', '4', '5', '6', '7', '8', '9']))
        {
            return Err("Archive contains an unsafe Windows filename".into());
        }
    }
    Ok(())
}
pub fn backup(folder: &str) -> Result<Value, String> {
    let root = save_root(folder)?;
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    let mut size = 0u64;
    let mut count = 0usize;
    for entry in walkdir::WalkDir::new(&root).follow_links(false) {
        let entry = entry.map_err(|e| e.to_string())?;
        if linked(entry.path())? {
            return Err("Save folder contains a symbolic link or junction".into());
        }
        let relative = entry
            .path()
            .strip_prefix(&root)
            .map_err(|e| e.to_string())?;
        if relative.as_os_str().is_empty() {
            continue;
        }
        portable_name(relative)?;
        let name = relative
            .to_str()
            .ok_or("Invalid filename encoding")?
            .replace('\\', "/");
        count += 1;
        if count > MAX_FILES {
            return Err("Save folder has too many entries".into());
        }
        if entry.file_type().is_dir() {
            zip.add_directory(format!("{name}/"), SimpleFileOptions::default())
                .map_err(|e| e.to_string())?;
            continue;
        }
        if !entry.file_type().is_file() {
            return Err("Unsupported file in save folder".into());
        }
        let meta = entry.metadata().map_err(|e| e.to_string())?;
        size = size
            .checked_add(meta.len())
            .ok_or("Save folder is too large")?;
        if size > MAX_EXPANDED {
            return Err("Save folder exceeds the 256 MiB limit".into());
        }
        zip.start_file(
            name,
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated),
        )
        .map_err(|e| e.to_string())?;
        let mut file = fs::File::open(entry.path()).map_err(|e| e.to_string())?;
        let copied = std::io::copy(
            &mut std::io::Read::by_ref(&mut file).take(meta.len() + 1),
            &mut zip,
        )
        .map_err(|e| e.to_string())?;
        if copied != meta.len()
            || file.metadata().map_err(|e| e.to_string())?.modified().ok() != meta.modified().ok()
        {
            return Err("A save changed during backup. Close the game and retry".into());
        }
    }
    if count == 0 {
        return Err("The save folder is empty".into());
    }
    let bytes = zip.finish().map_err(|e| e.to_string())?.into_inner();
    if bytes.len() as u64 > MAX_BYTES {
        return Err("Compressed saves exceed the 64 MiB limit".into());
    }
    Ok(
        json!({"data":STANDARD.encode(&bytes),"sha256":format!("{:x}",Sha256::digest(&bytes)),"bytes":bytes.len(),"files":count}),
    )
}
fn unpack(bytes: Vec<u8>, destination: &Path) -> Result<(), String> {
    if bytes.len() as u64 > MAX_BYTES {
        return Err("Save archive exceeds 64 MiB".into());
    }
    let mut archive = ZipArchive::new(Cursor::new(bytes)).map_err(|e| e.to_string())?;
    if archive.is_empty() || archive.len() > MAX_FILES {
        return Err("Invalid number of archive entries".into());
    }
    let mut expanded = 0u64;
    let mut names = HashSet::new();
    for i in 0..archive.len() {
        let file = archive.by_index(i).map_err(|e| e.to_string())?;
        let path = file
            .enclosed_name()
            .ok_or("Archive contains an unsafe path")?;
        portable_name(&path)?;
        if file
            .unix_mode()
            .is_some_and(|mode| mode & 0o170000 == 0o120000)
        {
            return Err("Archive contains symbolic links".into());
        }
        if !names.insert(path.to_string_lossy().to_lowercase()) {
            return Err("Archive contains duplicate filenames".into());
        }
        expanded = expanded
            .checked_add(file.size())
            .ok_or("Archive is too large")?;
        if expanded > MAX_EXPANDED {
            return Err("Expanded saves exceed 256 MiB".into());
        }
    }
    for i in 0..archive.len() {
        let mut file = archive.by_index(i).map_err(|e| e.to_string())?;
        let output = destination.join(file.enclosed_name().ok_or("Unsafe archive path")?);
        if file.is_dir() {
            fs::create_dir_all(output).map_err(|e| e.to_string())?;
        } else {
            fs::create_dir_all(output.parent().ok_or("Invalid archive path")?)
                .map_err(|e| e.to_string())?;
            let size = file.size();
            let mut target = fs::File::create(output).map_err(|e| e.to_string())?;
            let copied = std::io::copy(
                &mut std::io::Read::by_ref(&mut file).take(size + 1),
                &mut target,
            )
            .map_err(|e| e.to_string())?;
            if copied != size {
                return Err("Save archive size mismatch".into());
            }
            target.flush().map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}
pub fn restore(folder: &str, data: &str, expected_hash: &str) -> Result<String, String> {
    if data.len() > (MAX_BYTES as usize * 4 / 3 + 8) {
        return Err("Save archive exceeds 64 MiB".into());
    }
    let root = save_root(folder)?;
    let bytes = STANDARD.decode(data).map_err(|e| e.to_string())?;
    if format!("{:x}", Sha256::digest(&bytes)) != expected_hash {
        return Err("Save checksum does not match. Nothing was restored".into());
    }
    let parent = root.parent().ok_or("Invalid save folder")?;
    let id = Uuid::new_v4();
    let staging = parent.join(format!(".panther-restore-{id}"));
    fs::create_dir(&staging).map_err(|e| e.to_string())?;
    if let Err(error) = unpack(bytes, &staging) {
        let _ = fs::remove_dir_all(&staging);
        return Err(error);
    }
    let recovery = parent.join(format!("panther-recovery-{id}"));
    if let Err(error) = fs::rename(&root, &recovery) {
        let _ = fs::remove_dir_all(&staging);
        return Err(format!("Close the game before restoring: {error}"));
    }
    if let Err(error) = fs::rename(&staging, &root) {
        return match fs::rename(&recovery, &root) {
            Ok(()) => {
                let _ = fs::remove_dir_all(&staging);
                Err(format!("Restore failed; original saves recovered: {error}"))
            }
            Err(rollback) => Err(format!(
                "Restore failed: {error}. Original saves remain at {}. Recovery error: {rollback}",
                recovery.display()
            )),
        };
    }
    Ok(recovery.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn temp() -> PathBuf {
        let p = std::env::temp_dir().join(format!("panther-test-{}", Uuid::new_v4()));
        fs::create_dir_all(&p).unwrap();
        p
    }
    fn archive(name: &str, contents: &[u8]) -> Vec<u8> {
        let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
        zip.start_file(name, SimpleFileOptions::default()).unwrap();
        zip.write_all(contents).unwrap();
        zip.finish().unwrap().into_inner()
    }
    #[test]
    fn rejects_traversal() {
        let dest = temp();
        assert!(unpack(archive("../escape.sav", b"bad"), &dest).is_err());
        assert!(!dest.join("escape.sav").exists());
        fs::remove_dir_all(dest).unwrap();
    }
    #[test]
    fn rejects_windows_device_names() {
        assert!(portable_name(Path::new("CON.sav")).is_err());
        assert!(portable_name(Path::new("save.dat:stream")).is_err());
    }
    #[test]
    fn restore_preserves_original_and_verifies_checksum() {
        let dest = temp();
        let save = dest.join("game");
        fs::create_dir(&save).unwrap();
        fs::write(save.join("slot.sav"), b"original").unwrap();
        let snap = backup(save.to_str().unwrap()).unwrap();
        fs::write(save.join("slot.sav"), b"newer").unwrap();
        assert!(restore(
            save.to_str().unwrap(),
            snap["data"].as_str().unwrap(),
            "incorrect"
        )
        .is_err());
        assert_eq!(fs::read(save.join("slot.sav")).unwrap(), b"newer");
        let recovery = restore(
            save.to_str().unwrap(),
            snap["data"].as_str().unwrap(),
            snap["sha256"].as_str().unwrap(),
        )
        .unwrap();
        assert_eq!(fs::read(save.join("slot.sav")).unwrap(), b"original");
        assert_eq!(
            fs::read(Path::new(&recovery).join("slot.sav")).unwrap(),
            b"newer"
        );
        fs::remove_dir_all(dest).unwrap();
    }
}
