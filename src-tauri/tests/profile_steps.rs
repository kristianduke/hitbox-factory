//! Run profile steps: the queue itself, with real processes. The commands are
//! cmd.exe's, so these run on Windows only.
#![cfg(windows)]

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use hitbox_factory_lib::error::AppError;
use hitbox_factory_lib::models::*;
use hitbox_factory_lib::profile_runner::{answer, launch, stop, Host, Place, ProfileRunner};

/// The app, as far as a run can tell: a runner, and nowhere for news to go.
#[derive(Clone, Default)]
struct App(Arc<ProfileRunner>);

impl Host for App {
    fn runner(&self) -> &ProfileRunner {
        &self.0
    }
}

/// An empty folder of the test's own.
fn folder(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("hf-profile-steps-{name}-{}", std::process::id()));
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

fn start(app: &App, dir: &Path, steps: Vec<ProfileStep>, setup_command: Option<&str>) -> ProfileRun {
    let profile = RunProfile {
        id: "queue".into(),
        project_id: "project".into(),
        name: "Queue".into(),
        steps,
        working_dir: "".into(),
        env: vec![],
        url: None,
        setup_command: setup_command.map(Into::into),
        copy_files: vec![],
        sort_order: 0,
        created_at: 0.0,
        updated_at: 0.0,
    };
    let place = Place { project_id: "project".into(), card: None, repo: dir.into(), folder: dir.into(), cwd: dir.into() };
    launch(app, profile, place, setup_command.is_some()).unwrap()
}

/// The run once `done` holds, or a panic after a generous wait.
fn wait(app: &App, id: &str, done: impl Fn(&ProfileRun) -> bool) -> ProfileRun {
    let started = Instant::now();
    loop {
        let run = app.0.get(id).expect("the run is there");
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

fn printed(app: &App, id: &str, step: usize) -> Vec<String> {
    app.0
        .step_output(id, step)
        .unwrap()
        .into_iter()
        .filter(|l| l.stream == OutputStream::Stdout)
        .map(|l| l.text)
        .collect()
}

#[test]
fn steps_run_in_order() {
    let (app, dir) = (App::default(), folder("order"));
    let run = start(
        &app,
        &dir,
        vec![
            cmd("first", "echo first& echo first>> order.txt"),
            cmd("second", "echo second& echo second>> order.txt"),
            cmd("third", "echo third& echo third>> order.txt"),
        ],
        None,
    );
    assert_eq!(statuses(&run), [StepStatus::Waiting; 3]);

    let run = ended(&app, &run.id);
    assert_eq!(run.status, ProfileRunStatus::Exited);
    assert_eq!(run.exit_code, Some(0));
    assert_eq!(statuses(&run), [StepStatus::Done; 3]);
    assert_eq!(std::fs::read_to_string(dir.join("order.txt")).unwrap().lines().collect::<Vec<_>>(), ["first", "second", "third"]);

    // Each step's output is its own; the whole run's has it all, in order.
    assert_eq!(printed(&app, &run.id, 0), ["first"]);
    assert_eq!(printed(&app, &run.id, 2), ["third"]);
    let all = app.0.output(&run.id).unwrap();
    assert!(all.windows(2).all(|w| w[0].seq < w[1].seq));
    assert!(all.iter().any(|l| l.step == Some(1) && l.text == "second"));
}

#[test]
fn a_lone_command_ends_as_it_always_has() {
    let (app, dir) = (App::default(), folder("lone"));
    let run = start(&app, &dir, vec![ProfileStep::command("exit 2")], None);
    let run = ended(&app, &run.id);
    // The last step exiting non-zero ends the run exited, with its code.
    assert_eq!(run.status, ProfileRunStatus::Exited);
    assert_eq!(run.exit_code, Some(2));
    assert_eq!(run.error, None);
    assert_eq!(statuses(&run), [StepStatus::Failed]);
}

#[test]
fn a_failing_step_fails_the_run_and_skips_the_rest() {
    let (app, dir) = (App::default(), folder("fail"));
    let run = start(&app, &dir, vec![cmd("build", "echo built"), cmd("test", "exit 3"), cmd("serve", "echo served> third.txt")], None);
    let run = ended(&app, &run.id);
    assert_eq!(run.status, ProfileRunStatus::Failed);
    assert_eq!(run.error.as_deref(), Some("test failed (exit code 3)."));
    assert_eq!(run.exit_code, Some(3));
    assert_eq!(statuses(&run), [StepStatus::Done, StepStatus::Failed, StepStatus::Skipped]);
    assert_eq!(run.steps[1].exit_code, Some(3));
    assert!(!dir.join("third.txt").exists());
}

#[test]
fn failed_setup_skips_every_step() {
    let (app, dir) = (App::default(), folder("setup"));
    let run = start(&app, &dir, vec![cmd("a", "echo a> a.txt"), cmd("b", "echo b")], Some("echo installing& exit 1"));
    assert_eq!(run.status, ProfileRunStatus::SettingUp);
    let run = ended(&app, &run.id);
    assert_eq!(run.status, ProfileRunStatus::Failed);
    assert_eq!(run.error.as_deref(), Some("Setup failed (exit code 1)."));
    assert_eq!(statuses(&run), [StepStatus::Skipped; 2]);
    assert!(!dir.join("a.txt").exists());
    // Setup's output is kept apart from the steps'.
    let setup: Vec<_> = app.0.output(&run.id).unwrap().into_iter().filter(|l| l.step.is_none()).map(|l| l.text).collect();
    assert!(setup.contains(&"installing".to_string()), "{setup:?}");
}

#[test]
fn an_approve_step_waits_then_continues() {
    let (app, dir) = (App::default(), folder("continue"));
    let run = start(&app, &dir, vec![cmd("build", "echo built"), approve("check"), cmd("after", "echo after> after.txt")], None);
    let run = wait(&app, &run.id, |r| r.status == ProfileRunStatus::AwaitingApproval);
    assert_eq!(statuses(&run), [StepStatus::Done, StepStatus::AwaitingApproval, StepStatus::Waiting]);
    // What the person looks at before answering.
    assert_eq!(printed(&app, &run.id, 0), ["built"]);
    std::thread::sleep(Duration::from_millis(300));
    assert!(!dir.join("after.txt").exists(), "ran on without an answer");

    answer(&app, &run.id, true, None).unwrap();
    let run = ended(&app, &run.id);
    assert_eq!(run.status, ProfileRunStatus::Exited);
    assert_eq!(statuses(&run), [StepStatus::Done; 3]);
    assert!(dir.join("after.txt").exists());
    // Nothing waiting any more.
    assert!(matches!(answer(&app, &run.id, true, None), Err(AppError::Invalid(_))));
}

#[test]
fn cancel_at_an_approve_step_ends_the_run_cancelled() {
    let (app, dir) = (App::default(), folder("cancel"));
    let run = start(&app, &dir, vec![cmd("build", "echo built"), approve("check"), cmd("after", "echo after> after.txt")], None);
    wait(&app, &run.id, |r| r.status == ProfileRunStatus::AwaitingApproval);

    answer(&app, &run.id, false, None).unwrap();
    let run = ended(&app, &run.id);
    assert_eq!(run.status, ProfileRunStatus::Cancelled);
    assert_eq!(run.error, None);
    assert_eq!(statuses(&run), [StepStatus::Done, StepStatus::Cancelled, StepStatus::Skipped]);
    assert!(!dir.join("after.txt").exists());
}

#[test]
fn stop_at_an_approve_step() {
    let (app, dir) = (App::default(), folder("stop-approve"));
    let run = start(&app, &dir, vec![cmd("build", "echo built"), approve("check"), cmd("after", "echo after> after.txt")], None);
    wait(&app, &run.id, |r| r.status == ProfileRunStatus::AwaitingApproval);

    stop(&app, &run.id).unwrap();
    let run = ended(&app, &run.id);
    assert_eq!(run.status, ProfileRunStatus::Stopped);
    assert_eq!(statuses(&run), [StepStatus::Done, StepStatus::Stopped, StepStatus::Skipped]);
    assert!(!dir.join("after.txt").exists());
}

#[test]
fn stop_mid_queue_ends_the_step_and_everything_it_started() {
    let (app, dir) = (App::default(), folder("stop"));
    // The middle step leaves something in the background and carries on
    // itself; both would write a file a few seconds in.
    let slow = "start /b cmd /c \"ping -n 4 127.0.0.1 >nul & echo bg> background.txt\" & ping -n 5 127.0.0.1 >nul & echo late> late.txt";
    let run = start(&app, &dir, vec![cmd("build", "echo built"), cmd("slow", slow), cmd("after", "echo after> after.txt")], None);
    wait(&app, &run.id, |r| r.steps[1].status == StepStatus::Running);
    std::thread::sleep(Duration::from_millis(500));

    stop(&app, &run.id).unwrap();
    let run = ended(&app, &run.id);
    assert_eq!(run.status, ProfileRunStatus::Stopped);
    assert_eq!(statuses(&run), [StepStatus::Done, StepStatus::Stopped, StepStatus::Skipped]);

    // Long enough for either to have written, had it lived.
    std::thread::sleep(Duration::from_secs(5));
    for f in ["late.txt", "background.txt", "after.txt"] {
        assert!(!dir.join(f).exists(), "{f} was written after Stop");
    }
}
