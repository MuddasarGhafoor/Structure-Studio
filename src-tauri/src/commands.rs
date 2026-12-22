use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use walkdir::WalkDir;
use zip::write::SimpleFileOptions;

// ─── Data Structures ───────────────────────────────────────────────

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct TreeNode {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub children: Vec<TreeNode>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ProjectMeta {
    pub id: String,
    pub name: String,
    pub path: String,
    pub is_imported: bool,
    pub skip_patterns: Vec<String>,
    pub created_at: String,
}

#[derive(Serialize, Deserialize, Default)]
struct AppMeta {
    projects: Vec<ProjectMeta>,
}

// ─── Utility Functions ─────────────────────────────────────────────

fn get_app_dir() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".structure-studio")
}

fn get_metadata_path() -> PathBuf {
    get_app_dir().join("metadata.json")
}

fn get_projects_dir() -> PathBuf {
    get_app_dir().join("projects")
}

fn read_metadata() -> AppMeta {
    let path = get_metadata_path();
    if path.exists() {
        match fs::read_to_string(&path) {
            Ok(content) => serde_json::from_str(&content).unwrap_or_default(),
            Err(_) => AppMeta::default(),
        }
    } else {
        AppMeta::default()
    }
}

fn save_metadata(meta: &AppMeta) -> Result<(), String> {
    let dir = get_app_dir();
    if !dir.exists() {
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    }
    let content = serde_json::to_string_pretty(meta).map_err(|e| e.to_string())?;
    fs::write(get_metadata_path(), content).map_err(|e| e.to_string())
}

fn generate_id() -> String {
    let duration = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    format!("{:x}", duration.as_nanos())
}

fn get_project_by_id<'a>(meta: &'a AppMeta, id: &str) -> Option<&'a ProjectMeta> {
    meta.projects.iter().find(|p| p.id == id)
}

fn find_project_path(project_id: &str) -> Result<PathBuf, String> {
    let meta = read_metadata();
    let project = get_project_by_id(&meta, project_id)
        .ok_or_else(|| "Project not found".to_string())?;
    let path = PathBuf::from(&project.path);
    if !path.exists() {
        return Err(format!(
            "Project path does not exist: {}",
            project.path
        ));
    }
    Ok(path)
}

fn should_skip(name: &str, patterns: &[String]) -> bool {
    patterns.iter().any(|p| name == p)
}

fn build_tree(dir: &Path, skip_patterns: &[String]) -> Result<TreeNode, String> {
    let name = dir
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| dir.to_string_lossy().to_string());
    let path_str = dir.to_string_lossy().to_string();
    let mut children: Vec<TreeNode> = Vec::new();

    let entries = fs::read_dir(dir).map_err(|e| e.to_string())?;
    let mut entries: Vec<_> = entries.filter_map(|e| e.ok()).collect();

    // Sort: directories first, then files, both alphabetically
    entries.sort_by(|a, b| {
        let a_is_dir = a.file_type().map(|t| t.is_dir()).unwrap_or(false);
        let b_is_dir = b.file_type().map(|t| t.is_dir()).unwrap_or(false);
        match (a_is_dir, b_is_dir) {
            (true, false) => std::cmp::Ordering::Less,
            (false, true) => std::cmp::Ordering::Greater,
            _ => {
                let a_name = a.file_name().to_string_lossy().to_lowercase();
                let b_name = b.file_name().to_string_lossy().to_lowercase();
                a_name.cmp(&b_name)
            }
        }
    });

    for entry in entries {
        let entry_path = entry.path();
        let entry_name = entry.file_name().to_string_lossy().to_string();

        if should_skip(&entry_name, skip_patterns) {
            continue;
        }

        let file_type = match entry.file_type() {
    Ok(ft) => ft,
    Err(_) => continue,
};

        if file_type.is_dir() {
            children.push(build_tree(&entry_path, skip_patterns)?);
        } else if file_type.is_file() {
            children.push(TreeNode {
                name: entry_name,
                path: entry_path.to_string_lossy().to_string(),
                is_dir: false,
                children: vec![],
            });
        }
        // Skip symlinks and special files
    }

    Ok(TreeNode {
        name,
        path: path_str,
        is_dir: true,
        children,
    })
}

fn generate_ascii_tree(node: &TreeNode, prefix: &str, is_last: bool, is_root: bool) -> String {
    let mut result = String::new();

    if !is_root {
        let connector = if is_last { "└── " } else { "├── " };
        let icon = if node.is_dir { "📁 " } else { "📄 " };
        result.push_str(&format!("{}{}{}{}\n", prefix, connector, icon, node.name));
    } else {
        result.push_str(&format!("📁 {}/\n", node.name));
    }

    let child_count = node.children.len();
    for (i, child) in node.children.iter().enumerate() {
        let child_is_last = i == child_count - 1;
        let new_prefix = if is_root {
            "".to_string()
        } else if is_last {
            format!("{}    ", prefix)
        } else {
            format!("{}│   ", prefix)
        };
        result.push_str(&generate_ascii_tree(child, &new_prefix, child_is_last, false));
    }

    result
}

fn collect_flat_paths(node: &TreeNode, base: &str) -> Vec<String> {
    let mut paths = Vec::new();
    let current_path = if base.is_empty() {
        format!("{}/", node.name)
    } else {
        format!("{}/{}", base, node.name)
    };

    if node.is_dir {
        paths.push(format!("{}/", current_path));
    } else {
        paths.push(current_path.clone());
    }

    for child in &node.children {
        paths.extend(collect_flat_paths(child, &current_path));
    }

    paths
}

// ─── Project Management Commands ───────────────────────────────────

#[tauri::command]
pub fn create_project(project_name: String) -> Result<ProjectMeta, String> {
    let name = project_name.trim().to_string();
    if name.is_empty() {
        return Err("Project name cannot be empty".to_string());
    }

    // Sanitize name
    let safe_name: String = name
        .chars()
        .map(|c| if c.is_alphanumeric() || c == '-' || c == '_' || c == ' ' { c } else { '_' })
        .collect();

    let mut meta = read_metadata();

    if meta.projects.iter().any(|p| p.name == safe_name) {
        return Err(format!("A project with the name '{}' already exists", safe_name));
    }

    let projects_dir = get_projects_dir();
    if !projects_dir.exists() {
        fs::create_dir_all(&projects_dir).map_err(|e| e.to_string())?;
    }

    let project_path = projects_dir.join(&safe_name);
    if project_path.exists() {
        return Err("A folder with this name already exists".to_string());
    }

    fs::create_dir_all(&project_path).map_err(|e| e.to_string())?;

    let project = ProjectMeta {
        id: generate_id(),
        name: safe_name.clone(),
        path: project_path.to_string_lossy().to_string(),
        is_imported: false,
        skip_patterns: vec![],
        created_at: SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs()
            .to_string(),
    };

    meta.projects.push(project.clone());
    save_metadata(&meta)?;

    Ok(project)
}

#[tauri::command]
pub fn list_projects() -> Result<Vec<ProjectMeta>, String> {
    let meta = read_metadata();
    Ok(meta.projects)
}

#[tauri::command]
pub fn rename_project(project_id: String, new_name: String) -> Result<ProjectMeta, String> {
    let name = new_name.trim().to_string();
    if name.is_empty() {
        return Err("Project name cannot be empty".to_string());
    }

    let safe_name: String = name
        .chars()
        .map(|c| if c.is_alphanumeric() || c == '-' || c == '_' || c == ' ' { c } else { '_' })
        .collect();

    let mut meta = read_metadata();
    let project = meta
        .projects
        .iter_mut()
        .find(|p| p.id == project_id)
        .ok_or("Project not found")?;

    let old_path = PathBuf::from(&project.path);
    let parent = old_path.parent().unwrap_or_else(|| Path::new("."));
    let new_path = parent.join(&safe_name);

    if new_path.exists() && new_path != old_path {
        return Err("A folder with this name already exists".to_string());
    }

    // Rename on disk
    if old_path.exists() {
        fs::rename(&old_path, &new_path).map_err(|e| e.to_string())?;
    }

    project.name = safe_name;
    project.path = new_path.to_string_lossy().to_string();

    let updated = project.clone();
    save_metadata(&meta)?;
    Ok(updated)
}

#[tauri::command]
pub fn delete_project(project_id: String) -> Result<(), String> {
    let mut meta = read_metadata();
    let project = meta
        .projects
        .iter()
        .find(|p| p.id == project_id)
        .ok_or("Project not found")?;

    let path = PathBuf::from(&project.path);
    if path.exists() {
        fs::remove_dir_all(&path).map_err(|e| e.to_string())?;
    }

    meta.projects.retain(|p| p.id != project_id);
    save_metadata(&meta)?;
    Ok(())
}

#[tauri::command]
pub fn import_project(
    folder_path: String,
    skip_patterns: Vec<String>,
    project_name: String,
) -> Result<ProjectMeta, String> {
    let path = PathBuf::from(&folder_path);
    if !path.exists() || !path.is_dir() {
        return Err("The selected folder does not exist or is not a directory".to_string());
    }

    let name = project_name.trim().to_string();
    if name.is_empty() {
        return Err("Project name cannot be empty".to_string());
    }

    let mut meta = read_metadata();

    if meta.projects.iter().any(|p| p.name == name) {
        return Err(format!("A project with the name '{}' already exists", name));
    }

    // Verify we can read the directory
    fs::read_dir(&path).map_err(|e| format!("Cannot read directory: {}", e))?;

    let project = ProjectMeta {
        id: generate_id(),
        name,
        path: folder_path,
        is_imported: true,
        skip_patterns: skip_patterns.clone(),
        created_at: SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs()
            .to_string(),
    };

    meta.projects.push(project.clone());
    save_metadata(&meta)?;

    Ok(project)
}

// ─── Tree & File System Commands ───────────────────────────────────

#[tauri::command]
pub fn get_project_tree(project_id: String) -> Result<TreeNode, String> {
    let project_path = find_project_path(&project_id)?;
    let meta = read_metadata();
    let project = get_project_by_id(&meta, &project_id)
        .ok_or("Project not found")?;
    let tree = build_tree(&project_path, &project.skip_patterns)?;
    Ok(tree)
}

#[tauri::command]
pub fn create_folder(project_id: String, parent_path: String, folder_name: String) -> Result<TreeNode, String> {
    let name = folder_name.trim().to_string();
    if name.is_empty() {
        return Err("Folder name cannot be empty".to_string());
    }

    let safe_name: String = name
        .chars()
        .map(|c| if c.is_alphanumeric() || c == '-' || c == '_' || c == '.' || c == ' ' { c } else { '_' })
        .collect();

    let parent = PathBuf::from(&parent_path);
    if !parent.exists() {
        return Err("Parent path does not exist".to_string());
    }

    let new_folder = parent.join(&safe_name);
    if new_folder.exists() {
        return Err(format!("'{}' already exists", safe_name));
    }

    fs::create_dir_all(&new_folder).map_err(|e| e.to_string())?;

    // Return the full updated tree
    let project_path = find_project_path(&project_id)?;
    let meta = read_metadata();
    let project = get_project_by_id(&meta, &project_id)
        .ok_or("Project not found")?;
    let tree = build_tree(&project_path, &project.skip_patterns)?;
    Ok(tree)
}

#[tauri::command]
pub fn create_file(project_id: String, parent_path: String, file_name: String) -> Result<TreeNode, String> {
    let name = file_name.trim().to_string();
    if name.is_empty() {
        return Err("File name cannot be empty".to_string());
    }

    let parent = PathBuf::from(&parent_path);
    if !parent.exists() {
        return Err("Parent path does not exist".to_string());
    }

    let new_file = parent.join(&name);
    if new_file.exists() {
        return Err(format!("'{}' already exists", name));
    }

    fs::write(&new_file, "").map_err(|e| e.to_string())?;

    // Return the full updated tree
    let project_path = find_project_path(&project_id)?;
    let meta = read_metadata();
    let project = get_project_by_id(&meta, &project_id)
        .ok_or("Project not found")?;
    let tree = build_tree(&project_path, &project.skip_patterns)?;
    Ok(tree)
}

#[tauri::command]
pub fn delete_entry(project_id: String, entry_path: String) -> Result<TreeNode, String> {
    let path = PathBuf::from(&entry_path);
    if !path.exists() {
        return Err("Entry does not exist".to_string());
    }

    if path.is_dir() {
        fs::remove_dir_all(&path).map_err(|e| e.to_string())?;
    } else {
        fs::remove_file(&path).map_err(|e| e.to_string())?;
    }

    // Return the full updated tree
    let project_path = find_project_path(&project_id)?;
    let meta = read_metadata();
    let project = get_project_by_id(&meta, &project_id)
        .ok_or("Project not found")?;
    let tree = build_tree(&project_path, &project.skip_patterns)?;
    Ok(tree)
}

#[tauri::command]
pub fn rename_entry(project_id: String, old_path: String, new_name: String) -> Result<TreeNode, String> {
    let name = new_name.trim().to_string();
    if name.is_empty() {
        return Err("Name cannot be empty".to_string());
    }

    let old = PathBuf::from(&old_path);
    if !old.exists() {
        return Err("Entry does not exist".to_string());
    }

    let parent = old.parent().unwrap_or(Path::new("."));
    let new_path = parent.join(&name);

    if new_path.exists() {
        return Err(format!("'{}' already exists", name));
    }

    fs::rename(&old, &new_path).map_err(|e| e.to_string())?;

    // Return the full updated tree
    let project_path = find_project_path(&project_id)?;
    let meta = read_metadata();
    let project = get_project_by_id(&meta, &project_id)
        .ok_or("Project not found")?;
    let tree = build_tree(&project_path, &project.skip_patterns)?;
    Ok(tree)
}

// ─── Preview Commands ──────────────────────────────────────────────

#[tauri::command]
pub fn get_ascii_tree(project_id: String) -> Result<String, String> {
    let project_path = find_project_path(&project_id)?;
    let meta = read_metadata();
    let project = get_project_by_id(&meta, &project_id)
        .ok_or("Project not found")?;
    let tree = build_tree(&project_path, &project.skip_patterns)?;
    let ascii = generate_ascii_tree(&tree, "", true, true);
    Ok(ascii)
}

#[tauri::command]
pub fn get_flat_paths(project_id: String) -> Result<Vec<String>, String> {
    let project_path = find_project_path(&project_id)?;
    let meta = read_metadata();
    let project = get_project_by_id(&meta, &project_id)
        .ok_or("Project not found")?;
    let tree = build_tree(&project_path, &project.skip_patterns)?;
    let paths = collect_flat_paths(&tree, "");
    Ok(paths)
}

// ─── Export as ZIP ─────────────────────────────────────────────────

#[tauri::command]
pub fn export_as_zip(project_id: String, save_path: String) -> Result<String, String> {
    let project_path = find_project_path(&project_id)?;
    let meta = read_metadata();
    let project = get_project_by_id(&meta, &project_id)
        .ok_or("Project not found")?;

    let output = PathBuf::from(&save_path);
    if let Some(parent) = output.parent() {
        if !parent.exists() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
    }

    let file = fs::File::create(&output).map_err(|e| e.to_string())?;
    let mut zip = zip::ZipWriter::new(file);
let options = SimpleFileOptions::default()
    .compression_method(zip::CompressionMethod::Deflated)
    .compression_level(Some(6))
    .unix_permissions(0o755);

    let skip = &project.skip_patterns;
    let base_name = project_path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "project".to_string());

    for entry in WalkDir::new(&project_path).into_iter().filter_map(|e| e.ok()) {
        let path = entry.path();
        let relative = path
            .strip_prefix(&project_path)
            .map_err(|e| e.to_string())?;

        if relative.as_os_str().is_empty() {
            continue;
        }

        let rel_str = relative.to_string_lossy().to_string();
        let first_component = rel_str
            .split(['/', '\\'])
            .next()
            .unwrap_or("");

        if should_skip(first_component, skip) {
            continue;
        }

        // Use project name as root folder in the zip
        let zip_path = format!("{}/{}", base_name, rel_str.replace('\\', "/"));

        if path.is_dir() {
zip.add_directory(
    &zip_path,
    SimpleFileOptions::default()
        .unix_permissions(0o755),
)
            .map_err(|e| e.to_string())?;
        } else {
            zip.start_file(&zip_path, options.clone())
                .map_err(|e| e.to_string())?;
            let mut f = fs::File::open(path).map_err(|e| e.to_string())?;
            std::io::copy(&mut f, &mut zip).map_err(|e| e.to_string())?;
        }
    }

    zip.finish().map_err(|e| e.to_string())?;

    Ok(save_path)
}