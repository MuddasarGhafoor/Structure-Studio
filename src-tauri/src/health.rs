use crate::storage::ProjectMeta;
use crate::tree::{build_tree, TreeNode};
use regex::Regex;
use serde::Serialize;
use std::fs;
use std::path::Path;

/// GitHub warns above 50 MB and refuses files above 100 MB
const LARGE_FILE: u64 = 10 * 1024 * 1024;
const REFUSED_FILE: u64 = 100 * 1024 * 1024;
const MAX_SCANNED_FILE: u64 = 1024 * 1024;

#[derive(Serialize, Debug, PartialEq, Clone, Copy)]
#[serde(rename_all = "snake_case")]
pub enum IssueKind {
    Secret,
    LargeFile,
    EmptyFolder,
    MissingReadme,
    MissingGitignore,
}

#[derive(Serialize, Debug)]
pub struct Issue {
    pub kind: IssueKind,
    /// Full path of the file or folder, or None when something is missing
    pub path: Option<String>,
    /// Never contains the secret itself
    pub detail: String,
}

/// Files that normally hold passwords or keys.
pub fn is_secret_file(name: &str) -> bool {
    let name = name.to_lowercase();
    let env = name.starts_with(".env")
        && ![".example", ".sample", ".template"].iter().any(|s| name.ends_with(s));
    env || [".npmrc", "id_rsa", "id_ed25519"].contains(&name.as_str())
        || [".pem", ".key", ".pfx", ".p12", ".jks", ".keystore"].iter().any(|s| name.ends_with(s))
}

fn secret_patterns() -> Vec<(&'static str, Regex)> {
    [
        ("a private key", r"-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----"),
        ("an AWS access key", r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b"),
        ("a GitHub token", r"\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})"),
        ("a Google API key", r"\bAIza[0-9A-Za-z_-]{35}"),
        ("a Slack token", r"\bxox[abprs]-[0-9A-Za-z-]{20,}"),
        ("a Stripe live key", r"\b[sr]k_live_[0-9A-Za-z]{20,}"),
        ("an AI service key", r"\bsk-(?:ant-|proj-)[0-9A-Za-z_-]{20,}"),
        (
            "a database password",
            r"\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis)://[^\s:/@]+:[^\s@/$<{]{4,}@",
        ),
    ]
    .into_iter()
    .map(|(name, pattern)| (name, Regex::new(pattern).expect("valid pattern")))
    .collect()
}

/// Checks what git would include: entries hidden by .gitignore or the project's
/// own filters are left out.
pub fn check(project: &ProjectMeta) -> Result<Vec<Issue>, String> {
    let filtered = ProjectMeta { use_gitignore: true, ..project.clone() };
    let tree = build_tree(&filtered)?;
    let mut issues = Vec::new();
    scan(&tree, &secret_patterns(), &mut issues);

    let root = Path::new(&project.path);
    let has_readme = fs::read_dir(root)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
        .any(|e| e.file_name().to_string_lossy().to_lowercase().starts_with("readme"));
    if !has_readme {
        issues.push(Issue {
            kind: IssueKind::MissingReadme,
            path: None,
            detail: "A README tells people what the project is and how to run it.".into(),
        });
    }
    if !root.join(".gitignore").is_file() {
        issues.push(Issue {
            kind: IssueKind::MissingGitignore,
            path: None,
            detail: "Without a .gitignore, dependencies and .env files can end up in the repository.".into(),
        });
    }
    Ok(issues)
}

fn scan(folder: &TreeNode, patterns: &[(&str, Regex)], issues: &mut Vec<Issue>) {
    for node in &folder.children {
        let mut report = |kind, detail: String| {
            issues.push(Issue { kind, path: Some(node.path.clone()), detail })
        };
        if node.is_dir {
            // Folders with only hidden files are not empty
            let empty = fs::read_dir(&node.path).is_ok_and(|mut entries| entries.next().is_none());
            if empty {
                report(IssueKind::EmptyFolder, "Git does not keep empty folders.".into());
            }
            scan(node, patterns, issues);
            continue;
        }

        if node.size >= LARGE_FILE {
            let size = node.size as f64 / 1024.0 / 1024.0;
            let note = if node.size > REFUSED_FILE { ", which GitHub refuses" } else { "" };
            report(IssueKind::LargeFile, format!("{:.0} MB{}", size, note));
        }
        if is_secret_file(&node.name) && node.size > 0 {
            report(IssueKind::Secret, "Files like this usually hold passwords or keys.".into());
        } else if node.size <= MAX_SCANNED_FILE {
            let Ok(text) = fs::read_to_string(&node.path) else { continue };
            for (name, pattern) in patterns {
                if let Some(found) = pattern.find(&text) {
                    let line = text[..found.start()].matches('\n').count() + 1;
                    report(IssueKind::Secret, format!("Line {} looks like {}.", line, name));
                }
            }
        }
    }
}
