use crate::fsops::{
    apply_files, create_structure, ensure_inside, move_path, move_to_trash, resolve_file, undo,
    validate_name, FileChange, UndoOp,
};
use crate::storage::{generate_id, ProjectMeta, StructureEntry};
use crate::health::{self, IssueKind};
use crate::{commands, git, secrets, tree, watch};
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
        selections: Vec::new(),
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

#[test]
fn passwords_with_special_characters_are_hidden() {
    let hidden = |name: &str, text: &str| {
        let (hidden, _) = secrets::hide(name, text);
        assert_eq!(secrets::restore(name, text, &hidden), (text.to_string(), 0));
        hidden
    };
    for password in ["Blue$Horse77", "Blue{Horse}77", "<Blue>Horse77", "Blue#Horse77", "$ecret-Horse7", "Blue\\\"Horse77"] {
        assert_eq!(hidden("a.js", &format!("password = \"{password}\"")), "password = \"HIDDEN_SECRET_1\"");
    }
    assert_eq!(hidden("a.js", "password: \"it's-Horse77\""), "password: \"HIDDEN_SECRET_1\"");
    assert_eq!(hidden("a.js", "password: `Blue$Horse77`"), "password: `HIDDEN_SECRET_1`");
    assert_eq!(hidden("a.js", "postgres://me:Blue$Horse77@host/db"), "postgres://me:HIDDEN_SECRET_1@host/db");
    assert_eq!(hidden("a.yml", "password: Blue$Horse#77 # live\n"), "password: HIDDEN_SECRET_1 # live\n");
    assert_eq!(hidden(".env", "A=\"it's\"\r\nB=x'y\r\nC='a\"b'\r\nD=\"open\r\nE=\"\"\r\n"),
        "A=\"HIDDEN_SECRET_1\"\r\nB=HIDDEN_SECRET_2\r\nC='HIDDEN_SECRET_3'\r\nD=HIDDEN_SECRET_4\r\nE=\"\"\r\n");
    // These name a value that is somewhere else
    for text in ["password = \"${DB_PASSWORD_1}\"", "token: \"<your-token-1>\"", "secret = \"$SECRET_KEY_1\"", "api_key: \"{{ key1 }}\"",
        "secret: \"{{secret1}}\"", "postgres://me:${PASS}@host", "postgres://{user}:{password1}@host", "mysql://me:$PASSWORD@host"] {
        assert_eq!(secrets::hide("a.js", text).1, 0, "{text}");
    }
}

#[test]
fn secrets_are_hidden_and_put_back() {
    let key = format!("ghp_{}", "a1B2".repeat(9));
    let code = format!(
        "const token = \"{key}\";\nconst again = '{key}';\nconst db = \"postgres://me:hunter22@host/db\";\nconst password = \"Sup3rSecret\";\nconst tokenName = \"access_token\";\n"
    );
    let (hidden, count) = secrets::hide("config.js", &code);
    assert_eq!(count, 3);
    assert_eq!(
        hidden,
        "const token = \"HIDDEN_SECRET_1\";\nconst again = 'HIDDEN_SECRET_1';\nconst db = \"postgres://me:HIDDEN_SECRET_2@host/db\";\nconst password = \"HIDDEN_SECRET_3\";\nconst tokenName = \"access_token\";\n"
    );
    assert_eq!(secrets::restore("config.js", &code, &hidden), (code.clone(), 0));

    // An AI reply that adds a line and one placeholder that never existed
    let reply = format!("// new\n{hidden}HIDDEN_SECRET_9");
    let (restored, unknown) = secrets::restore("config.js", &code, &reply);
    assert_eq!((restored, unknown), (format!("// new\n{code}HIDDEN_SECRET_9"), 1));
    assert_eq!(secrets::restore("new.js", "", "HIDDEN_SECRET_1").1, 1);
}

#[test]
fn whole_private_files_are_hidden() {
    let env = "# Database\nDB_USER=me\r\nexport DB_PASS=\"a b\"\nEMPTY=\nURL=https://x.test/?a=1\n";
    let (hidden, count) = secrets::hide(".env", env);
    assert_eq!(count, 3);
    assert_eq!(
        hidden,
        "# Database\nDB_USER=HIDDEN_SECRET_1\r\nexport DB_PASS=\"HIDDEN_SECRET_2\"\nEMPTY=\nURL=HIDDEN_SECRET_3\n"
    );
    assert_eq!(secrets::restore(".env", env, &hidden).0, env);
    // The same text in an ordinary file holds no secrets
    assert_eq!(secrets::hide("notes.txt", env).1, 0);

    let yaml = "db:\n  password: Hunter22x\n  token: ${TOKEN_1}\r\n  api_key: abcd12345\r\n";
    assert_eq!(
        secrets::hide("config.yml", yaml).0,
        "db:\n  password: HIDDEN_SECRET_1\n  token: ${TOKEN_1}\r\n  api_key: HIDDEN_SECRET_2\r\n"
    );

    let pem = "x\n-----BEGIN RSA PRIVATE KEY-----\nMIIE\nabc\n-----END RSA PRIVATE KEY-----\ny\n";
    assert_eq!(secrets::hide("key.pem", pem).0, "x\nHIDDEN_SECRET_1\ny\n");
}

#[test]
fn changed_files_come_from_git() {
    let dir = TempDir::new("git");
    dir.file(".gitignore", "*.log\n");
    let same = dir.file("app/same.js", "1");
    dir.file("app/edited.js", "1");
    let gone = dir.file("app/gone.js", "1");
    dir.file("outside.js", "1");
    let app = dir.0.join("app");
    let git = |args: &[&str]| {
        let done = std::process::Command::new("git")
            .args(["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false"])
            .args(args)
            .current_dir(&dir.0)
            .output()
            .unwrap();
        assert!(done.status.success(), "{args:?}");
    };
    git(&["init", "-q"]);
    assert_eq!(git::changed_files(&app).unwrap(), ["edited.js", "gone.js", "same.js"]);
    git(&["add", "-A"]);
    assert_eq!(git::changed_files(&app).unwrap(), ["edited.js", "gone.js", "same.js"]);
    git(&["commit", "-qm", "first"]);
    assert!(git::changed_files(&app).unwrap().is_empty());

    dir.file("app/edited.js", "2");
    dir.file("app/ui/né w.js", "1");
    dir.file("app/debug.log", "1");
    dir.file("outside.js", "2");
    fs::remove_file(gone).unwrap();
    assert!(same.exists());
    // Paths are relative to the project, which can be a folder inside the repository
    assert_eq!(git::changed_files(&app).unwrap(), ["edited.js", "ui/né w.js"]);
}

#[test]
fn visible_changes_are_reported_once() {
    use std::sync::mpsc::channel;
    use std::time::Duration;
    let dir = TempDir::new("watch");
    dir.file("app/.gitignore", "build/\n");
    dir.file("app/build/a.js", "");
    dir.file("app/node_modules/a.js", "");
    dir.file("app/.git/index", "");
    dir.file("app/src/a.js", "");
    let app = dir.0.join("app");
    let (sender, receiver) = channel();
    let watcher = watch::start(&project(&app, &["node_modules"], true), move || sender.send(()).unwrap()).unwrap();
    let wait = |ms| receiver.recv_timeout(Duration::from_millis(ms)).is_ok();
    // Events from before the start can still arrive
    while wait(800) {}

    dir.file("app/build/b.js", "1");
    dir.file("app/node_modules/x/b.js", "1");
    dir.file("app/.git/index", "1");
    assert!(!wait(1200), "hidden files");
    for i in 0..20 {
        dir.file(&format!("app/src/new/{i}.js"), "1");
    }
    assert!(wait(3000));
    assert!(!wait(1200), "reported twice");
    fs::remove_file(app.join("src/a.js")).unwrap();
    assert!(wait(3000));

    // Watching does not stop the folder from being renamed or deleted
    fs::rename(&app, dir.0.join("renamed")).unwrap();
    move_to_trash(&dir.0.join("renamed")).unwrap();
    drop(watcher);
}
