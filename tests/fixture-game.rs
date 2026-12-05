#![windows_subsystem = "windows"]
fn main() { std::fs::write("panther-fixture-started.txt", b"started").unwrap(); std::thread::sleep(std::time::Duration::from_secs(9)); }
