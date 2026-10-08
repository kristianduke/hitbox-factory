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
