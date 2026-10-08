//! GitHub, through the GitHub CLI (`gh`). Its login is the one the user (and
//! the agents' own `gh` calls) already have, kept in the OS keychain by `gh`;
//! Hitbox Factory never holds a GitHub token itself.
//!
//! Signing in runs `gh auth login --web` without a terminal: it prints a
//! one-time code and waits while the user enters it at github.com/login/device.
//! The UI shows the code; [`GithubChanged`] fires when `gh` finishes.

use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::AppHandle;
use tauri_specta::Event;

use crate::error::{AppError, AppResult};
use crate::git;

#[derive(Serialize, Type, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GithubStatus {
    /// `gh` was found.
    pub installed: bool,
    /// Who it's signed in as, if anyone.
    pub login: Option<String>,
}

/// A repository the signed-in account can clone.
#[derive(Serialize, Deserialize, Type, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GithubRepo {
    /// `owner/name`.
    pub full_name: String,
    pub description: String,
    pub private: bool,
    pub default_branch: Option<String>,
    pub url: String,
    /// ISO 8601.
    pub updated_at: String,
}

/// The device-flow code to enter at `url`.
#[derive(Serialize, Type, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GithubLogin {
    pub code: String,
    pub url: String,
}

/// Signing in (or out) finished; refetch the GitHub status.
#[derive(Serialize, Deserialize, Type, Clone, Debug, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct GithubChanged {
    /// Why signing in failed, if it did.
    pub error: Option<String>,
}

/// A project repository's `origin`, as the project settings show it.
#[derive(Serialize, Type, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RemoteInfo {
    /// `origin`'s URL; none means the repository is local only.
    pub url: Option<String>,
    /// `owner/name` when `origin` is on GitHub.
    pub github: Option<String>,
    /// Commits on the base branch that `origin` doesn't have (as of the last
    /// fetch or push). None when `origin` has no such branch yet.
    pub unpushed: Option<i32>,
}

// ------------------------------------------------------------------ running

/// A `gh` command: no console window, no prompts, no colour or update nags.
pub fn gh() -> Command {
    let mut cmd = Command::new(gh_path());
    cmd.env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .env("NO_COLOR", "1")
        .stdin(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// `gh` on PATH, else where its installer puts it: an app started from the
/// Start menu can have an older PATH than a fresh terminal.
fn gh_path() -> PathBuf {
    #[cfg(windows)]
    {
        let on_path = std::env::var_os("PATH")
            .map(|p| std::env::split_paths(&p).any(|d| d.join("gh.exe").is_file()))
            .unwrap_or(false);
        if !on_path {
            for base in [std::env::var_os("ProgramFiles"), std::env::var_os("LOCALAPPDATA").map(|l| Path::new(&l).join("Programs").into())]
                .into_iter()
                .flatten()
            {
                let exe = Path::new(&base).join("GitHub CLI").join("gh.exe");
                if exe.is_file() {
                    return exe;
                }
            }
        }
    }
    PathBuf::from("gh")
}

fn not_installed() -> AppError {
    AppError::Invalid("The GitHub CLI (gh) isn't installed. Get it from cli.github.com, then try again.".into())
}

fn run_gh(args: &[&str], dir: Option<&Path>) -> AppResult<String> {
    let mut cmd = gh();
    cmd.args(args);
    if let Some(dir) = dir {
        cmd.current_dir(dir);
    }
    let out = cmd.output().map_err(|e| if e.kind() == std::io::ErrorKind::NotFound { not_installed() } else { AppError::Io(e) })?;
    if !out.status.success() {
        return Err(AppError::Invalid(gh_error(&String::from_utf8_lossy(&out.stderr))));
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/// gh's stderr, as a message for people.
fn gh_error(stderr: &str) -> String {
    let text = stderr.trim();
    if text.contains("gh auth login") || text.contains("not logged into") {
        return "Sign in to GitHub first (Settings → GitHub).".into();
    }
    if text.is_empty() { "The GitHub CLI failed without saying why.".into() } else { text.to_string() }
}

// ------------------------------------------------------------------ account

pub fn status() -> AppResult<GithubStatus> {
    #[derive(Deserialize)]
    struct Hosts {
        hosts: std::collections::HashMap<String, Vec<HostAccount>>,
    }
    #[derive(Deserialize)]
    struct HostAccount {
        state: String,
        active: bool,
        login: String,
    }
    // Exits non-zero when signed out, but still prints the JSON.
    let out = match gh().args(["auth", "status", "--hostname", "github.com", "--json", "hosts"]).output() {
        Ok(out) => out,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(GithubStatus { installed: false, login: None }),
        Err(e) => return Err(e.into()),
    };
    let login = serde_json::from_slice::<Hosts>(&out.stdout).ok().and_then(|h| {
        h.hosts
            .get("github.com")?
            .iter()
            .find(|a| a.active && a.state == "success")
            .map(|a| a.login.clone())
    });
    Ok(GithubStatus { installed: true, login })
}

/// The sign-in in progress, so it can be cancelled or replaced; numbered, so
/// a replaced one's waiter can't pick up its successor.
static LOGIN: Mutex<Option<(u64, Child)>> = Mutex::new(None);
static LOGIN_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Start signing in: returns the one-time code once `gh` prints it. `gh` then
/// waits for the user in the background; [`GithubChanged`] says how it went.
pub fn login_start(app: &AppHandle) -> AppResult<GithubLogin> {
    cancel_login();
    let mut child = gh()
        .args(["auth", "login", "--web", "--hostname", "github.com", "--git-protocol", "https"])
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| if e.kind() == std::io::ErrorKind::NotFound { not_installed() } else { AppError::Io(e) })?;

    // gh writes the code and URL to stderr, then polls until the user is done.
    let stderr = child.stderr.take().expect("piped");
    let mut lines = BufReader::new(stderr).lines();
    let (mut code, mut url, mut said) = (None, None, Vec::new());
    for line in lines.by_ref() {
        let Ok(line) = line else { break };
        if let Some(c) = line.split("one-time code:").nth(1) {
            code = Some(c.trim().to_string());
        } else if let Some(u) = line.split_whitespace().find(|w| w.starts_with("https://")) {
            url = Some(u.to_string());
        } else {
            said.push(line);
        }
        if code.is_some() && url.is_some() {
            break;
        }
    }
    let Some(code) = code else {
        let _ = child.kill();
        let _ = child.wait();
        return Err(AppError::Invalid(gh_error(&said.join("\n"))));
    };
    let id = LOGIN_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    *LOGIN.lock().unwrap_or_else(|e| e.into_inner()) = Some((id, child));

    let app = app.clone();
    std::thread::spawn(move || {
        // Drain the rest so gh never blocks on a full pipe.
        let rest: Vec<String> = lines.map_while(Result::ok).collect();
        let finished = {
            let mut slot = LOGIN.lock().unwrap_or_else(|e| e.into_inner());
            if slot.as_ref().is_some_and(|(n, _)| *n == id) { slot.take() } else { None }
        };
        let Some((_, mut child)) = finished else { return }; // cancelled or replaced
        let ok = child.wait().map(|s| s.success()).unwrap_or(false);
        let error = if ok {
            // Let plain `git` (pushes, the agents' own fetches) use the same login.
            let _ = run_gh(&["auth", "setup-git", "--hostname", "github.com"], None);
            None
        } else {
            Some(gh_error(&rest.join("\n")))
        };
        let _ = GithubChanged { error }.emit(&app);
    });
    Ok(GithubLogin { code, url: url.unwrap_or_else(|| "https://github.com/login/device".into()) })
}

pub fn cancel_login() {
    if let Some((_, mut child)) = LOGIN.lock().unwrap_or_else(|e| e.into_inner()).take() {
        let _ = child.kill();
        let _ = child.wait();
    }
}

pub fn logout() -> AppResult<()> {
    cancel_login();
    run_gh(&["auth", "logout", "--hostname", "github.com"], None).map(|_| ())
}

// ------------------------------------------------------------- repositories

/// The account's repositories (its own and its organisations'), most recently
/// updated first.
pub fn list_repos() -> AppResult<Vec<GithubRepo>> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Raw {
        name_with_owner: String,
        description: Option<String>,
        is_private: bool,
        default_branch_ref: Option<Branch>,
        url: String,
        updated_at: String,
    }
    #[derive(Deserialize)]
    struct Branch {
        name: String,
    }
    let fields = "nameWithOwner,description,isPrivate,defaultBranchRef,url,updatedAt";
    let mut owners = vec![String::new()]; // "" = the account itself
    if let Ok(orgs) = run_gh(&["api", "user/orgs", "--jq", ".[].login"], None) {
        owners.extend(orgs.lines().map(str::to_string).filter(|o| !o.is_empty()));
    }
    let mut repos = Vec::new();
    for owner in owners {
        let mut args = vec!["repo", "list"];
        if !owner.is_empty() {
            args.push(&owner);
        }
        args.extend(["--limit", "300", "--json", fields]);
        let raw: Vec<Raw> = serde_json::from_str(&run_gh(&args, None)?)?;
        repos.extend(raw.into_iter().map(|r| GithubRepo {
            full_name: r.name_with_owner,
            description: r.description.unwrap_or_default(),
            private: r.is_private,
            default_branch: r.default_branch_ref.map(|b| b.name),
            url: r.url,
            updated_at: r.updated_at,
        }));
    }
    repos.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    Ok(repos)
}

/// `owner/name` from what people paste: `owner/name`, an https URL, or an
/// SSH remote. None for anything else.
pub fn parse_repo(input: &str) -> Option<String> {
    let s = input.trim().trim_end_matches('/');
    let s = s.strip_suffix(".git").unwrap_or(s);
    let path = if let Some(rest) = s.strip_prefix("git@github.com:") {
        rest
    } else if let Some(i) = s.find("github.com/") {
        &s[i + "github.com/".len()..]
    } else if s.contains("://") || s.contains('@') {
        return None;
    } else {
        s
    };
    let mut parts = path.split('/');
    let (owner, name) = (parts.next()?, parts.next()?);
    let ok = |p: &str| !p.is_empty() && p.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c));
    (ok(owner) && ok(name)).then(|| format!("{owner}/{name}"))
}

/// Clone `repo` (`owner/name` or a GitHub URL) into a new folder named after
/// it inside `parent`. Returns the clone's path.
pub fn clone(repo: &str, parent: &str) -> AppResult<String> {
    let full = parse_repo(repo).ok_or_else(|| AppError::Invalid("That isn't a GitHub repository. Use owner/name or its URL.".into()))?;
    let parent = Path::new(parent.trim());
    if !parent.is_dir() {
        return Err(AppError::Invalid("Choose an existing folder to clone into.".into()));
    }
    let name = full.split('/').nth(1).unwrap_or(&full);
    let dest = parent.join(name);
    if dest.exists() && std::fs::read_dir(&dest).map(|mut d| d.next().is_some()).unwrap_or(true) {
        return Err(AppError::Invalid(format!("{} already exists and isn't empty.", dest.display())));
    }
    let dest_str = dest.to_string_lossy().to_string();
    run_gh(&["repo", "clone", &full, &dest_str], None)?;
    Ok(dest_str)
}

// ------------------------------------------------------------------ remotes

fn git_out(dir: &Path, args: &[&str]) -> Option<String> {
    let out = git::git(dir).args(args).output().ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
}

pub fn remote_info(repo: &Path, base: &str) -> RemoteInfo {
    let url = git_out(repo, &["remote", "get-url", "origin"]).filter(|u| !u.is_empty());
    let github = url.as_deref().filter(|u| u.contains("github.com")).and_then(parse_repo);
    let unpushed = url.as_ref().and_then(|_| {
        git_out(repo, &["rev-parse", "--verify", "--quiet", &format!("refs/remotes/origin/{base}")])?;
        git_out(repo, &["rev-list", "--count", &format!("origin/{base}..{base}")])?.parse().ok()
    });
    RemoteInfo { url, github, unpushed }
}

/// Create a GitHub repository from a local one, add it as `origin` and push
/// the base branch to it.
pub fn publish(repo: &Path, base: &str, name: &str, private: bool) -> AppResult<RemoteInfo> {
    if git_out(repo, &["remote", "get-url", "origin"]).is_some() {
        return Err(AppError::Invalid("This repository already has an origin remote.".into()));
    }
    if git_out(repo, &["rev-parse", "--verify", "--quiet", base]).is_none() {
        return Err(AppError::Invalid(format!("“{base}” has no commits yet. Make a first commit, then publish.")));
    }
    let name = name.trim();
    if name.is_empty() {
        return Err(AppError::Invalid("Give the repository a name.".into()));
    }
    let visibility = if private { "--private" } else { "--public" };
    let source = repo.to_string_lossy().to_string();
    run_gh(&["repo", "create", name, visibility, "--source", &source, "--remote", "origin"], Some(repo))?;
    push(repo, base)?;
    Ok(remote_info(repo, base))
}

/// Push `branch` to `origin`, setting it as the upstream. For a GitHub origin
/// the credentials come from `gh`, whatever credential helper git has.
pub fn push(repo: &Path, branch: &str) -> AppResult<()> {
    let url = git_out(repo, &["remote", "get-url", "origin"])
        .ok_or_else(|| AppError::Invalid("This repository has no origin remote to push to.".into()))?;
    let mut cmd = git::git(repo);
    if url.contains("github.com") && status().ok().and_then(|s| s.login).is_some() {
        let helper = format!("credential.helper=!\"{}\" auth git-credential", gh_path().to_string_lossy().replace('\\', "/"));
        cmd.args(["-c", "credential.helper=", "-c", &helper]);
    }
    let out = cmd
        .env("GIT_TERMINAL_PROMPT", "0")
        .args(["push", "--set-upstream", "origin", branch])
        .output()?;
    if !out.status.success() {
        return Err(AppError::Invalid(String::from_utf8_lossy(&out.stderr).trim().to_string()));
    }
    Ok(())
}
