use std::path::PathBuf;
#[cfg(windows)]
fn desktop() -> Result<PathBuf, String> {
    use windows_sys::Win32::{
        System::Com::CoTaskMemFree,
        UI::Shell::{FOLDERID_Desktop, SHGetKnownFolderPath},
    };
    let mut value = std::ptr::null_mut();
    let code =
        unsafe { SHGetKnownFolderPath(&FOLDERID_Desktop, 0, std::ptr::null_mut(), &mut value) };
    if code < 0 || value.is_null() {
        return Err("Windows desktop folder could not be located".into());
    }
    let result = unsafe {
        let mut len = 0;
        while *value.add(len) != 0 {
            len += 1;
        }
        let result = String::from_utf16_lossy(std::slice::from_raw_parts(value, len));
        CoTaskMemFree(value as *const std::ffi::c_void);
        result
    };
    Ok(PathBuf::from(result))
}
fn quote(value: &str) -> String {
    let mut out = String::from("\"");
    let mut slashes = 0;
    for c in value.chars() {
        if c == '\\' {
            slashes += 1;
            continue;
        }
        if c == '"' {
            out.push_str(&"\\".repeat(slashes * 2 + 1));
            out.push('"');
        } else {
            out.push_str(&"\\".repeat(slashes));
            out.push(c);
        }
        slashes = 0;
    }
    out.push_str(&"\\".repeat(slashes * 2));
    out.push('"');
    out
}
pub async fn create(job: &crate::downloads::Job) -> Result<String, String> {
    #[cfg(windows)]
    {
        let exe = job
            .preparation
            .executable
            .strip_prefix("\\\\?\\")
            .unwrap_or(&job.preparation.executable);
        let exe = PathBuf::from(exe);
        if !exe.is_file() {
            return Err("The prepared game executable is missing".into());
        }
        let title = job
            .title
            .chars()
            .map(|c| {
                if c.is_alphanumeric() || c == ' ' || c == '-' {
                    c
                } else {
                    '_'
                }
            })
            .take(64)
            .collect::<String>();
        let suffix = job
            .gid
            .chars()
            .filter(|c| c.is_ascii_alphanumeric())
            .take(8)
            .collect::<String>();
        let shortcut = desktop()?.join(format!("{title} - Noir {suffix}.lnk"));
        let script="$shell=New-Object -ComObject WScript.Shell; $link=$shell.CreateShortcut($env:PANTHER_SHORTCUT); $link.TargetPath=$env:PANTHER_TARGET; $link.WorkingDirectory=$env:PANTHER_WORKDIR; $link.Arguments=$env:PANTHER_ARGUMENTS; $link.Save()";
        let root = std::env::var_os("SystemRoot").ok_or("Windows directory not found")?;
        let mut command = tokio::process::Command::new(
            PathBuf::from(root).join("System32/WindowsPowerShell/v1.0/powershell.exe"),
        );
        command
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-WindowStyle",
                "Hidden",
                "-Command",
                script,
            ])
            .env("PANTHER_SHORTCUT", &shortcut)
            .env("PANTHER_TARGET", &exe)
            .env("PANTHER_WORKDIR", exe.parent().ok_or("Invalid game path")?)
            .env(
                "PANTHER_ARGUMENTS",
                job.preparation
                    .shortcut_arguments
                    .iter()
                    .map(|s| quote(s))
                    .collect::<Vec<_>>()
                    .join(" "),
            )
            .creation_flags(0x08000000)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .kill_on_drop(true);
        let output = tokio::time::timeout(std::time::Duration::from_secs(20), command.status())
            .await
            .map_err(|_| "Desktop shortcut creation timed out")?
            .map_err(|e| e.to_string())?;
        if !output.success() || !shortcut.is_file() {
            return Err("The desktop shortcut could not be created".into());
        }
        Ok(shortcut.to_string_lossy().into())
    }
    #[cfg(not(windows))]
    {
        let _ = job;
        Err("Desktop shortcuts currently require Windows".into())
    }
}
