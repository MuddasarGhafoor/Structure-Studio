use std::collections::BTreeSet;
use std::path::Path;
use std::process::Command;

/// Runs git in the project folder. None when git is missing or reports an error.
fn run(folder: &Path, args: &[&str]) -> Option<Vec<String>> {
    let mut command = Command::new("git");
    command
        // fsmonitor could start a program that the project's own git settings name
        .args(["-c", "core.fsmonitor=false"])
        .args(args)
        .current_dir(folder)
        // Reading must not change the repository
        .env("GIT_OPTIONAL_LOCKS", "0");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let output = command.output().ok().filter(|o| o.status.success())?;
    Some(
        String::from_utf8_lossy(&output.stdout)
            .split('\0')
            .filter(|path| !path.is_empty())
            .map(String::from)
            .collect(),
    )
}

/// Files that are new or different since the last commit, relative to the folder and
/// with "/" separators. None when the folder is not in a git repository.
pub fn changed_files(folder: &Path) -> Option<Vec<String>> {
    let new = run(folder, &["ls-files", "-z", "--others", "--exclude-standard"])?;
    let changed = run(
        folder,
        &["diff", "-z", "--name-only", "--relative", "--no-ext-diff", "--no-textconv", "--diff-filter=d", "HEAD", "--"],
    )
    // Before the first commit, everything that was added counts
    .or_else(|| run(folder, &["ls-files", "-z", "--cached"]))?;
    Some(new.into_iter().chain(changed).collect::<BTreeSet<_>>().into_iter().collect())
}
