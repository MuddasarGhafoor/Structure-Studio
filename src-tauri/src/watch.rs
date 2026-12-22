use crate::storage::ProjectMeta;
use crate::tree::Rules;
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Saving a file or switching branches causes many events. They are reported once it
/// has been quiet for a moment, or after a while when it never gets quiet.
const QUIET: Duration = Duration::from_millis(300);
const LONGEST_WAIT: Duration = Duration::from_secs(2);

/// Watches the folder of the open project. A new one replaces the last.
#[derive(Default)]
pub struct WatchState(Mutex<Option<RecommendedWatcher>>);

impl WatchState {
    pub fn set(&self, watcher: Option<RecommendedWatcher>) {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = watcher;
    }
}

/// Calls `changed` whenever something visible in the project changes.
pub fn start(project: &ProjectMeta, changed: impl Fn() + Send + 'static) -> Result<RecommendedWatcher, String> {
    let root = PathBuf::from(&project.path);
    let rules = Rules::new(project);
    let (sender, receiver) = channel();
    let base = root.clone();
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<Event>| {
        // After an error, such as too many events at once, anything may have changed
        let matters = event.map_or(true, |e| {
            !matches!(e.kind, EventKind::Access(_)) && (e.paths.is_empty() || e.paths.iter().any(|p| visible(&base, p, &rules)))
        });
        if matters {
            let _ = sender.send(());
        }
    })
    .map_err(|e| e.to_string())?;
    watcher.watch(&root, RecursiveMode::Recursive).map_err(|e| e.to_string())?;
    // Ends when the watcher is dropped, because that drops the sender
    std::thread::spawn(move || report(receiver, changed));
    Ok(watcher)
}

fn visible(root: &Path, path: &Path, rules: &Rules) -> bool {
    path.strip_prefix(root).map_or(true, |relative| !rules.hide(relative, path.is_dir()))
}

fn report(receiver: Receiver<()>, changed: impl Fn()) {
    while receiver.recv().is_ok() {
        let start = Instant::now();
        while start.elapsed() < LONGEST_WAIT {
            match receiver.recv_timeout(QUIET) {
                Ok(()) => {}
                Err(RecvTimeoutError::Timeout) => break,
                Err(RecvTimeoutError::Disconnected) => return,
            }
        }
        changed();
    }
}
