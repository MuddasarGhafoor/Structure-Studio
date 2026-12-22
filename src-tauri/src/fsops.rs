use crate::storage::StructureEntry;
use serde::Deserialize;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const MAX_UNDO: usize = 50;

#[derive(Debug)]
pub enum UndoOp {
    Created(Vec<PathBuf>),
    Moved { from: PathBuf, to: PathBuf },
    Deleted(PathBuf),
    /// Files written by "Apply AI changes"
    Edited { replaced: Vec<Replaced>, created: Vec<PathBuf> },
}

#[derive(Debug)]
pub struct Replaced {
    path: PathBuf,
    before: String,
    after: String,
}

#[derive(Deserialize, Debug)]
pub struct FileChange {
    /// Relative to the project, with "/" separators
    pub path: String,
    pub content: String,
    /// What the file held during the review, or None when it did not exist
    pub expected: Option<String>,
}

#[derive(Debug)]
pub struct UndoEntry {
    pub label: String,
    pub op: UndoOp,
}

/// Undo history per project. It lasts until the app is closed.
#[derive(Default)]
pub struct UndoState(Mutex<HashMap<String, Vec<UndoEntry>>>);

impl UndoState {
    pub fn push(&self, project_id: &str, label: String, op: UndoOp) {
        let mut all = self.0.lock().unwrap();
        let stack = all.entry(project_id.to_string()).or_default();
        stack.push(UndoEntry { label, op });
        if stack.len() > MAX_UNDO {
            stack.remove(0);
        }
    }

    pub fn pop(&self, project_id: &str) -> Option<UndoEntry> {
        self.0.lock().unwrap().get_mut(project_id)?.pop()
    }

    pub fn peek_label(&self, project_id: &str) -> Option<String> {
        let all = self.0.lock().unwrap();
        all.get(project_id)?.last().map(|e| e.label.clone())
    }

    pub fn clear(&self, project_id: &str) {
        self.0.lock().unwrap().remove(project_id);
    }
}

/// Checks a single file or folder name against the Windows rules, which are the strictest.
pub fn validate_name(name: &str) -> Result<String, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("Name cannot be empty".to_string());
    }
    if name == "." || name == ".." || name.ends_with('.') {
        return Err(format!("'{}' is not a valid name", name));
    }
    if let Some(c) = name.chars().find(|c| c.is_control() || "<>:\"/\\|?*".contains(*c)) {
        return Err(format!("'{}' cannot contain the character {:?}", name, c));
    }
    let stem = name.split('.').next().unwrap_or("").to_uppercase();
    let numbered = |p: &str| {
        stem.strip_prefix(p)
            .is_some_and(|n| n.len() == 1 && ('1'..='9').contains(&n.chars().next().unwrap()))
    };
    if ["CON", "PRN", "AUX", "NUL"].contains(&stem.as_str()) || numbered("COM") || numbered("LPT") {
        return Err(format!("'{}' is a reserved name on Windows", name));
    }
    Ok(name.to_string())
}

/// Makes sure a path from the interface really is inside the project folder.
pub fn ensure_inside(root: &Path, path: &Path, allow_root: bool) -> Result<(), String> {
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    let path = path
        .canonicalize()
        .map_err(|_| "This item no longer exists".to_string())?;
    if !path.starts_with(&root) {
        return Err("This item is outside the project folder".to_string());
    }
    if path == root && !allow_root {
        return Err("The project folder itself cannot be changed here".to_string());
    }
    Ok(())
}

fn same_ignoring_case(a: &Path, b: &Path) -> bool {
    // Rebuilding from components makes "a/b" and "a\\b" equal on Windows
    let key = |p: &Path| p.components().collect::<PathBuf>().to_string_lossy().to_lowercase();
    key(a) == key(b)
}

/// Renames or moves without ever overwriting another item.
pub fn move_path(from: &Path, to: &Path) -> Result<(), String> {
    if to.exists() && !same_ignoring_case(from, to) {
        let name = to.file_name().unwrap_or_default().to_string_lossy();
        return Err(format!("'{}' already exists there", name));
    }
    fs::rename(from, to).map_err(|e| e.to_string())
}

pub fn move_to_trash(path: &Path) -> Result<(), String> {
    trash::delete(path).map_err(|e| format!("Could not move to the Recycle Bin: {}", e))
}

#[cfg(any(target_os = "windows", target_os = "linux"))]
fn restore_from_trash(path: &Path) -> Result<(), String> {
    use trash::os_limited::{list, restore_all};

    if path.exists() {
        return Err("An item with the same name already exists".to_string());
    }
    let parent = path.parent().unwrap_or(Path::new(""));
    let name = path.file_name().unwrap_or_default();
    let stem = path.file_stem().unwrap_or_default();

    let items = list().map_err(|e| e.to_string())?;
    let newest = |wanted: &std::ffi::OsStr| {
        items
            .iter()
            .filter(|i| same_ignoring_case(&i.original_parent, parent))
            .filter(|i| same_ignoring_case(Path::new(&i.name), Path::new(wanted)))
            .max_by_key(|i| i.time_deleted)
            .cloned()
    };
    // Windows can report the name without its extension
    let item = newest(name)
        .or_else(|| newest(stem))
        .ok_or("It is no longer in the Recycle Bin")?;
    restore_all([item]).map_err(|e| e.to_string())
}

#[cfg(not(any(target_os = "windows", target_os = "linux")))]
fn restore_from_trash(_path: &Path) -> Result<(), String> {
    Err("Please restore it from the Trash yourself".to_string())
}

pub fn undo(op: &UndoOp) -> Result<(), String> {
    match op {
        UndoOp::Created(paths) => {
            for path in paths.iter().filter(|p| p.exists()) {
                move_to_trash(path)?;
            }
            Ok(())
        }
        UndoOp::Moved { from, to } => move_path(to, from),
        UndoOp::Deleted(path) => restore_from_trash(path),
        UndoOp::Edited { replaced, created } => {
            for file in replaced {
                // Later edits go to the Recycle Bin instead of being lost
                if file.path.exists() && fs::read(&file.path).ok().as_deref() != Some(file.after.as_bytes()) {
                    move_to_trash(&file.path)?;
                }
                fs::write(&file.path, &file.before).map_err(|e| e.to_string())?;
            }
            undo(&UndoOp::Created(created.clone()))
        }
    }
}

/// Turns a path from an AI reply into a full path. It may not exist yet, but it can
/// never point outside the project or into the .git folder.
pub fn resolve_file(root: &Path, relative: &str) -> Result<PathBuf, String> {
    let mut path = root.to_path_buf();
    for part in relative.split('/') {
        let name = validate_name(part)?;
        let lower = name.to_lowercase();
        if lower == ".git" || lower.starts_with("git~") {
            return Err("Files inside the .git folder cannot be changed".to_string());
        }
        path.push(name);
    }
    let existing = path.ancestors().find(|p| p.exists()).unwrap_or(root);
    ensure_inside(root, existing, true)?;
    if path.is_dir() {
        return Err("A folder with this name already exists".to_string());
    }
    Ok(path)
}

/// Writes all files or none of them. Stops when a file is no longer what was reviewed.
pub fn apply_files(root: &Path, changes: &[FileChange]) -> Result<UndoOp, String> {
    let mut plan = Vec::new();
    for change in changes {
        let path = resolve_file(root, &change.path)?;
        let current = if path.exists() {
            Some(fs::read_to_string(&path).map_err(|e| format!("Could not read {}: {}", change.path, e))?)
        } else {
            None
        };
        if current != change.expected {
            return Err(format!("{} was changed after the review. Nothing was applied.", change.path));
        }
        plan.push((path, current, change));
    }

    let mut replaced = Vec::new();
    let mut created: Vec<PathBuf> = Vec::new();
    let mut failure = None;
    for (path, current, change) in plan {
        // The topmost new folder is what undo has to remove
        let new_root = path.ancestors().take_while(|p| !p.exists()).last().map(Path::to_path_buf);
        let folder = path.parent().unwrap_or(root);
        let written = fs::create_dir_all(folder).and_then(|_| fs::write(&path, &change.content));
        if let Some(new_root) = new_root.filter(|p| p.exists()) {
            created.push(new_root);
        }
        if let Some(before) = current {
            replaced.push(Replaced { path, before, after: change.content.clone() });
        }
        if let Err(e) = written {
            failure = Some(format!("Could not write {}: {}", change.path, e));
            break;
        }
    }

    let op = UndoOp::Edited { replaced, created };
    match failure {
        None => Ok(op),
        Some(error) => match undo(&op) {
            Ok(()) => Err(format!("{}. Nothing was applied.", error)),
            Err(e) => Err(format!("{}. Some files may already be changed: {}", error, e)),
        },
    }
}

#[derive(Default, Debug)]
pub struct Created {
    /// Topmost new paths, which is what undo has to remove
    pub roots: Vec<PathBuf>,
    pub count: usize,
    pub skipped: usize,
}

/// Creates folders and files below `parent`. Existing files are never overwritten.
pub fn create_structure(parent: &Path, entries: &[StructureEntry]) -> Result<Created, String> {
    // Validate everything first so a bad name does not leave half a structure behind
    let mut plan: Vec<(Vec<String>, &StructureEntry)> = Vec::new();
    for entry in entries {
        let parts = entry
            .path
            .split(['/', '\\'])
            .filter(|p| !p.trim().is_empty() && *p != ".")
            .map(validate_name)
            .collect::<Result<Vec<_>, _>>()?;
        if !parts.is_empty() {
            plan.push((parts, entry));
        }
    }

    let mut result = Created::default();
    for (parts, entry) in plan {
        let mut path = parent.to_path_buf();
        let mut inside_new = false;
        for (i, part) in parts.iter().enumerate() {
            path.push(part);
            let is_file = !entry.is_dir && i + 1 == parts.len();
            inside_new = inside_new || result.roots.contains(&path);

            if path.exists() {
                if is_file || !path.is_dir() {
                    result.skipped += 1;
                    break;
                }
                continue;
            }
            if is_file {
                fs::write(&path, entry.content.as_deref().unwrap_or("")).map_err(|e| e.to_string())?;
            } else {
                fs::create_dir(&path).map_err(|e| e.to_string())?;
            }
            result.count += 1;
            if !inside_new {
                result.roots.push(path.clone());
                inside_new = true;
            }
        }
    }
    Ok(result)
}
