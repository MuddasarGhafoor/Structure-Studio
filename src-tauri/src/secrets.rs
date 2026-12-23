use crate::health::is_secret_file;
use regex::Regex;
use std::ops::Range;
use std::sync::OnceLock;

/// Stands for a hidden value in exports, followed by its number in the file
const PLACEHOLDER: &str = "HIDDEN_SECRET_";

const PASSWORD: &str = "a password or key";
const DATABASE: &str = "a database password";

#[derive(Debug, PartialEq)]
pub struct Found {
    pub range: Range<usize>,
    pub kind: &'static str,
}

/// The part to hide is the group "s", "t" or "u", or the whole match without one.
fn patterns() -> &'static [(&'static str, Regex)] {
    static PATTERNS: OnceLock<Vec<(&'static str, Regex)>> = OnceLock::new();
    PATTERNS.get_or_init(|| {
        [
            (
                "a private key",
                r"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----(?s:.*?)(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----|\z)",
            ),
            ("an AWS access key", r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b"),
            ("a GitHub token", r"\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})"),
            ("a GitLab token", r"\bglpat-[0-9A-Za-z_-]{20,}"),
            ("a Google API key", r"\bAIza[0-9A-Za-z_-]{35}"),
            ("a Slack token", r"\bxox[abprs]-[0-9A-Za-z-]{20,}"),
            ("a Stripe key", r"\b(?:[sr]k_(?:live|test)|whsec)_[0-9A-Za-z]{20,}"),
            ("an AI service key", r"\bsk-(?:ant-|proj-)?[0-9A-Za-z_-]{32,}"),
            ("an npm token", r"\bnpm_[0-9A-Za-z]{36}"),
            ("a login token", r"\beyJ[0-9A-Za-z_-]{10,}\.eyJ[0-9A-Za-z_-]{10,}\.[0-9A-Za-z_-]{10,}"),
            (
                DATABASE,
                r"\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|amqps?)://[^\s:/@]*:(?P<s>[^\s@/]{4,})@",
            ),
            (
                PASSWORD,
                r#"(?i)(?:password|passwd|pwd|secret|token|api_?-?key|access_?-?key|private_?-?key)["']?\s*(?::|=|=>|:=)\s*(?:"(?P<s>(?:[^\s"\\]|\\\S){8,})"|'(?P<t>(?:[^\s'\\]|\\\S){8,})'|`(?P<u>[^\s`]{8,})`)"#,
            ),
        ]
        .into_iter()
        .map(|(kind, pattern)| (kind, Regex::new(pattern).expect("valid pattern")))
        .collect()
    })
}

/// Every value in files such as .env and .npmrc counts as a secret.
fn value_lines() -> &'static Regex {
    static LINES: OnceLock<Regex> = OnceLock::new();
    LINES.get_or_init(|| {
        Regex::new(r#"(?m)^[ \t]*(?:export[ \t]+)?[^\s#=][^\r\n=]*=[ \t]*(?:"(?P<s>(?:[^"\\\r\n]|\\.)+)"|'(?P<t>[^'\r\n]+)'|(?P<u>["']?[^\s"'#][^\r\n]*))"#)
            .expect("valid pattern")
    })
}

/// Settings files do not need quotes: "password: abc123"
fn setting_lines() -> &'static Regex {
    static LINES: OnceLock<Regex> = OnceLock::new();
    LINES.get_or_init(|| {
        Regex::new(
            r#"(?im)^[ \t-]*[\w.-]*(?:password|passwd|secret|token|api_?-?key|access_?-?key|private_?-?key)[ \t]*[:=][ \t]*(?P<s>[^\s"'#\[\]][^\s"'\[\]]{7,})[ \t]*(?:[ \t]#[^\r\n]*)?\r?$"#,
        )
        .expect("valid pattern")
    })
}

fn is_settings_file(name: &str) -> bool {
    let name = name.to_lowercase();
    [".yml", ".yaml", ".toml", ".ini", ".conf", ".cfg", ".properties"].iter().any(|s| name.ends_with(s))
}

/// "${DB_PASSWORD}", "<your-key>" and "$TOKEN" stand for a value that is somewhere else.
fn is_reference(value: &str) -> bool {
    static REFERENCE: OnceLock<Regex> = OnceLock::new();
    REFERENCE
        .get_or_init(|| {
            Regex::new(r"[$#]\{[^}]*\}|\$\([^)]*\)|\{\{.*\}\}|<%.*%>|^\$(?:[A-Za-z_]+|[A-Z_][A-Z0-9_]*)$|^\{[^{}]*\}$|^<[^<>]*>$")
                .expect("valid pattern")
        })
        .is_match(value)
}

/// Words such as "access_token" are names, not secrets.
fn looks_random(value: &str) -> bool {
    value.chars().any(|c| c.is_ascii_digit()) && value.chars().any(|c| c.is_ascii_alphabetic())
}

/// Finds keys and passwords, in the order they appear and without overlaps.
pub fn find(name: &str, text: &str) -> Vec<Found> {
    let mut all = Vec::new();
    let mut add = |kind, regex: &Regex| {
        for found in regex.captures_iter(text) {
            let part = ["s", "t", "u"].iter().find_map(|g| found.name(g)).or_else(|| found.get(0)).expect("a match");
            let certain = kind != PASSWORD && kind != DATABASE;
            if certain || (!is_reference(part.as_str()) && (kind == DATABASE || looks_random(part.as_str()))) {
                all.push(Found { range: part.range(), kind });
            }
        }
    };
    for (kind, regex) in patterns() {
        add(kind, regex);
    }
    if is_settings_file(name) {
        add(PASSWORD, setting_lines());
    }
    if is_secret_file(name) {
        add("a private value", value_lines());
    }
    // Overlapping matches become one, so that no part of a secret stays visible
    all.sort_by_key(|f| f.range.start);
    let mut merged: Vec<Found> = Vec::new();
    for found in all {
        match merged.last_mut() {
            Some(last) if found.range.start < last.range.end => {
                last.range.end = last.range.end.max(found.range.end);
            }
            _ => merged.push(found),
        }
    }
    merged
}

/// The different secrets of a file. A value that appears twice keeps one number.
fn values<'a>(text: &'a str, found: &[Found]) -> Vec<&'a str> {
    let mut values: Vec<&str> = Vec::new();
    for secret in found {
        let value = &text[secret.range.clone()];
        if !values.contains(&value) {
            values.push(value);
        }
    }
    values
}

/// Replaces secrets with HIDDEN_SECRET_1, HIDDEN_SECRET_2 and so on, and counts them.
pub fn hide(name: &str, text: &str) -> (String, usize) {
    let found = find(name, text);
    let values = values(text, &found);
    let mut out = String::with_capacity(text.len());
    let mut end = 0;
    for secret in &found {
        let number = values.iter().position(|v| *v == &text[secret.range.clone()]).unwrap_or(0) + 1;
        out.push_str(&text[end..secret.range.start]);
        out.push_str(&format!("{PLACEHOLDER}{number}"));
        end = secret.range.end;
    }
    out.push_str(&text[end..]);
    (out, values.len())
}

/// Puts the secrets of the current file back into a new version of it.
/// Returns the text and how many placeholders have no matching secret.
pub fn restore(name: &str, current: &str, new: &str) -> (String, usize) {
    static NUMBERED: OnceLock<Regex> = OnceLock::new();
    let numbered = NUMBERED
        .get_or_init(|| Regex::new(&format!(r"{PLACEHOLDER}(\d+)")).expect("valid pattern"));
    let found = find(name, current);
    let values = values(current, &found);
    let mut unknown = 0;
    let text = numbered.replace_all(new, |m: &regex::Captures| {
        match m[1].parse::<usize>().ok().and_then(|n| values.get(n.checked_sub(1)?)) {
            Some(value) => value.to_string(),
            None => {
                unknown += 1;
                m[0].to_string()
            }
        }
    });
    let text = text.into_owned();
    (text, unknown)
}
