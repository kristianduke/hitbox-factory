//! The stream-json parser against real CLI recordings in `fixtures/stream-json/`.

use hitbox_factory_lib::models::{ReportStatus, TranscriptItem};
use hitbox_factory_lib::stream::StreamParser;

fn parse(name: &str) -> Vec<TranscriptItem> {
    let path = format!("{}/../fixtures/stream-json/{name}", env!("CARGO_MANIFEST_DIR"));
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"));
    let mut parser = StreamParser::new();
    text.lines().flat_map(|l| parser.parse_line(l)).collect()
}

fn finished(items: &[TranscriptItem]) -> &TranscriptItem {
    items.iter().find(|i| matches!(i, TranscriptItem::Finished { .. })).expect("no Finished item")
}

#[test]
fn complete_run() {
    let items = parse("complete.jsonl");

    let TranscriptItem::Started { session_id, model, .. } = &items[0] else { panic!("first item: {:?}", items[0]) };
    assert!(!session_id.is_empty());
    assert!(model.contains("haiku"));

    // The Write call, summarised with a path relative to the working folder.
    let write = items.iter().find_map(|i| match i {
        TranscriptItem::ToolUse { name, summary, .. } if name == "Write" => Some(summary.clone()),
        _ => None,
    });
    assert_eq!(write.as_deref(), Some("Write hello.txt"));

    // The report tool call and its result are hidden; the CLI's nudge too.
    assert!(!items.iter().any(|i| matches!(i, TranscriptItem::ToolUse { name, .. } if name == "StructuredOutput")));
    let results = items.iter().filter(|i| matches!(i, TranscriptItem::ToolResult { .. })).count();
    assert_eq!(results, 1, "only the Write result should show");

    assert!(items.iter().any(|i| matches!(i, TranscriptItem::RateLimit { limit } if limit.five_hour.is_some())));

    let TranscriptItem::Finished { outcome, is_error, usage, report, .. } = finished(&items) else { unreachable!() };
    assert_eq!((outcome.as_str(), *is_error), ("success", false));
    assert!(usage.cost_usd > 0.0 && usage.output_tokens > 0 && usage.num_turns > 0);
    let report = report.as_ref().expect("structured report");
    assert_eq!(report.status, ReportStatus::Complete);
    assert!(report.summary.contains("hello.txt"));
}

#[test]
fn needs_input_run_carries_questions() {
    let items = parse("needs_input.jsonl");
    let TranscriptItem::Finished { report, .. } = finished(&items) else { unreachable!() };
    let report = report.as_ref().expect("structured report");
    assert_eq!(report.status, ReportStatus::NeedsInput);
    assert!(!report.questions.is_empty());
    assert!(report.questions[0].options.len() >= 2, "{:?}", report.questions);
}

#[test]
fn budget_exceeded_is_an_error_with_a_reason() {
    let items = parse("budget_exceeded.jsonl");
    let TranscriptItem::Finished { outcome, is_error, errors, report, .. } = finished(&items) else { unreachable!() };
    assert_eq!(outcome, "error_max_budget_usd");
    assert!(*is_error);
    assert!(errors.iter().any(|e| e.contains("budget")));
    assert!(report.is_none());
}

#[test]
fn crashed_run_has_no_finish() {
    let items = parse("crashed.jsonl");
    assert!(matches!(items[0], TranscriptItem::Started { .. }));
    assert!(!items.iter().any(|i| matches!(i, TranscriptItem::Finished { .. })));
}

#[test]
fn junk_lines_become_notices() {
    let mut p = StreamParser::new();
    assert!(p.parse_line("").is_empty());
    assert!(matches!(&p.parse_line("not json")[..], [TranscriptItem::Notice { .. }]));
    assert!(p.parse_line(r#"{"type":"something_new"}"#).is_empty());
}

#[test]
fn reports_are_normalised() {
    // Snake-case keys, string questions, missing optional parts.
    let line = r#"{"type":"result","subtype":"success","is_error":false,"structured_output":{"status":"needs_input","summary":"Stuck.","questions":["Which engine?"],"testing_notes":"n/a"}}"#;
    let mut p = StreamParser::new();
    let items = p.parse_line(line);
    let TranscriptItem::Finished { report: Some(r), .. } = &items[0] else { panic!("{items:?}") };
    assert_eq!(r.questions[0].question, "Which engine?");
    assert!(r.questions[0].options.is_empty());
    assert_eq!(r.testing_notes.as_deref(), Some("n/a"));
    assert!(r.follow_ups.is_empty());
}

/// A turn that leaves a background task going still ends in a `result`; when
/// the task finishes the CLI runs another turn, with its own `result`. Shapes
/// from a recording against Claude Code 2.1 (trimmed). The run's outcome is
/// the last one, so the runner keeps the latest `Finished` and only ends the
/// run when the process exits.
#[test]
fn background_task_brings_a_second_result() {
    let lines = [
        r#"{"type":"system","subtype":"init","cwd":"C:\w","session_id":"s1","model":"claude-haiku-5-5"}"#,
        r#"{"type":"assistant","message":{"id":"m1","content":[{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"sleep 25","run_in_background":true}}]}}"#,
        r#"{"type":"system","subtype":"background_tasks_changed","tasks":[{"task_id":"b1","task_type":"local_bash"}]}"#,
        r#"{"type":"system","subtype":"task_started","task_id":"b1","is_backgrounded":true}"#,
        r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t1","content":"Command running in background with ID: b1."}]}}"#,
        r#"{"type":"assistant","message":{"id":"m2","content":[{"type":"tool_use","id":"t2","name":"StructuredOutput","input":{}}]}}"#,
        r#"{"type":"result","subtype":"success","is_error":false,"num_turns":4,"structured_output":{"status":"needs_input","summary":"Waiting on the background task.","questions":[]}}"#,
        r#"{"type":"system","subtype":"task_notification","task_id":"b1","status":"completed"}"#,
        r#"{"type":"system","subtype":"background_tasks_changed","tasks":[]}"#,
        r#"{"type":"system","subtype":"init","cwd":"C:\w","session_id":"s1","model":"claude-haiku-5-5"}"#,
        r#"{"type":"assistant","message":{"id":"m3","content":[{"type":"text","text":"It finished."}]}}"#,
        r#"{"type":"assistant","message":{"id":"m4","content":[{"type":"tool_use","id":"t3","name":"StructuredOutput","input":{}}]}}"#,
        r#"{"type":"result","subtype":"success","is_error":false,"num_turns":3,"structured_output":{"status":"complete","summary":"Done.","questions":[]}}"#,
    ];
    let mut parser = StreamParser::new();
    let items: Vec<TranscriptItem> = lines.iter().flat_map(|l| parser.parse_line(l)).collect();

    let reports: Vec<ReportStatus> = items
        .iter()
        .filter_map(|i| match i {
            TranscriptItem::Finished {
                report: Some(r), ..
            } => Some(r.status),
            _ => None,
        })
        .collect();
    assert_eq!(
        reports,
        [ReportStatus::NeedsInput, ReportStatus::Complete],
        "the first result isn't the last"
    );
    assert!(items
        .iter()
        .any(|i| matches!(i, TranscriptItem::Text { text } if text == "It finished.")));
}
