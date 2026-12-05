use crate::model::{valid_user, Library};
use serde::{de::DeserializeOwned, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
};
use uuid::Uuid;

pub struct Store {
    pub root: PathBuf,
    pub device_id: String,
}
impl Store {
    pub fn new(root: PathBuf) -> Result<Self, String> {
        fs::create_dir_all(&root).map_err(|e| e.to_string())?;
        let device_file = root.join("device-id");
        let device_id = match fs::read_to_string(&device_file) {
            Ok(id) => {
                Uuid::parse_str(id.trim()).map_err(|e| e.to_string())?;
                id.trim().to_string()
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                let id = Uuid::new_v4().to_string();
                fs::write(device_file, &id).map_err(|e| e.to_string())?;
                id
            }
            Err(e) => return Err(e.to_string()),
        };
        Ok(Self { root, device_id })
    }
    pub fn load(&self, user: &str) -> Result<Library, String> {
        valid_user(user)?;
        let path = self.root.join(format!("library-{user}.json"));
        match fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| {
                format!(
                    "Cannot read library; original preserved at {}: {e}",
                    path.display()
                )
            }),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Library::default()),
            Err(e) => Err(e.to_string()),
        }
    }
    pub fn save(&self, user: &str, library: &Library) -> Result<(), String> {
        valid_user(user)?;
        atomic_json(&self.root.join(format!("library-{user}.json")), library)
    }
}
pub fn atomic_json<T: Serialize>(path: &Path, data: &T) -> Result<(), String> {
    let temp = path.with_extension(format!("{}.tmp", Uuid::new_v4()));
    fs::write(&temp, serde_json::to_vec(data).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    fs::rename(&temp, path).map_err(|e| {
        let _ = fs::remove_file(temp);
        e.to_string()
    })
}
pub fn read_json<T: DeserializeOwned>(path: &Path) -> Result<T, String> {
    serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

#[cfg(windows)]
pub(crate) fn protect(bytes: &[u8], encrypt: bool) -> Result<Vec<u8>, String> {
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::Cryptography::{
            CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
        },
    };
    let input = CRYPT_INTEGER_BLOB {
        cbData: bytes.len().try_into().map_err(|_| "Session is too large")?,
        pbData: bytes.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB::default();
    unsafe {
        let success = if encrypt {
            CryptProtectData(
                &input,
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &input,
                std::ptr::null_mut(),
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        };
        if success == 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        let result = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        LocalFree(output.pbData as *mut _);
        Ok(result)
    }
}
#[cfg(not(windows))]
fn protect(_: &[u8], _: bool) -> Result<Vec<u8>, String> {
    Err("Secure session storage currently requires Windows".into())
}

pub fn save_secret(root: &Path, value: Option<String>) -> Result<(), String> {
    let path = root.join("account-session.dpapi");
    match value {
        Some(value) => {
            let encrypted = protect(value.as_bytes(), true)?;
            let temp = root.join("account-session.dpapi.tmp");
            fs::write(&temp, encrypted).map_err(|e| e.to_string())?;
            fs::rename(temp, path).map_err(|e| e.to_string())
        }
        None => match fs::remove_file(path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e.to_string()),
        },
    }
}
pub fn load_secret(root: &Path) -> Result<Option<String>, String> {
    match fs::read(root.join("account-session.dpapi")) {
        Ok(bytes) => String::from_utf8(protect(&bytes, false)?)
            .map(Some)
            .map_err(|e| e.to_string()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn accounts_are_isolated_and_corrupt_state_is_preserved() {
        let root = std::env::temp_dir().join(format!("panther-store-{}", Uuid::new_v4()));
        let store = Store::new(root.clone()).unwrap();
        let user = Uuid::new_v4().to_string();
        let other = Uuid::new_v4().to_string();
        let mut library = Library::default();
        library.preferences.sort = "title".into();
        store.save(&user, &library).unwrap();
        assert_eq!(store.load(&other).unwrap().preferences.sort, "recent");
        assert_eq!(store.load(&user).unwrap().preferences.sort, "title");
        assert!(store.load("../invalid").is_err());
        let path = root.join(format!("library-{user}.json"));
        fs::write(&path, b"broken-json").unwrap();
        assert!(store.load(&user).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"broken-json");
        fs::remove_dir_all(root).unwrap();
    }
    #[cfg(windows)]
    #[test]
    fn session_is_encrypted_at_rest_and_roundtrips() {
        let root = std::env::temp_dir().join(format!("panther-secret-{}", Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        save_secret(&root, Some("panther-test-session".into())).unwrap();
        let encrypted = fs::read(root.join("account-session.dpapi")).unwrap();
        assert!(!encrypted.windows(20).any(|w| w == b"panther-test-session"));
        assert_eq!(
            load_secret(&root).unwrap().as_deref(),
            Some("panther-test-session")
        );
        save_secret(&root, None).unwrap();
        assert!(load_secret(&root).unwrap().is_none());
        fs::remove_dir_all(root).unwrap();
    }
}
