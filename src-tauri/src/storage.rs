use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ProjectMeta {
    pub id: String,
    pub name: String,
    pub path: String,
    pub is_imported: bool,
    pub skip_patterns: Vec<String>,
    #[serde(default)]
    pub use_gitignore: bool,
    pub created_at: String,
    #[serde(default)]
    pub selections: Vec<Selection>,
}

/// A named set of files for the AI export. Paths are relative to the project, and
/// one that ends with "/" stands for everything inside that folder.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Selection {
    pub name: String,
    pub paths: Vec<String>,
}

#[derive(Serialize, Deserialize, Default)]
pub struct AppMeta {
    pub projects: Vec<ProjectMeta>,
}

/// One file or folder, with a path relative to the project root ("src/main.js").
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct StructureEntry {
    pub path: String,
    pub is_dir: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Template {
    pub id: String,
    pub name: String,
    pub created_at: String,
    pub entries: Vec<StructureEntry>,
}

/// STRUCTURE_STUDIO_HOME lets tests run without touching the real project list.
pub fn app_dir() -> PathBuf {
    if let Some(dir) = std::env::var_os("STRUCTURE_STUDIO_HOME") {
        return PathBuf::from(dir);
    }
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".structure-studio")
}

pub fn projects_dir() -> PathBuf {
    app_dir().join("projects")
}

fn read_json<T: DeserializeOwned + Default>(path: &Path) -> Result<T, String> {
    if !path.exists() {
        return Ok(T::default());
    }
    let content = fs::read_to_string(path).map_err(|e| e.to_string())?;
    // Report a damaged file instead of silently replacing it with an empty one
    serde_json::from_str(&content).map_err(|e| format!("Could not read {}: {}", path.display(), e))
}

fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    fs::create_dir_all(app_dir()).map_err(|e| e.to_string())?;
    let content = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    let temp = path.with_extension("json.tmp");
    fs::write(&temp, content).map_err(|e| e.to_string())?;
    fs::rename(&temp, path).map_err(|e| e.to_string())
}

pub fn read_metadata() -> Result<AppMeta, String> {
    read_json(&app_dir().join("metadata.json"))
}

pub fn save_metadata(meta: &AppMeta) -> Result<(), String> {
    write_json(&app_dir().join("metadata.json"), meta)
}

pub fn read_templates() -> Result<Vec<Template>, String> {
    read_json(&app_dir().join("templates.json"))
}

pub fn save_templates(templates: &Vec<Template>) -> Result<(), String> {
    write_json(&app_dir().join("templates.json"), templates)
}

pub fn find_project(project_id: &str) -> Result<ProjectMeta, String> {
    let project = read_metadata()?
        .projects
        .into_iter()
        .find(|p| p.id == project_id)
        .ok_or("Project not found")?;
    if !Path::new(&project.path).is_dir() {
        return Err(format!("Project folder does not exist: {}", project.path));
    }
    Ok(project)
}

fn since_epoch() -> std::time::Duration {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
}

pub fn generate_id() -> String {
    format!("{:x}", since_epoch().as_nanos())
}

pub fn now_secs() -> String {
    since_epoch().as_secs().to_string()
}
