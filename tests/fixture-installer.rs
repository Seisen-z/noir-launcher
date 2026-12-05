#![windows_subsystem = "windows"]
use std::{env,fs,path::PathBuf};
fn main() {
    let marker = "Inno Setup Setup Data";
    let args = env::args().skip(1).collect::<Vec<_>>();
    assert!(args.iter().any(|x| x == "/SILENT"));
    assert!(args.iter().any(|x| x == "/NORESTART"));
    let target = PathBuf::from(args.iter().find_map(|x|x.strip_prefix("/DIR=")).expect(marker));
    let source = env::current_exe().unwrap().parent().unwrap().join("payload-game.exe");
    fs::create_dir_all(&target).unwrap();
    assert!(!target.join("fixture-install-count.txt").exists());
    fs::write(target.join("fixture-installer-arguments.txt"),args.join("\n")).unwrap();
    fs::write(target.join("fixture-install-count.txt"),"1").unwrap();
    std::thread::sleep(std::time::Duration::from_secs(3));
    fs::copy(source,target.join("Game.exe")).unwrap();
}
