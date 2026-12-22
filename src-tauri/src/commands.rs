use crate::fsops::{self, FileChange, UndoOp, UndoState};
use crate::health::{self, Issue};
use crate::storage::{self, ProjectMeta, Selection, StructureEntry, Template};
use crate::{git, open_in, secrets};
use crate::tree::{self, TreeNode};
use crate::watch::{self, WatchState};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, State};
use zip::write::SimpleFileOptions;

/// Files above this size are left out of the AI export
const MAX_EXPORT_FILE: u64 = 512 * 1024;
/// Files above this size are saved in templates without their contents
const MAX_TEMPLATE_FILE: u64 = 100 * 1024;

/// Folders that tools create. New projects hide them.
const GENERATED: [&str; 7] = [".git", "node_modules", ".next", ".expo", ".venv", "__pycache__", "target"];

fn file_name(path: &Path) -> String {
    path.file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .to_string()
}

/// Returns None for binary files.
fn read_text(path: &Path) -> Option<String> {
    let bytes = fs::read(path).ok()?;
    if bytes.contains(&0) {
        return None;
    }
    String::from_utf8(bytes).ok()
}

// ─── Projects ──────────────────────────────────────────────────────

#[tauri::command]
pub fn list_projects() -> Result<Vec<ProjectMeta>, String> {
    Ok(storage::read_metadata()?.projects)
}

#[tauri::command]
pub fn default_location() -> String {
    storage::projects_dir().to_string_lossy().to_string()
}

/// `location` is the folder the project folder is created in.
#[tauri::command]
pub fn create_project(project_name: String, location: Option<String>) -> Result<ProjectMeta, String> {
    let name = fsops::validate_name(&project_name)?;
    let mut meta = storage::read_metadata()?;
    if meta.projects.iter().any(|p| p.name == name) {
        return Err(format!("A project with the name '{}' already exists", name));
    }

    let default = storage::projects_dir();
    let parent = location.map(PathBuf::from).unwrap_or_else(|| default.clone());
    // Only the app's own folder is created on demand. A chosen one that is gone is an error.
    if parent != default && !parent.is_dir() {
        return Err(format!("The folder {} does not exist", parent.display()));
    }
    let path = parent.join(&name);
    if path.exists() {
        return Err(format!("{} already exists", path.display()));
    }
    fs::create_dir_all(&path).map_err(|e| e.to_string())?;

    let project = ProjectMeta {
        id: storage::generate_id(),
        name,
        path: path.to_string_lossy().to_string(),
        is_imported: false,
        skip_patterns: GENERATED.map(String::from).to_vec(),
        use_gitignore: false,
        created_at: storage::now_secs(),
        selections: Vec::new(),
    };
    meta.projects.push(project.clone());
    storage::save_metadata(&meta)?;
    Ok(project)
}

#[tauri::command]
pub fn import_project(
    folder_path: String,
    skip_patterns: Vec<String>,
    use_gitignore: bool,
    project_name: String,
) -> Result<ProjectMeta, String> {
    let path = PathBuf::from(&folder_path);
    if !path.is_dir() {
        return Err("Only folders can be imported".to_string());
    }
    fs::read_dir(&path).map_err(|e| format!("Cannot read directory: {}", e))?;

    let name = project_name.trim().to_string();
    if name.is_empty() {
        return Err("Project name cannot be empty".to_string());
    }
    let mut meta = storage::read_metadata()?;
    if meta.projects.iter().any(|p| p.name == name) {
        return Err(format!("A project with the name '{}' already exists", name));
    }

    let project = ProjectMeta {
        id: storage::generate_id(),
        name,
        path: folder_path,
        is_imported: true,
        skip_patterns,
        use_gitignore,
        created_at: storage::now_secs(),
        selections: Vec::new(),
    };
    meta.projects.push(project.clone());
    storage::save_metadata(&meta)?;
    Ok(project)
}

#[tauri::command]
pub fn rename_project(
    undo: State<UndoState>,
    project_id: String,
    new_name: String,
) -> Result<ProjectMeta, String> {
    let mut meta = storage::read_metadata()?;
    let name = new_name.trim().to_string();
    if name.is_empty() {
        return Err("Project name cannot be empty".to_string());
    }
    if meta.projects.iter().any(|p| p.id != project_id && p.name == name) {
        return Err(format!("A project with the name '{}' already exists", name));
    }
    let project = meta
        .projects
        .iter_mut()
        .find(|p| p.id == project_id)
        .ok_or("Project not found")?;

    // Imported projects point at the user's own folder, so only the display name changes
    if !project.is_imported {
        fsops::validate_name(&name)?;
        let old_path = PathBuf::from(&project.path);
        let new_path = old_path.with_file_name(&name);
        if old_path.exists() {
            fsops::move_path(&old_path, &new_path)?;
        }
        project.path = new_path.to_string_lossy().to_string();
        // The recorded paths no longer exist
        undo.clear(&project_id);
    }
    project.name = name;

    let updated = project.clone();
    storage::save_metadata(&meta)?;
    Ok(updated)
}

#[tauri::command(async)]
pub fn delete_project(undo: State<UndoState>, project_id: String) -> Result<(), String> {
    let mut meta = storage::read_metadata()?;
    let project = meta
        .projects
        .iter()
        .find(|p| p.id == project_id)
        .ok_or("Project not found")?;

    // Imported projects point at the user's own folder, so never delete it from disk
    let path = PathBuf::from(&project.path);
    if !project.is_imported && path.exists() {
        fsops::move_to_trash(&path)?;
    }

    meta.projects.retain(|p| p.id != project_id);
    storage::save_metadata(&meta)?;
    undo.clear(&project_id);
    Ok(())
}

#[tauri::command]
pub fn update_filters(
    project_id: String,
    skip_patterns: Vec<String>,
    use_gitignore: bool,
) -> Result<ProjectMeta, String> {
    let mut meta = storage::read_metadata()?;
    let project = meta
        .projects
        .iter_mut()
        .find(|p| p.id == project_id)
        .ok_or("Project not found")?;
    project.skip_patterns = skip_patterns;
    project.use_gitignore = use_gitignore;
    let updated = project.clone();
    storage::save_metadata(&meta)?;
    Ok(updated)
}

/// Replaces the project's saved selections for the AI export.
#[tauri::command]
pub fn save_selections(project_id: String, selections: Vec<Selection>) -> Result<ProjectMeta, String> {
    let mut meta = storage::read_metadata()?;
    let project = meta
        .projects
        .iter_mut()
        .find(|p| p.id == project_id)
        .ok_or("Project not found")?;
    project.selections = selections;
    let updated = project.clone();
    storage::save_metadata(&meta)?;
    Ok(updated)
}

// ─── Tree and previews ─────────────────────────────────────────────

#[derive(Serialize)]
pub struct ProjectView {
    tree: TreeNode,
    ascii: String,
    flat: Vec<String>,
    /// What the next undo would revert, if anything
    undo_label: Option<String>,
}

fn view(undo: &UndoState, project_id: &str) -> Result<ProjectView, String> {
    let tree = tree::build_tree(&storage::find_project(project_id)?)?;
    Ok(ProjectView {
        ascii: tree::ascii_tree(&tree),
        flat: tree::flat_paths(&tree),
        undo_label: undo.peek_label(project_id),
        tree,
    })
}

#[tauri::command(async)]
pub fn get_project(undo: State<UndoState>, project_id: String) -> Result<ProjectView, String> {
    view(&undo, &project_id)
}

/// Sends "project-changed" with the project's id when something in its folder changes.
/// Only one project is watched at a time.
#[tauri::command(async)]
pub fn watch_project(app: AppHandle, watching: State<WatchState>, project_id: String) -> Result<(), String> {
    watching.set(None);
    let project = storage::find_project(&project_id)?;
    let watcher = watch::start(&project, move || {
        let _ = app.emit("project-changed", &project_id);
    })?;
    watching.set(Some(watcher));
    Ok(())
}

#[tauri::command(async)]
pub fn check_health(project_id: String) -> Result<Vec<Issue>, String> {
    health::check(&storage::find_project(&project_id)?)
}

/// `app` is "vscode", "terminal" or "explorer".
#[tauri::command(async)]
pub fn open_project_in(project_id: String, app: String) -> Result<(), String> {
    open_in::open(&app, Path::new(&storage::find_project(&project_id)?.path))
}

// ─── Editing ───────────────────────────────────────────────────────

#[tauri::command(async)]
pub fn create_entry(
    undo: State<UndoState>,
    project_id: String,
    parent_path: String,
    name: String,
    is_dir: bool,
) -> Result<ProjectView, String> {
    let project = storage::find_project(&project_id)?;
    let parent = PathBuf::from(&parent_path);
    fsops::ensure_inside(Path::new(&project.path), &parent, true)?;

    let name = fsops::validate_name(&name)?;
    let path = parent.join(&name);
    if path.exists() {
        return Err(format!("'{}' already exists", name));
    }
    if is_dir {
        fs::create_dir(&path).map_err(|e| e.to_string())?;
    } else {
        fs::write(&path, "").map_err(|e| e.to_string())?;
    }
    undo.push(&project_id, format!("create {}", name), UndoOp::Created(vec![path]));
    view(&undo, &project_id)
}

#[tauri::command(async)]
pub fn delete_entry(
    undo: State<UndoState>,
    project_id: String,
    entry_path: String,
) -> Result<ProjectView, String> {
    let project = storage::find_project(&project_id)?;
    let path = PathBuf::from(&entry_path);
    fsops::ensure_inside(Path::new(&project.path), &path, false)?;
    fsops::move_to_trash(&path)?;
    undo.push(&project_id, format!("delete {}", file_name(&path)), UndoOp::Deleted(path));
    view(&undo, &project_id)
}

#[tauri::command(async)]
pub fn rename_entry(
    undo: State<UndoState>,
    project_id: String,
    old_path: String,
    new_name: String,
) -> Result<ProjectView, String> {
    let project = storage::find_project(&project_id)?;
    let from = PathBuf::from(&old_path);
    fsops::ensure_inside(Path::new(&project.path), &from, false)?;
    let to = from.with_file_name(fsops::validate_name(&new_name)?);
    fsops::move_path(&from, &to)?;
    undo.push(&project_id, format!("rename {}", file_name(&from)), UndoOp::Moved { from, to });
    view(&undo, &project_id)
}

#[tauri::command(async)]
pub fn move_entry(
    undo: State<UndoState>,
    project_id: String,
    entry_path: String,
    target_folder: String,
) -> Result<ProjectView, String> {
    let project = storage::find_project(&project_id)?;
    let root = Path::new(&project.path);
    let from = PathBuf::from(&entry_path);
    let target = PathBuf::from(&target_folder);
    fsops::ensure_inside(root, &from, false)?;
    fsops::ensure_inside(root, &target, true)?;
    if !target.is_dir() {
        return Err("Items can only be moved into a folder".to_string());
    }
    if target.starts_with(&from) {
        return Err("A folder cannot be moved into itself".to_string());
    }
    let to = target.join(from.file_name().unwrap_or_default());
    if to != from {
        fsops::move_path(&from, &to)?;
        undo.push(&project_id, format!("move {}", file_name(&from)), UndoOp::Moved { from, to });
    }
    view(&undo, &project_id)
}

#[tauri::command(async)]
pub fn undo_last(undo: State<UndoState>, project_id: String) -> Result<ProjectView, String> {
    let entry = undo.pop(&project_id).ok_or("Nothing to undo")?;
    fsops::undo(&entry.op).map_err(|e| format!("Could not undo {}: {}", entry.label, e))?;
    view(&undo, &project_id)
}

#[derive(Serialize)]
pub struct CreatedStructure {
    created: usize,
    skipped: usize,
    view: ProjectView,
}

#[tauri::command(async)]
pub fn create_structure(
    undo: State<UndoState>,
    project_id: String,
    parent_path: String,
    entries: Vec<StructureEntry>,
) -> Result<CreatedStructure, String> {
    let project = storage::find_project(&project_id)?;
    let parent = PathBuf::from(&parent_path);
    fsops::ensure_inside(Path::new(&project.path), &parent, true)?;
    let result = fsops::create_structure(&parent, &entries)?;
    if !result.roots.is_empty() {
        undo.push(
            &project_id,
            format!("create {} items", result.count),
            UndoOp::Created(result.roots),
        );
    }
    Ok(CreatedStructure {
        created: result.count,
        skipped: result.skipped,
        view: view(&undo, &project_id)?,
    })
}

#[derive(Serialize)]
pub struct CurrentFile {
    /// None when the file does not exist yet
    content: Option<String>,
    /// Why this file cannot be applied
    problem: Option<String>,
}

#[tauri::command(async)]
pub fn read_for_apply(project_id: String, paths: Vec<String>) -> Result<Vec<CurrentFile>, String> {
    let project = storage::find_project(&project_id)?;
    let read = |relative: &String| -> Result<Option<String>, String> {
        let path = fsops::resolve_file(Path::new(&project.path), relative)?;
        if !path.exists() {
            return Ok(None);
        }
        if fs::metadata(&path).map_err(|e| e.to_string())?.len() > MAX_EXPORT_FILE {
            return Err("The current file is too large to compare.".to_string());
        }
        read_text(&path).map(Some).ok_or("The current file is not a text file.".to_string())
    };
    Ok(paths
        .iter()
        .map(|p| match read(p) {
            Ok(content) => CurrentFile { content, problem: None },
            Err(problem) => CurrentFile { content: None, problem: Some(problem) },
        })
        .collect())
}

#[derive(Deserialize)]
pub struct HiddenFile {
    path: String,
    content: String,
    current: Option<String>,
}

#[derive(Serialize)]
pub struct RestoredFile {
    content: String,
    /// Placeholders that no secret in the current file belongs to
    unknown: usize,
}

/// Puts back the keys and passwords that the AI export replaced.
#[tauri::command(async)]
pub fn restore_secrets(files: Vec<HiddenFile>) -> Vec<RestoredFile> {
    files
        .into_iter()
        .map(|f| {
            let name = file_name(Path::new(&f.path));
            let (content, unknown) = secrets::restore(&name, f.current.as_deref().unwrap_or(""), &f.content);
            RestoredFile { content, unknown }
        })
        .collect()
}

#[tauri::command(async)]
pub fn apply_files(
    undo: State<UndoState>,
    project_id: String,
    files: Vec<FileChange>,
) -> Result<ProjectView, String> {
    let project = storage::find_project(&project_id)?;
    let op = fsops::apply_files(Path::new(&project.path), &files)?;
    let label = match files.as_slice() {
        [file] => format!("AI changes to {}", file.path),
        _ => format!("AI changes to {} files", files.len()),
    };
    undo.push(&project_id, label, op);
    view(&undo, &project_id)
}

// ─── Templates ─────────────────────────────────────────────────────

#[tauri::command]
pub fn list_templates() -> Result<Vec<Template>, String> {
    storage::read_templates()
}

/// What a template made from this project would hold.
#[tauri::command(async)]
pub fn template_entries(project_id: String, include_contents: bool) -> Result<Vec<StructureEntry>, String> {
    let project = storage::find_project(&project_id)?;
    let mut entries = tree::relative_entries(&tree::build_tree(&project)?);
    if include_contents {
        for entry in entries.iter_mut().filter(|e| !e.is_dir) {
            let path = Path::new(&project.path).join(&entry.path);
            // Passwords and keys do not belong in a template
            if health::is_secret_file(&file_name(&path)) {
                continue;
            }
            if fs::metadata(&path).is_ok_and(|m| m.len() > 0 && m.len() <= MAX_TEMPLATE_FILE) {
                entry.content = read_text(&path);
            }
        }
    }
    Ok(entries)
}

#[tauri::command(async)]
pub fn add_template(name: String, entries: Vec<StructureEntry>) -> Result<Template, String> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err("Template name cannot be empty".to_string());
    }
    if entries.is_empty() {
        return Err("There are no files or folders to save".to_string());
    }
    let mut templates = storage::read_templates()?;
    if templates.iter().any(|t| t.name == name) {
        return Err(format!("A template with the name '{}' already exists", name));
    }

    let template = Template {
        id: storage::generate_id(),
        name,
        created_at: storage::now_secs(),
        entries,
    };
    templates.push(template.clone());
    storage::save_templates(&templates)?;
    Ok(template)
}

#[tauri::command]
pub fn delete_template(template_id: String) -> Result<(), String> {
    let mut templates = storage::read_templates()?;
    templates.retain(|t| t.id != template_id);
    storage::save_templates(&templates)
}

// ─── Exports ───────────────────────────────────────────────────────

#[derive(Serialize)]
pub struct FileContent {
    path: String,
    content: Option<String>,
    /// Why the content is missing
    skipped: Option<String>,
    /// How many keys and passwords were replaced
    hidden: usize,
}

/// Files changed since the last commit, or None for a project without git.
#[tauri::command(async)]
pub fn changed_files(project_id: String) -> Result<Option<Vec<String>>, String> {
    Ok(git::changed_files(Path::new(&storage::find_project(&project_id)?.path)))
}

#[tauri::command(async)]
pub fn read_files(
    project_id: String,
    paths: Vec<String>,
    hide_secrets: bool,
) -> Result<Vec<FileContent>, String> {
    let project = storage::find_project(&project_id)?;
    let root = Path::new(&project.path);
    paths
        .into_iter()
        .map(|p| {
            let path = PathBuf::from(&p);
            fsops::ensure_inside(root, &path, false)?;
            let size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
            let (content, skipped) = if size > MAX_EXPORT_FILE {
                (None, Some("too large".to_string()))
            } else {
                match read_text(&path) {
                    Some(text) => (Some(text), None),
                    None => (None, Some("not a text file".to_string())),
                }
            };
            let (content, hidden) = match content {
                Some(text) if hide_secrets => {
                    let (text, hidden) = secrets::hide(&file_name(&path), &text);
                    (Some(text), hidden)
                }
                content => (content, 0),
            };
            Ok(FileContent { path: p, content, skipped, hidden })
        })
        .collect()
}

#[tauri::command(async)]
pub fn save_text_file(save_path: String, content: String) -> Result<(), String> {
    fs::write(&save_path, content).map_err(|e| e.to_string())
}

/// Saves "notes.md" as "notes-part-1.md", "notes-part-2.md" and so on.
#[tauri::command(async)]
pub fn save_parts(save_path: String, parts: Vec<String>) -> Result<(), String> {
    let path = PathBuf::from(&save_path);
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    let extension = path.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    let targets: Vec<PathBuf> = (1..=parts.len())
        .map(|n| path.with_file_name(format!("{stem}-part-{n}{extension}")))
        .collect();
    // The save window only asked about the name without a number
    if let Some(taken) = targets.iter().find(|t| t.exists()) {
        return Err(format!("{} already exists. Choose another name.", file_name(taken)));
    }
    for (target, part) in targets.iter().zip(parts) {
        fs::write(target, part).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command(async)]
pub fn save_binary_file(save_path: String, bytes: Vec<u8>) -> Result<(), String> {
    fs::write(&save_path, bytes).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn export_as_zip(project_id: String, save_path: String) -> Result<String, String> {
    let project = storage::find_project(&project_id)?;
    // Same filters as the tree on screen, at every depth
    let tree = tree::build_tree(&project)?;
    write_zip(&tree, Path::new(&save_path))?;
    Ok(save_path)
}

pub fn write_zip(tree: &TreeNode, output: &Path) -> Result<(), String> {
    let file = fs::File::create(output).map_err(|e| e.to_string())?;
    let mut zip = zip::ZipWriter::new(file);
    let folders = SimpleFileOptions::default().unix_permissions(0o755);
    let files = SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .unix_permissions(0o644);

    for entry in tree::relative_entries(tree) {
        let source = Path::new(&tree.path).join(&entry.path);
        if source == output {
            continue;
        }
        let name = format!("{}/{}", tree.name, entry.path);
        if entry.is_dir {
            zip.add_directory(name, folders).map_err(|e| e.to_string())?;
        } else {
            let mut input = fs::File::open(&source)
                .map_err(|e| format!("Could not read {}: {}", entry.path, e))?;
            zip.start_file(name, files).map_err(|e| e.to_string())?;
            std::io::copy(&mut input, &mut zip).map_err(|e| e.to_string())?;
        }
    }
    zip.finish().map_err(|e| e.to_string())?;
    Ok(())
}
