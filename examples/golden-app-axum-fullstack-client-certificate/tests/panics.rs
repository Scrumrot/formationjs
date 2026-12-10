// What is said of a panic under `LOG_FORMAT=json` (`src/logging.rs`).
//
// In a file of its own, because a test file is a process of its own: what
// `logging::start` sets, it sets for the whole process, and every other test
// that failed here would be said the same way.

use golden_app_axum_fullstack_client_certificate::logging::{self, Format, Kept};

#[test]
fn a_panic_is_one_event_where_events_are_json() {
    let kept = Kept::default();

    logging::start_writing(Format::Json, kept.clone());

    // In a thread of its own, as a handler's is in one of the runtime's. The
    // test itself is not to end by it.
    let ended = std::thread::spawn(|| panic!("no such table")).join();

    assert!(ended.is_err(), "the thread panicked");

    let said = kept.text();
    let lines: Vec<&str> = said.lines().collect();

    // One line, which a collector can read. Rust's own three, to standard
    // error, are what it could not.
    assert_eq!(lines.len(), 1, "{said}");

    let event: serde_json::Value = serde_json::from_str(lines[0]).expect("a line of JSON");
    let message = event["message"].as_str().expect("a message");

    assert_eq!(event["level"], "ERROR", "{said}");
    assert!(message.starts_with("panicked at "), "{message}");
    assert!(message.ends_with(": no such table"), "{message}");
}
