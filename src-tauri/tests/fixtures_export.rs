//! Writes `src/fixtures/transcripts/*.json`: the real stream-json recordings
//! as parsed by `StreamParser`, for the frontend's Storybook stories. The
//! stories render exactly what the app would, not a hand-made imitation.

use hitbox_factory_lib::stream::StreamParser;

#[test]
fn export_transcript_fixtures() {
    let root = env!("CARGO_MANIFEST_DIR");
    let out = format!("{root}/../src/fixtures/transcripts");
    std::fs::create_dir_all(&out).unwrap();
    for name in ["complete", "needs_input", "budget_exceeded", "crashed"] {
        let text = std::fs::read_to_string(format!("{root}/../fixtures/stream-json/{name}.jsonl")).unwrap();
        let mut parser = StreamParser::new();
        let items: Vec<_> = text.lines().flat_map(|l| parser.parse_line(l)).collect();
        let json = serde_json::to_string_pretty(&items).unwrap();
        std::fs::write(format!("{out}/{name}.json"), json + "\n").unwrap();
    }
}
