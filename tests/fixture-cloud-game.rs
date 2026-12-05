#![windows_subsystem="windows"]
use std::{fs,time::Duration};
fn main(){let root=std::env::current_exe().unwrap().parent().unwrap().to_path_buf();assert!(root.join(".panther-cloud-fixture").is_file());let old=fs::read(root.join("saves/slot.sav")).unwrap_or_else(|_|b"missing".to_vec());fs::write(root.join("seen-before.txt"),old).unwrap();if std::env::args().any(|arg|arg=="--live-backup-fixture") {
 fs::create_dir_all(root.join("saves")).unwrap();fs::create_dir_all(root.join("profile")).unwrap();
 fs::write(root.join("saves/slot.sav"),b"playing-progress").unwrap();fs::write(root.join("profile/settings.dat"),b"playing-settings").unwrap();
 std::thread::sleep(Duration::from_secs(30));
} else { std::thread::sleep(Duration::from_secs(4)); }fs::create_dir_all(root.join("saves")).unwrap();fs::create_dir_all(root.join("profile")).unwrap();fs::write(root.join("saves/slot.sav"),b"played-progress").unwrap();fs::write(root.join("profile/settings.dat"),b"played-settings").unwrap();}
