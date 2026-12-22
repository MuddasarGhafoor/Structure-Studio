use std::path::Path;
use std::process::Command;

#[cfg(windows)]
fn command(app: &str, folder: &Path) -> Option<Command> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    // The folder is passed as the working directory where possible, so that special
    // characters in its name are never read as part of the command
    let mut command = match app {
        "vscode" => {
            let mut c = Command::new("code.cmd");
            c.arg(".").creation_flags(CREATE_NO_WINDOW);
            c
        }
        "terminal" => {
            // "start" gives PowerShell its own console. Full paths, because cmd would
            // otherwise run a powershell.exe that lies in the project folder.
            let system = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
            let mut c = Command::new(format!("{system}\\System32\\cmd.exe"));
            c.args(["/C", "start", ""])
                .arg(format!("{system}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"))
                .creation_flags(CREATE_NO_WINDOW);
            c
        }
        "explorer" => {
            let mut c = Command::new("explorer.exe");
            c.arg(folder);
            c
        }
        _ => return None,
    };
    command.current_dir(folder);
    Some(command)
}

#[cfg(target_os = "macos")]
fn command(app: &str, folder: &Path) -> Option<Command> {
    let mut command = Command::new("open");
    match app {
        "vscode" => command.args(["-a", "Visual Studio Code"]),
        "terminal" => command.args(["-a", "Terminal"]),
        "explorer" => &mut command,
        _ => return None,
    }
    .arg(folder);
    Some(command)
}

#[cfg(not(any(windows, target_os = "macos")))]
fn command(app: &str, folder: &Path) -> Option<Command> {
    let mut command = match app {
        "vscode" => Command::new("code"),
        "terminal" => Command::new("x-terminal-emulator"),
        "explorer" => Command::new("xdg-open"),
        _ => return None,
    };
    if app != "terminal" {
        command.arg(folder);
    }
    command.current_dir(folder);
    Some(command)
}

pub fn open(app: &str, folder: &Path) -> Result<(), String> {
    let name = match app {
        "vscode" => "VS Code",
        "terminal" => "the terminal",
        _ => "the folder",
    };
    command(app, folder)
        .ok_or("Unknown app")?
        .spawn()
        .map(|_| ())
        .map_err(|e| match e.kind() {
            std::io::ErrorKind::NotFound => format!("Could not find {}. Is it installed?", name),
            _ => format!("Could not open {}: {}", name, e),
        })
}
