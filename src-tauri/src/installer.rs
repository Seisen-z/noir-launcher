use crate::downloads::{Downloads, Job};
use std::{fs, io::Read, path::Path};
use tokio::process::Command;
pub fn is_running(pid: u32, start: u64) -> bool {
    if pid == 0 {
        return false;
    }
    let mut system = sysinfo::System::new();
    system.refresh_processes_specifics(
        sysinfo::ProcessesToUpdate::Some(&[sysinfo::Pid::from_u32(pid)]),
        true,
        sysinfo::ProcessRefreshKind::nothing(),
    );
    system
        .process(sysinfo::Pid::from_u32(pid))
        .is_some_and(|p| start == 0 || p.start_time() == start)
}
fn start_time(pid: u32) -> u64 {
    let mut system = sysinfo::System::new();
    system.refresh_processes_specifics(
        sysinfo::ProcessesToUpdate::Some(&[sysinfo::Pid::from_u32(pid)]),
        true,
        sysinfo::ProcessRefreshKind::nothing(),
    );
    system
        .process(sysinfo::Pid::from_u32(pid))
        .map(|p| p.start_time())
        .unwrap_or(0)
}
pub fn supports_unattended(path: &Path) -> Result<bool, String> {
    let mut file = fs::File::open(path).map_err(|e| e.to_string())?;
    let marker = b"Inno Setup Setup Data";
    let mut tail = Vec::new();
    let mut read = 0u64;
    loop {
        let mut block = [0u8; 65536];
        let size = file.read(&mut block).map_err(|e| e.to_string())?;
        if size == 0 {
            return Ok(false);
        }
        read += size as u64;
        if read > 512 * 1024 * 1024 {
            return Ok(false);
        }
        tail.extend_from_slice(&block[..size]);
        if tail.windows(marker.len()).any(|w| w == marker) {
            return Ok(true);
        }
        if tail.len() > marker.len() {
            tail = tail[tail.len() - marker.len()..].to_vec();
        }
    }
}
fn quote(value: &str) -> String {
    let mut result = String::from("\"");
    let mut slashes = 0;
    for c in value.chars() {
        if c == '\\' {
            slashes += 1;
            continue;
        }
        if c == '"' {
            result.push_str(&"\\".repeat(slashes * 2 + 1));
            result.push('"');
        } else {
            result.push_str(&"\\".repeat(slashes));
            result.push(c);
        }
        slashes = 0;
    }
    result.push_str(&"\\".repeat(slashes * 2));
    result.push('"');
    result
}
#[cfg(windows)]
async fn elevated(exe: &Path, args: &[String]) -> Result<(u32, usize), String> {
    let exe = exe.to_path_buf();
    let args = args.iter().map(|s| quote(s)).collect::<Vec<_>>().join(" ");
    tokio::task::spawn_blocking(move || {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::{
            System::{
                Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED},
                Threading::GetProcessId,
            },
            UI::Shell::{ShellExecuteExW, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW},
        };
        let file = exe
            .as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect::<Vec<_>>();
        let params = args.encode_utf16().chain(Some(0)).collect::<Vec<_>>();
        let verb = "runas\0".encode_utf16().collect::<Vec<_>>();
        let directory = exe
            .parent()
            .ok_or("Invalid installer folder")?
            .as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect::<Vec<_>>();
        let mut info: SHELLEXECUTEINFOW = unsafe { std::mem::zeroed() };
        info.cbSize = std::mem::size_of::<SHELLEXECUTEINFOW>() as u32;
        info.fMask = SEE_MASK_NOCLOSEPROCESS;
        info.lpVerb = verb.as_ptr();
        info.lpFile = file.as_ptr();
        info.lpParameters = params.as_ptr();
        info.lpDirectory = directory.as_ptr();
        info.nShow = 1;
        let initialized =
            unsafe { CoInitializeEx(std::ptr::null_mut(), COINIT_APARTMENTTHREADED as u32) } >= 0;
        let result = unsafe { ShellExecuteExW(&mut info) };
        if initialized {
            unsafe {
                CoUninitialize();
            }
        }
        if result == 0 {
            return Err(
                "Installation could not start or the Windows permission prompt was cancelled"
                    .into(),
            );
        }
        if info.hProcess.is_null() {
            return Err(
                "Windows opened setup without a tracked process. Check its installation window."
                    .into(),
            );
        }
        Ok((
            unsafe { GetProcessId(info.hProcess) },
            info.hProcess as usize,
        ))
    })
    .await
    .map_err(|e| e.to_string())?
}
pub async fn run(
    service: &Downloads,
    job: &mut Job,
    exe: &Path,
    args: &[String],
) -> Result<i32, String> {
    let mut command = Command::new(exe);
    command
        .args(args)
        .current_dir(exe.parent().ok_or("Invalid installer folder")?)
        .stdin(std::process::Stdio::null());
    match command.spawn() {
        Ok(mut child) => {
            let pid = child.id().ok_or("Installer did not start")?;
            job.preparation.installer_pid = pid;
            job.preparation.process_start = start_time(pid);
            service
                .update_preparation(&job.gid, job.preparation.clone())
                .await?;
            let status = child.wait().await.map_err(|e| e.to_string())?;
            let code = status.code().unwrap_or(-1);
            if code == 0 || code == 3010 {
                Ok(code)
            } else {
                Err(format!(
                    "Setup exited with code {code}. It may have been cancelled or failed."
                ))
            }
        }
        Err(error) => {
            #[cfg(windows)]
            if error.raw_os_error() == Some(740) {
                let (pid, handle) = elevated(exe, args).await?;
                job.preparation.installer_pid = pid;
                job.preparation.process_start = start_time(pid);
                service
                    .update_preparation(&job.gid, job.preparation.clone())
                    .await?;
                let code = tokio::task::spawn_blocking(move || {
                    use windows_sys::Win32::{
                        Foundation::CloseHandle,
                        System::Threading::{GetExitCodeProcess, WaitForSingleObject},
                    };
                    let handle = handle as *mut std::ffi::c_void;
                    let mut code = 1;
                    unsafe {
                        let wait = WaitForSingleObject(handle, u32::MAX);
                        if wait == 0 {
                            GetExitCodeProcess(handle, &mut code);
                        }
                        CloseHandle(handle);
                    }
                    code as i32
                })
                .await
                .map_err(|e| e.to_string())?;
                if code == 0 || code == 3010 {
                    return Ok(code);
                }
                return Err(format!(
                    "Setup exited with code {code}. It may have been cancelled or failed."
                ));
            }
            Err(error.to_string())
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn quotes_windows_parameters_without_shell_interpolation() {
        assert_eq!(
            quote("/DIR=C:\\My Games\\Game"),
            "\"/DIR=C:\\My Games\\Game\""
        );
        assert_eq!(quote("a\"b"), "\"a\\\"b\"");
    }
}
