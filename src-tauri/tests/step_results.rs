//! Run profile steps' results: `{{name}}` and `{{name.file}}`, edits at an
//! approve step, picks at a choice step, Claude steps (with a stand-in for Claude Code), and the
//! results files going when a run ends.

use std::path::Path;

use hitbox_factory_lib::card_maker::{command, Call};
use hitbox_factory_lib::db::open_in_memory;
use hitbox_factory_lib::models::*;
use hitbox_factory_lib::profile_runner::{fill_refs, lower};
use hitbox_factory_lib::profile_store::create_run_profile;
use hitbox_factory_lib::prompt;
use hitbox_factory_lib::store::create_project;

#[test]
fn references_are_filled_in_and_the_rest_left_alone() {
    let filled = fill_refs("a {{notes}} b {{notes.file}} c {{Build-2}}", |name, file| {
        Ok::<_, String>(format!("[{name}{}]", if file { " file" } else { "" }))
    });
    assert_eq!(filled.unwrap(), "a [notes] b [notes file] c [Build-2]");

    // Not references: Go templates, braces with spaces, names starting with a digit, other suffixes.
    let untouched = "docker ps --format {{.ID}} {{ json . }} {{2nd}} {{notes.path}} {{notes {{";
    let filled = fill_refs(untouched, |name, _| Err::<String, _>(format!("asked for {name}")));
    assert_eq!(filled.unwrap(), untouched);

    // The first one that can't be filled in stops it.
    let failed = fill_refs("{{a}} {{nope}} {{b}}", |name, _| if name == "nope" { Err(name.to_string()) } else { Ok("x".into()) });
    assert_eq!(failed, Err("nope".to_string()));
}

#[test]
fn a_steps_budget_is_capped_by_the_projects() {
    assert_eq!(lower(Some(2.0), Some(0.5)), Some(0.5));
    assert_eq!(lower(Some(0.25), Some(3.0)), Some(0.25));
    assert_eq!(lower(None, Some(3.0)), Some(3.0));
    assert_eq!(lower(Some(1.0), None), Some(1.0));
    assert_eq!(lower(None, None), None);
}

fn args(call: &Call) -> Vec<String> {
    command(Path::new("claude"), call).get_args().map(|a| a.to_string_lossy().into_owned()).collect()
}

/// The tools after `flag`, up to the next flag.
fn tools(args: &[String], flag: &str) -> Vec<String> {
    match args.iter().position(|a| a == flag) {
        Some(i) => args[i + 1..].iter().take_while(|a| !a.starts_with("--")).cloned().collect(),
        None => vec![],
    }
}

#[test]
fn a_claude_step_reads_only_unless_it_may_edit() {
    let rules = prompt::claude_step_rules(false);
    let call = Call {
        cwd: Path::new("C:/game/worktree"),
        model: "opus",
        schema: None,
        rules: &rules,
        budget_cap: Some(0.75),
        allow_edits: false,
        git_reads: true,
        read_only_dir: None,
    };
    let cmd = command(Path::new("claude"), &call);
    assert_eq!(cmd.get_current_dir(), Some(Path::new("C:/game/worktree")));
    let a = args(&call);
    let after = |flag: &str| a.iter().position(|x| x == flag).map(|i| a[i + 1].as_str());
    assert_eq!(after("--model"), Some("opus"));
    assert_eq!(after("--max-budget-usd"), Some("0.7500"));
    assert_eq!(after("--permission-mode"), Some("dontAsk"));
    // Reading only: git history, and nothing that changes a file.
    assert!(tools(&a, "--allowedTools").iter().all(|t| t.starts_with("Bash(git ")), "{a:?}");
    assert!(tools(&a, "--allowedTools").contains(&"Bash(git log:*)".to_string()));
    assert_eq!(tools(&a, "--disallowedTools"), ["PowerShell", "Edit", "Write", "NotebookEdit"]);

    // Allowed to edit: the editing tools move across; the shell stays off.
    let a = args(&Call { allow_edits: true, ..call });
    let allowed = tools(&a, "--allowedTools");
    for t in ["Edit", "Write", "NotebookEdit"] {
        assert!(allowed.contains(&t.to_string()), "{t} isn't allowed: {a:?}");
    }
    assert_eq!(tools(&a, "--disallowedTools"), ["PowerShell"]);
    assert!(!allowed.iter().any(|t| t == "Bash" || t == "PowerShell"));
    assert!(prompt::claude_step_rules(true).contains("You may edit files"));
    assert!(!rules.contains('—'));

    // Ask and Generate, as they were: no shell at all, no edits, nothing allowed.
    let a = args(&Call { git_reads: false, ..call });
    assert!(tools(&a, "--allowedTools").is_empty());
    assert_eq!(tools(&a, "--disallowedTools"), ["Bash", "PowerShell", "Edit", "Write", "NotebookEdit"]);
}

/// The allowlist matches a command by its prefix, so `git log ...; git show`
/// or `git log | grep` is refused under `dontAsk`, and a step that chained its
/// git calls gave up saying Bash was denied. The rules ask for plain calls, and
/// name every git command the allowlist lets through.
#[test]
fn a_claude_step_is_told_how_its_git_calls_get_through() {
    let rules = prompt::claude_step_rules(false);
    let call = Call {
        cwd: Path::new("C:/game/worktree"),
        model: "opus",
        schema: None,
        rules: &rules,
        budget_cap: None,
        allow_edits: false,
        git_reads: true,
        read_only_dir: None,
    };
    let allowed = tools(&args(&call), "--allowedTools");
    let reads = ["log", "show", "diff", "status", "describe", "rev-parse"];
    assert_eq!(allowed, reads.map(|c| format!("Bash(git {c}:*)")));
    for edits in [false, true] {
        let rules = prompt::claude_step_rules(edits);
        for c in reads {
            assert!(rules.contains(&format!("`git {c}`")), "git {c} isn't in the rules");
        }
        assert!(rules.contains("one plain git command per call"));
        for chained in ["`cd`", "`-C`", "`&&`", "`;`", "pipes", "`$(...)`"] {
            assert!(rules.contains(chained), "{chained} isn't ruled out");
        }
    }
}

#[test]
fn claude_steps_are_checked_when_saved() {
    let db = open_in_memory().unwrap();
    let project = create_project(
        &db,
        NewProject { name: "Web".into(), key: "WEB".into(), repo_path: "C:/web".into(), base_branch: "main".into() },
        false,
    )
    .unwrap();
    let save = |prompt: &str, model: &str, budget_usd: Option<f64>| {
        let step = ProfileStep::Claude {
            name: " notes ".into(),
            prompt: prompt.into(),
            model: model.into(),
            budget_usd,
            allow_edits: true,
        };
        create_run_profile(&db, &project.id, RunProfileInput { name: "Release".into(), steps: vec![step], ..Default::default() })
    };

    let saved = save("  Write release notes. ", " Opus", Some(1.5)).unwrap();
    assert_eq!(
        saved.steps,
        [ProfileStep::Claude {
            name: "notes".into(),
            prompt: "Write release notes.".into(),
            model: "opus".into(),
            budget_usd: Some(1.5),
            allow_edits: true,
        }]
    );
    assert!(save("Notes", "sonnet", None).is_ok());

    let message = |r: Result<RunProfile, hitbox_factory_lib::error::AppError>| r.unwrap_err().to_string();
    assert_eq!(message(save(" ", "sonnet", None)), "Step 1 needs a prompt.");
    assert_eq!(message(save("Notes", "haiku", None)), "Step 1 runs on Sonnet or Opus.");
    assert_eq!(message(save("Notes", "sonnet", Some(0.0))), "Step 1's budget must be more than $0.");
}

#[test]
fn choice_steps_are_checked_when_saved() {
    let db = open_in_memory().unwrap();
    let project = create_project(
        &db,
        NewProject { name: "Web".into(), key: "WEB".into(), repo_path: "C:/web".into(), base_branch: "main".into() },
        false,
    )
    .unwrap();
    let save = |options: &[&str]| {
        let step = ProfileStep::Choice { name: " bump ".into(), options: options.iter().map(|o| o.to_string()).collect() };
        create_run_profile(&db, &project.id, RunProfileInput { name: "Release".into(), steps: vec![step], ..Default::default() })
    };

    let saved = save(&[" patch", "minor ", "", "major"]).unwrap();
    assert_eq!(
        saved.steps,
        [ProfileStep::Choice { name: "bump".into(), options: vec!["patch".into(), "minor".into(), "major".into()] }]
    );

    let message = |r: Result<RunProfile, hitbox_factory_lib::error::AppError>| r.unwrap_err().to_string();
    assert_eq!(message(save(&[])), "Step 1 needs at least two options.");
    assert_eq!(message(save(&["stable", "  "])), "Step 1 needs at least two options.");
    assert_eq!(message(save(&["stable", "beta", "stable "])), "Step 1 has “stable” twice.");
}

/// The queue itself, with real processes: cmd.exe's commands, and PowerShell
/// standing in for Claude Code. Windows only.
#[cfg(windows)]
mod runs {
    use std::path::{Path, PathBuf};
    use std::process::Command;
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, Instant};

    use hitbox_factory_lib::error::AppError;
    use hitbox_factory_lib::error::AppResult;
    use hitbox_factory_lib::models::*;
    use hitbox_factory_lib::profile_runner::{answer, choose, launch, stop, Host, Place, ProfileRunner};

    /// How the stand-in for Claude Code behaves.
    #[derive(Clone, Copy)]
    enum Fake {
        /// Answers "got: " and the prompt, costing $0.0123.
        Echo,
        /// Runs out of budget, having spent $0.50.
        OverBudget,
        /// Never answers.
        Hang,
    }

    /// What a Claude step asked for: its folder, model, budget and whether it may edit.
    type Asked = (PathBuf, String, Option<f64>, bool);

    #[derive(Clone)]
    struct App {
        runner: Arc<ProfileRunner>,
        results: PathBuf,
        fake: Fake,
        asked: Arc<Mutex<Vec<Asked>>>,
    }

    impl App {
        fn new(name: &str, fake: Fake) -> Self {
            App { runner: Default::default(), results: folder(&format!("{name}-results")), fake, asked: Default::default() }
        }
    }

    impl Host for App {
        fn runner(&self) -> &ProfileRunner {
            &self.runner
        }

        fn claude(&self, _: &str, folder: &Path, model: &str, budget_usd: Option<f64>, allow_edits: bool) -> AppResult<Command> {
            self.asked.lock().unwrap().push((folder.into(), model.into(), budget_usd, allow_edits));
            let script = match self.fake {
                Fake::Echo => {
                    "$m = [Console]::In.ReadLine() | ConvertFrom-Json; \
                     @{ type = 'result'; subtype = 'success'; is_error = $false; result = ('got: ' + $m.message.content); total_cost_usd = 0.0123 } | ConvertTo-Json -Compress"
                }
                Fake::OverBudget => {
                    "$null = [Console]::In.ReadLine(); \
                     @{ type = 'result'; subtype = 'error_max_budget_usd'; is_error = $true; total_cost_usd = 0.5 } | ConvertTo-Json -Compress"
                }
                Fake::Hang => "Start-Sleep -Seconds 30",
            };
            let mut cmd = Command::new("powershell");
            cmd.args(["-NoProfile", "-NonInteractive", "-Command", script]).current_dir(folder);
            Ok(cmd)
        }

        fn results_dir(&self) -> PathBuf {
            self.results.clone()
        }
    }

    /// An empty folder of the test's own.
    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("hf-step-results-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn cmd(name: &str, command: &str) -> ProfileStep {
        ProfileStep::Command { name: name.into(), command: command.into() }
    }

    fn approve(name: &str) -> ProfileStep {
        ProfileStep::Approve { name: name.into() }
    }

    fn claude(name: &str, prompt: &str) -> ProfileStep {
        ProfileStep::Claude {
            name: name.into(),
            prompt: prompt.into(),
            model: "sonnet".into(),
            budget_usd: None,
            allow_edits: false,
        }
    }

    fn start(app: &App, dir: &Path, steps: Vec<ProfileStep>, env: Vec<EnvVar>) -> ProfileRun {
        let profile = RunProfile {
            id: "results".into(),
            project_id: "project".into(),
            name: "Results".into(),
            steps,
            working_dir: "".into(),
            env,
            url: None,
            setup_command: None,
            copy_files: vec![],
            sort_order: 0,
            created_at: 0.0,
            updated_at: 0.0,
        };
        let place = Place { project_id: "project".into(), card: None, repo: dir.into(), folder: dir.into(), cwd: dir.into() };
        launch(app, profile, place, false).unwrap()
    }

    fn wait(app: &App, id: &str, done: impl Fn(&ProfileRun) -> bool) -> ProfileRun {
        let started = Instant::now();
        loop {
            let run = app.runner.get(id).expect("the run is there");
            if done(&run) {
                return run;
            }
            assert!(started.elapsed() < Duration::from_secs(30), "gave up waiting: {run:#?}");
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    fn ended(app: &App, id: &str) -> ProfileRun {
        wait(app, id, |r| r.ended_at.is_some())
    }

    fn statuses(run: &ProfileRun) -> Vec<StepStatus> {
        run.steps.iter().map(|s| s.status).collect()
    }

    fn read(path: PathBuf) -> String {
        std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display())).trim_end().to_string()
    }

    #[test]
    fn a_commands_output_fills_in_later_commands() {
        let (app, dir) = (App::new("text", Fake::Echo), folder("text"));
        let run = start(
            &app,
            &dir,
            vec![cmd("version", "echo v1.2.3"), cmd("use", "echo got {{version}}> inline.txt& type {{Version.file}} > copy.txt")],
            vec![],
        );
        let run = ended(&app, &run.id);
        assert_eq!(run.status, ProfileRunStatus::Exited, "{run:#?}");
        assert_eq!(run.steps[0].result.as_deref(), Some("v1.2.3"));
        assert_eq!(read(dir.join("inline.txt")), "got v1.2.3");
        assert_eq!(read(dir.join("copy.txt")), "v1.2.3");
        // The file was the run's, and went with it.
        assert!(!app.results.join(&run.id).exists());
    }

    #[test]
    fn environment_values_use_results_once_there_are_some() {
        let (app, dir) = (App::new("env", Fake::Echo), folder("env"));
        let env = vec![EnvVar { key: "NOTES_FILE".into(), value: "{{notes.file}}".into() }];
        let run = start(
            &app,
            &dir,
            vec![cmd("notes", "echo [%NOTES_FILE%]> before.txt& echo the notes"), cmd("use", "type %NOTES_FILE% > copy.txt")],
            env,
        );
        let run = ended(&app, &run.id);
        assert_eq!(run.status, ProfileRunStatus::Exited, "{run:#?}");
        // Before notes had run, its variable wasn't set at all.
        assert_eq!(read(dir.join("before.txt")), "[%NOTES_FILE%]");
        assert_eq!(read(dir.join("copy.txt")), "the notes");
    }

    #[test]
    fn an_unknown_name_fails_the_step_before_it_starts() {
        let (app, dir) = (App::new("unknown", Fake::Echo), folder("unknown"));
        let run = start(
            &app,
            &dir,
            vec![
                cmd("first", "echo one> first.txt"),
                cmd("second", "echo {{nope}}> second.txt"),
                cmd("third", "echo three> third.txt"),
            ],
            vec![],
        );
        let run = ended(&app, &run.id);
        assert_eq!(run.status, ProfileRunStatus::Failed);
        assert_eq!(run.error.as_deref(), Some("second didn't start: no step is named “nope”."));
        assert_eq!(statuses(&run), [StepStatus::Done, StepStatus::Failed, StepStatus::Skipped]);
        assert!(dir.join("first.txt").exists());
        assert!(!dir.join("second.txt").exists() && !dir.join("third.txt").exists());

        // A step that hasn't run yet can't be used either, nor an approve step (it has no result).
        let run = start(&app, &dir, vec![cmd("early", "echo {{late}}> early.txt"), cmd("late", "echo late")], vec![]);
        let run = ended(&app, &run.id);
        assert_eq!(
            run.error.as_deref(),
            Some("early didn't start: “late” hasn't run yet; a step can only use the steps before it.")
        );
        assert!(!dir.join("early.txt").exists());
        let run = start(&app, &dir, vec![approve("check"), cmd("use", "echo {{check}}")], vec![]);
        wait(&app, &run.id, |r| r.status == ProfileRunStatus::AwaitingApproval);
        answer(&app, &run.id, true, None).unwrap();
        let run = ended(&app, &run.id);
        assert_eq!(run.error.as_deref(), Some("use didn't start: “check” has no result."));
    }

    #[test]
    fn an_edited_result_is_what_later_steps_get() {
        let (app, dir) = (App::new("edited", Fake::Echo), folder("edited"));
        let run = start(
            &app,
            &dir,
            vec![
                cmd("notes", "echo first draft"),
                approve("check"),
                cmd("release", "type {{notes.file}} > released.txt& echo {{notes}}> inline.txt"),
            ],
            vec![],
        );
        let run = wait(&app, &run.id, |r| r.status == ProfileRunStatus::AwaitingApproval);
        assert_eq!(run.steps[0].result.as_deref(), Some("first draft"));

        answer(&app, &run.id, true, Some("Fixed the menu.\nFaster loading.".into())).unwrap();
        let run = ended(&app, &run.id);
        assert_eq!(run.status, ProfileRunStatus::Exited, "{run:#?}");
        assert_eq!(run.steps[0].result.as_deref(), Some("Fixed the menu.\nFaster loading."));
        assert_eq!(read(dir.join("released.txt")).replace("\r\n", "\n"), "Fixed the menu.\nFaster loading.");
        // Unedited, a Continue passes it on as it was.
        let run = start(
            &app,
            &dir,
            vec![cmd("notes", "echo as is"), approve("check"), cmd("use", "echo {{notes}}> plain.txt")],
            vec![],
        );
        wait(&app, &run.id, |r| r.status == ProfileRunStatus::AwaitingApproval);
        answer(&app, &run.id, true, None).unwrap();
        ended(&app, &run.id);
        assert_eq!(read(dir.join("plain.txt")), "as is");
    }

    fn choice(name: &str, options: &[&str]) -> ProfileStep {
        ProfileStep::Choice { name: name.into(), options: options.iter().map(|o| o.to_string()).collect() }
    }

    #[test]
    fn a_choice_step_waits_and_its_pick_is_the_result() {
        let (app, dir) = (App::new("choice", Fake::Echo), folder("choice"));
        let steps = vec![
            cmd("build", "echo built"),
            choice("bump", &["patch", "minor", "major"]),
            cmd("release", "echo version {{bump}}> bumped.txt& type {{bump.file}} > copy.txt"),
        ];
        let run = start(&app, &dir, steps, vec![]);
        let run = wait(&app, &run.id, |r| r.status == ProfileRunStatus::AwaitingApproval);
        assert_eq!(statuses(&run), [StepStatus::Done, StepStatus::AwaitingApproval, StepStatus::Waiting]);
        std::thread::sleep(Duration::from_millis(300));
        assert!(!dir.join("bumped.txt").exists(), "ran on without a pick");

        // Only one of its options, and Continue isn't one.
        assert!(matches!(choose(&app, &run.id, "huge"), Err(AppError::Invalid(_))));
        assert!(matches!(answer(&app, &run.id, true, None), Err(AppError::Invalid(_))));
        choose(&app, &run.id, "minor").unwrap();
        let run = ended(&app, &run.id);
        assert_eq!(run.status, ProfileRunStatus::Exited, "{run:#?}");
        assert_eq!(statuses(&run), [StepStatus::Done; 3]);
        assert_eq!(run.steps[1].result.as_deref(), Some("minor"));
        assert_eq!(read(dir.join("bumped.txt")), "version minor");
        assert_eq!(read(dir.join("copy.txt")), "minor");
        let said: Vec<String> = app.runner.step_output(&run.id, 1).unwrap().into_iter().map(|l| l.text).collect();
        assert!(said.contains(&"bump: waiting for patch, minor, major or Cancel.".to_string()), "{said:?}");
        assert!(said.contains(&"bump: picked minor.".to_string()), "{said:?}");
        // Nothing waiting any more.
        assert!(matches!(choose(&app, &run.id, "minor"), Err(AppError::Invalid(_))));
    }

    #[test]
    fn cancel_or_stop_at_a_choice_step() {
        let (app, dir) = (App::new("choice-cancel", Fake::Echo), folder("choice-cancel"));
        let steps = || vec![choice("channel", &["stable", "beta"]), cmd("release", "echo {{channel}}> released.txt")];

        let run = start(&app, &dir, steps(), vec![]);
        wait(&app, &run.id, |r| r.status == ProfileRunStatus::AwaitingApproval);
        answer(&app, &run.id, false, None).unwrap();
        let run = ended(&app, &run.id);
        assert_eq!(run.status, ProfileRunStatus::Cancelled);
        assert_eq!(statuses(&run), [StepStatus::Cancelled, StepStatus::Skipped]);
        assert_eq!(run.steps[0].result, None);

        let run = start(&app, &dir, steps(), vec![]);
        wait(&app, &run.id, |r| r.status == ProfileRunStatus::AwaitingApproval);
        stop(&app, &run.id).unwrap();
        let run = ended(&app, &run.id);
        assert_eq!(run.status, ProfileRunStatus::Stopped);
        assert_eq!(statuses(&run), [StepStatus::Stopped, StepStatus::Skipped]);
        assert!(!dir.join("released.txt").exists());
    }

    #[test]
    fn a_claude_step_answers_and_later_steps_use_it() {
        let (app, dir) = (App::new("claude", Fake::Echo), folder("claude"));
        let mut notes = claude("notes", "Notes for {{version}}");
        if let ProfileStep::Claude { model, budget_usd, .. } = &mut notes {
            *model = "opus".into();
            *budget_usd = Some(0.5);
        }
        let run =
            start(&app, &dir, vec![cmd("version", "echo v3"), notes, cmd("use", "type {{notes.file}} > notes.txt")], vec![]);
        let run = ended(&app, &run.id);
        assert_eq!(run.status, ProfileRunStatus::Exited, "{run:#?}");
        assert_eq!(statuses(&run), [StepStatus::Done; 3]);
        assert_eq!(run.steps[1].result.as_deref(), Some("got: Notes for v3"));
        assert_eq!(run.steps[1].cost_usd, Some(0.0123));
        assert_eq!(read(dir.join("notes.txt")), "got: Notes for v3");
        // In the run's folder, as the step asked.
        assert_eq!(*app.asked.lock().unwrap(), [(dir.clone(), "opus".to_string(), Some(0.5), false)]);
        // The answer and its cost are the step's output.
        let out: Vec<String> = app.runner.step_output(&run.id, 1).unwrap().into_iter().map(|l| l.text).collect();
        assert!(out.contains(&"got: Notes for v3".to_string()), "{out:?}");
        assert!(out.contains(&"Cost $0.01.".to_string()), "{out:?}");
    }

    #[test]
    fn a_claude_error_fails_the_step() {
        let (app, dir) = (App::new("over", Fake::OverBudget), folder("over"));
        let run = start(&app, &dir, vec![claude("notes", "Write notes."), cmd("after", "echo after> after.txt")], vec![]);
        let run = ended(&app, &run.id);
        assert_eq!(run.status, ProfileRunStatus::Failed);
        assert_eq!(run.error.as_deref(), Some("notes failed: it reached the card's budget."));
        assert_eq!(statuses(&run), [StepStatus::Failed, StepStatus::Skipped]);
        assert_eq!(run.steps[0].cost_usd, Some(0.5));
        assert!(!dir.join("after.txt").exists());

        // An unknown name in the prompt fails it before Claude is asked.
        let run = start(&app, &dir, vec![claude("notes", "About {{nothing}}")], vec![]);
        let run = ended(&app, &run.id);
        assert_eq!(run.error.as_deref(), Some("notes didn't start: no step is named “nothing”."));
        assert_eq!(app.asked.lock().unwrap().len(), 1);
    }

    #[test]
    fn stop_ends_a_claude_step_and_its_files() {
        let (app, dir) = (App::new("stop", Fake::Hang), folder("stop"));
        let run = start(
            &app,
            &dir,
            vec![cmd("version", "echo v4"), claude("notes", "About {{version.file}}"), cmd("after", "echo x")],
            vec![],
        );
        wait(&app, &run.id, |r| r.steps[1].status == StepStatus::Running);
        std::thread::sleep(Duration::from_millis(500));
        assert!(app.results.join(&run.id).join("version.txt").exists());

        let stopping = Instant::now();
        stop(&app, &run.id).unwrap();
        let run = ended(&app, &run.id);
        assert!(stopping.elapsed() < Duration::from_secs(10), "Claude outlived Stop");
        assert_eq!(run.status, ProfileRunStatus::Stopped);
        assert_eq!(statuses(&run), [StepStatus::Done, StepStatus::Stopped, StepStatus::Skipped]);
        assert!(!app.results.join(&run.id).exists());
    }

    #[test]
    fn results_files_go_when_a_run_is_cancelled() {
        let (app, dir) = (App::new("cancel", Fake::Echo), folder("cancel"));
        let steps = vec![cmd("notes", "echo hi"), cmd("peek", "type {{notes.file}}"), approve("check"), cmd("after", "echo x")];
        let run = start(&app, &dir, steps.clone(), vec![]);
        wait(&app, &run.id, |r| r.status == ProfileRunStatus::AwaitingApproval);
        assert!(app.results.join(&run.id).join("notes.txt").exists());
        answer(&app, &run.id, false, None).unwrap();
        let run = ended(&app, &run.id);
        assert_eq!(run.status, ProfileRunStatus::Cancelled);
        assert!(!app.results.join(&run.id).exists());

        // And when it's stopped while waiting.
        let run = start(&app, &dir, steps, vec![]);
        wait(&app, &run.id, |r| r.status == ProfileRunStatus::AwaitingApproval);
        assert!(app.results.join(&run.id).exists());
        stop(&app, &run.id).unwrap();
        let run = ended(&app, &run.id);
        assert_eq!(run.status, ProfileRunStatus::Stopped);
        assert!(!app.results.join(&run.id).exists());
    }
}
