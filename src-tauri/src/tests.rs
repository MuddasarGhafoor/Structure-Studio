use crate::fsops::{
    apply_files, create_structure, ensure_inside, move_path, move_to_trash, resolve_file, undo,
    validate_name, FileChange, UndoOp,
};
use crate::storage::{generate_id, ProjectMeta, StructureEntry};
use crate::health::{self, IssueKind};
use crate::{commands, tree};
use std::fs;
use std::path::{Path, PathBuf};

struct TempDir(PathBuf);

impl TempDir {
    fn new(label: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("structure-studio-{}-{}", label, generate_id()));
        fs::create_dir_all(&dir).unwrap();
        TempDir(dir)
    }
    fn file(&self, path: &str, content: &str) -> PathBuf {
        let full = self.0.join(path);
        fs::create_dir_all(full.parent().unwrap()).unwrap();
        fs::write(&full, content).unwrap();
        full
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn project(root: &Path, skip: &[&str], use_gitignore: bool) -> ProjectMeta {
    ProjectMeta {
        id: "test".into(),
        name: "test".into(),
        path: root.to_string_lossy().to_string(),
        is_imported: true,
        skip_patterns: skip.iter().map(|s| s.to_string()).collect(),
        use_gitignore,
        created_at: "0".into(),
    }
}

fn paths(project: &ProjectMeta) -> Vec<String> {
    tree::relative_entries(&tree::build_tree(project).unwrap())
        .into_iter()
        .map(|e| e.path)
        .collect()
}

fn entry(path: &str, is_dir: bool) -> StructureEntry {
    StructureEntry { path: path.into(), is_dir, content: None }
}

#[test]
fn skip_patterns_apply_at_every_depth() {
    let dir = TempDir::new("skip");
    dir.file("node_modules/a.js", "");
    dir.file("packages/app/node_modules/b.js", "");
    dir.file("packages/app/main.js", "");
    dir.file("debug.log", "");
    assert_eq!(
        paths(&project(&dir.0, &["node_modules", "*.log"], false)),
        ["packages", "packages/app", "packages/app/main.js"]
    );
}

#[test]
fn gitignore_is_followed_only_when_enabled() {
    let dir = TempDir::new("gitignore");
    dir.file(".gitignore", "/build\n*.tmp\n");
    dir.file("build/out.js", "");
    dir.file("src/.gitignore", "!keep.tmp\n");
    dir.file("src/keep.tmp", "");
    dir.file("src/drop.tmp", "");
    assert_eq!(
        paths(&project(&dir.0, &[], true)),
        ["src", "src/.gitignore", "src/keep.tmp", ".gitignore"]
    );
    assert!(paths(&project(&dir.0, &[], false)).contains(&"build/out.js".to_string()));
}

#[test]
fn previews_have_the_expected_format() {
    let dir = TempDir::new("preview");
    dir.file("src/main.js", "");
    dir.file("README.md", "");
    let tree = tree::build_tree(&project(&dir.0, &[], false)).unwrap();
    let root = &tree.name;
    assert_eq!(
        tree::ascii_tree(&tree),
        format!("📁 {root}/\n├── 📁 src\n│   └── 📄 main.js\n└── 📄 README.md\n")
    );
    assert_eq!(
        tree::flat_paths(&tree),
        [
            format!("{root}/"),
            format!("{root}/src/"),
            format!("{root}/src/main.js"),
            format!("{root}/README.md")
        ]
    );
}

#[test]
fn names_are_validated() {
    for ok in ["index.js", ".env", "[slug]", "(group)", "@slot", "COM10", "my file.txt"] {
        assert!(validate_name(ok).is_ok(), "{ok}");
    }
    for bad in ["", "..", "a/b", "a\\b", "a?", "con", "NUL.txt", "COM1", "ends."] {
        assert!(validate_name(bad).is_err(), "{bad}");
    }
}

#[test]
fn paths_outside_the_project_are_refused() {
    let dir = TempDir::new("inside");
    let inner = dir.file("project/a.txt", "");
    let outer = dir.file("outside.txt", "");
    let root = dir.0.join("project");
    assert!(ensure_inside(&root, &inner, false).is_ok());
    assert!(ensure_inside(&root, &outer, false).is_err());
    assert!(ensure_inside(&root, &root.join("../outside.txt"), false).is_err());
    assert!(ensure_inside(&root, &root, false).is_err());
    assert!(ensure_inside(&root, &root, true).is_ok());
}

#[test]
fn move_never_overwrites() {
    let dir = TempDir::new("move");
    let a = dir.file("a.txt", "a");
    let b = dir.file("b.txt", "b");
    assert!(move_path(&a, &b).is_err());
    assert_eq!(fs::read_to_string(&b).unwrap(), "b");
    move_path(&a, &dir.0.join("A.txt")).unwrap();
    assert!(fs::read_dir(&dir.0).unwrap().any(|e| e.unwrap().file_name() == "A.txt"));
}

#[test]
fn structure_keeps_existing_files_and_reports_new_roots() {
    let dir = TempDir::new("structure");
    let existing = dir.file("src/main.js", "keep me");
    let result = create_structure(
        &dir.0,
        &[
            entry("src", true),
            entry("src/main.js", false),
            entry("src/ui/button.js", false),
            entry("src/ui/card.js", false),
            entry("docs/", true),
        ],
    )
    .unwrap();
    assert_eq!(fs::read_to_string(existing).unwrap(), "keep me");
    assert_eq!(result.roots, [dir.0.join("src").join("ui"), dir.0.join("docs")]);
    assert_eq!((result.count, result.skipped), (4, 1));
}

#[test]
fn a_bad_name_creates_nothing() {
    let dir = TempDir::new("bad");
    assert!(create_structure(&dir.0, &[entry("ok.txt", false), entry("../evil.txt", false)]).is_err());
    assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 0);
}

#[test]
fn zip_uses_the_same_filters() {
    let dir = TempDir::new("zip");
    dir.file("app/src/main.js", "hello");
    dir.file("app/src/node_modules/x.js", "");
    let tree = tree::build_tree(&project(&dir.0.join("app"), &["node_modules"], false)).unwrap();
    let output = dir.0.join("out.zip");
    commands::write_zip(&tree, &output).unwrap();
    let mut zip = zip::ZipArchive::new(fs::File::open(&output).unwrap()).unwrap();
    let names: Vec<String> = (0..zip.len()).map(|i| zip.by_index(i).unwrap().name().to_string()).collect();
    assert_eq!(names, ["app/src/", "app/src/main.js"]);
}

#[test]
fn health_check_reports_problems_without_showing_secrets() {
    let dir = TempDir::new("health");
    // Built at run time so that scanners do not flag this file
    let token = format!("{}_{}", "ghp", "a1B2c3D4e5".repeat(4));
    dir.file("src/config.js", &format!("// setup\nconst t = '{token}';\n"));
    dir.file(".env", "KEY=1");
    dir.file(".env.example", "KEY=");
    dir.file("src/db.js", "postgres://user:${PASSWORD}@localhost/db");
    fs::create_dir(dir.0.join("empty")).unwrap();
    let big = fs::File::create(dir.0.join("video.mp4")).unwrap();
    big.set_len(20 * 1024 * 1024).unwrap();

    let found = |issues: &[health::Issue]| -> Vec<(IssueKind, String)> {
        let name = |p: &Option<String>| {
            p.as_ref()
                .map(|p| Path::new(p).file_name().unwrap().to_string_lossy().to_string())
                .unwrap_or_default()
        };
        issues.iter().map(|i| (i.kind, name(&i.path))).collect()
    };
    let issues = health::check(&project(&dir.0, &[], false)).unwrap();
    assert_eq!(
        found(&issues),
        [
            (IssueKind::EmptyFolder, "empty".to_string()),
            (IssueKind::Secret, "config.js".to_string()),
            (IssueKind::Secret, ".env".to_string()),
            (IssueKind::LargeFile, "video.mp4".to_string()),
            (IssueKind::MissingReadme, String::new()),
            (IssueKind::MissingGitignore, String::new()),
        ]
    );
    assert_eq!(issues[1].detail, "Line 2 looks like a GitHub token.");
    assert!(issues.iter().all(|i| !i.detail.contains(&token)));

    // Files git ignores are fine
    dir.file(".gitignore", ".env\n*.mp4\n");
    dir.file("README.md", "# Hi");
    let issues = health::check(&project(&dir.0, &[], false)).unwrap();
    assert_eq!(
        found(&issues),
        [(IssueKind::EmptyFolder, "empty".to_string()), (IssueKind::Secret, "config.js".to_string())]
    );
}

fn change(path: &str, content: &str, expected: Option<&str>) -> FileChange {
    FileChange { path: path.into(), content: content.into(), expected: expected.map(String::from) }
}

#[test]
fn ai_changes_stay_inside_the_project() {
    let dir = TempDir::new("resolve");
    dir.file("src/main.js", "");
    fs::create_dir(dir.0.join(".git")).unwrap();
    assert!(resolve_file(&dir.0, "src/main.js").is_ok());
    assert!(resolve_file(&dir.0, "new/folder/file.js").is_ok());
    for bad in ["../x.js", "src/../../x.js", "C:/x.js", "/x.js", "", "src", ".git/hooks/pre-commit", ".GIT/config", "a.js:stream"] {
        assert!(resolve_file(&dir.0, bad).is_err(), "{bad}");
    }
}

#[test]
fn ai_changes_are_all_or_nothing() {
    let dir = TempDir::new("apply");
    let a = dir.file("a.js", "old a");
    let b = dir.file("b.js", "edited meanwhile");
    let result = apply_files(&dir.0, &[change("a.js", "new a", Some("old a")), change("b.js", "new b", Some("old b"))]);
    assert!(result.unwrap_err().contains("b.js was changed"));
    // A file that appeared after the review is not overwritten either
    assert!(apply_files(&dir.0, &[change("a.js", "new a", None)]).is_err());
    // Fails while writing, because "new.js" is a file and not a folder by then
    let half = [change("a.js", "new a", Some("old a")), change("new.js", "x", None), change("new.js/y.js", "y", None)];
    assert!(apply_files(&dir.0, &half).unwrap_err().contains("Nothing was applied"));
    assert_eq!(fs::read_to_string(&a).unwrap(), "old a");
    assert_eq!(fs::read_to_string(&b).unwrap(), "edited meanwhile");
    assert!(!dir.0.join("new.js").exists());
}

/// Uses the real Recycle Bin.
#[test]
fn ai_changes_can_be_undone() {
    let dir = TempDir::new("undo-apply");
    let a = dir.file("a.js", "old a");
    let b = dir.file("b.js", "old b");
    let op = apply_files(
        &dir.0,
        &[
            change("a.js", "new a", Some("old a")),
            change("b.js", "new b", Some("old b")),
            change("src/ui/new.js", "hi", None),
            change("src/other.js", "hi", None),
        ],
    )
    .unwrap();
    assert_eq!(fs::read_to_string(&a).unwrap(), "new a");
    assert_eq!(fs::read_to_string(dir.0.join("src/ui/new.js")).unwrap(), "hi");
    fs::write(&b, "edited later").unwrap();
    undo(&op).unwrap();
    assert_eq!(fs::read_to_string(&a).unwrap(), "old a");
    assert_eq!(fs::read_to_string(&b).unwrap(), "old b");
    assert!(!dir.0.join("src").exists());
}

/// Uses the real Recycle Bin and restores what it deletes.
#[test]
fn deleted_items_can_be_restored() {
    let dir = TempDir::new("trash");
    let file = dir.file("folder/note.txt", "important");
    let folder = file.parent().unwrap().to_path_buf();

    move_to_trash(&file).unwrap();
    assert!(!file.exists());
    undo(&UndoOp::Deleted(file.clone())).unwrap();
    assert_eq!(fs::read_to_string(&file).unwrap(), "important");

    // The recorded path can use other separators than Windows reports
    #[cfg(windows)]
    {
        move_to_trash(&file).unwrap();
        let mixed = PathBuf::from(file.to_string_lossy().replace('\\', "/"));
        undo(&UndoOp::Deleted(mixed)).unwrap();
        assert!(file.exists());
    }

    move_to_trash(&folder).unwrap();
    assert!(!folder.exists());
    undo(&UndoOp::Deleted(folder)).unwrap();
    assert_eq!(fs::read_to_string(&file).unwrap(), "important");
}
