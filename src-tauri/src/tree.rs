use crate::storage::{ProjectMeta, StructureEntry};
use ignore::gitignore::{Gitignore, GitignoreBuilder};
use ignore::Match;
use serde::Serialize;
use std::fs;
use std::path::Path;

#[derive(Serialize, Clone, Debug)]
pub struct TreeNode {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
    pub children: Vec<TreeNode>,
}

/// Decides which entries are hidden. Skip patterns use .gitignore syntax and
/// apply at every depth, so "node_modules" also matches nested ones.
struct Filter {
    skip: Gitignore,
    use_gitignore: bool,
    gitignores: Vec<Gitignore>,
}

impl Filter {
    fn new(root: &Path, skip_patterns: &[String], use_gitignore: bool) -> Self {
        let mut builder = GitignoreBuilder::new(root);
        for pattern in skip_patterns {
            // An invalid pattern is ignored rather than hiding the whole tree
            let _ = builder.add_line(None, pattern);
        }
        Filter {
            skip: builder.build().unwrap_or_else(|_| Gitignore::empty()),
            use_gitignore,
            gitignores: Vec::new(),
        }
    }

    fn hides(&self, path: &Path, name: &str, is_dir: bool) -> bool {
        if self.skip.matched(path, is_dir).is_ignore() {
            return true;
        }
        if !self.use_gitignore {
            return false;
        }
        if is_dir && name == ".git" {
            return true;
        }
        // The closest .gitignore wins
        for rules in self.gitignores.iter().rev() {
            match rules.matched(path, is_dir) {
                Match::Ignore(_) => return true,
                Match::Whitelist(_) => return false,
                Match::None => {}
            }
        }
        false
    }
}

/// A quick version of the filter for single paths. It knows the project's own patterns
/// and the top .gitignore, which is where folders with many changes are listed.
pub struct Rules(Vec<Gitignore>);

impl Rules {
    pub fn new(project: &ProjectMeta) -> Self {
        let root = Path::new(&project.path);
        let mut rules = vec![Filter::new(root, &project.skip_patterns, false).skip];
        if project.use_gitignore {
            rules.push(Gitignore::new(root.join(".gitignore")).0);
        }
        Rules(rules)
    }

    /// `relative` is a path inside the project.
    pub fn hide(&self, relative: &Path, is_dir: bool) -> bool {
        relative.components().any(|part| part.as_os_str() == ".git")
            || self.0.iter().any(|r| r.matched_path_or_any_parents(relative, is_dir).is_ignore())
    }
}

fn read_children(dir: &Path, filter: &mut Filter) -> Result<Vec<TreeNode>, String> {
    let mut entries: Vec<(bool, String, fs::DirEntry)> = fs::read_dir(dir)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let file_type = e.file_type().ok()?;
            // Symlinks and special files are left out
            (file_type.is_dir() || file_type.is_file())
                .then(|| (file_type.is_dir(), e.file_name().to_string_lossy().to_string(), e))
        })
        .collect();

    // Folders first, then files, both alphabetically
    entries.sort_by_cached_key(|(is_dir, name, _)| (!is_dir, name.to_lowercase()));

    let ignore_file = dir.join(".gitignore");
    let has_rules = filter.use_gitignore && ignore_file.is_file();
    if has_rules {
        filter.gitignores.push(Gitignore::new(&ignore_file).0);
    }

    let mut children = Vec::new();
    for (is_dir, name, entry) in entries {
        let path = entry.path();
        if filter.hides(&path, &name, is_dir) {
            continue;
        }
        children.push(TreeNode {
            name,
            path: path.to_string_lossy().to_string(),
            is_dir,
            size: if is_dir { 0 } else { entry.metadata().map(|m| m.len()).unwrap_or(0) },
            // A folder we are not allowed to read shows up empty
            children: if is_dir { read_children(&path, filter).unwrap_or_default() } else { vec![] },
        });
    }

    if has_rules {
        filter.gitignores.pop();
    }
    Ok(children)
}

pub fn build_tree(project: &ProjectMeta) -> Result<TreeNode, String> {
    let root = Path::new(&project.path);
    let mut filter = Filter::new(root, &project.skip_patterns, project.use_gitignore);
    Ok(TreeNode {
        name: root
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| project.name.clone()),
        path: project.path.clone(),
        is_dir: true,
        size: 0,
        children: read_children(root, &mut filter)?,
    })
}

pub fn ascii_tree(root: &TreeNode) -> String {
    fn add(nodes: &[TreeNode], prefix: &str, out: &mut String) {
        for (i, node) in nodes.iter().enumerate() {
            let last = i + 1 == nodes.len();
            let icon = if node.is_dir { "📁" } else { "📄" };
            let connector = if last { "└── " } else { "├── " };
            out.push_str(&format!("{prefix}{connector}{icon} {}\n", node.name));
            let next = format!("{prefix}{}", if last { "    " } else { "│   " });
            add(&node.children, &next, out);
        }
    }
    let mut out = format!("📁 {}/\n", root.name);
    add(&root.children, "", &mut out);
    out
}

pub fn flat_paths(root: &TreeNode) -> Vec<String> {
    let mut paths = vec![format!("{}/", root.name)];
    paths.extend(relative_entries(root).into_iter().map(|e| {
        format!("{}/{}{}", root.name, e.path, if e.is_dir { "/" } else { "" })
    }));
    paths
}

/// Every entry below the root, parents before children, with "/" separators.
pub fn relative_entries(root: &TreeNode) -> Vec<StructureEntry> {
    fn add(nodes: &[TreeNode], base: &str, out: &mut Vec<StructureEntry>) {
        for node in nodes {
            let path = format!("{base}{}", node.name);
            out.push(StructureEntry { path: path.clone(), is_dir: node.is_dir, content: None });
            add(&node.children, &format!("{path}/"), out);
        }
    }
    let mut out = Vec::new();
    add(&root.children, "", &mut out);
    out
}
