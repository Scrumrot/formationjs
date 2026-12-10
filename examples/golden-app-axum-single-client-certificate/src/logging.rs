// What the server says about itself while it runs. This file is yours.
//
// A warning, a refusal to start and a notice are events (`tracing::warn!`,
// `tracing::error!`), written to standard error, one to a line:
//
//     LOG_FORMAT    `text` (the default): the time, the level and the words
//                   `json`: an object to a line, for whatever collects a
//                   container's logs, with `timestamp`, `level` and `message`
//
// Three things the program prints are not events, and are the same bytes
// whatever `LOG_FORMAT` says, because something reads each of them as it is:
//
// - the line it prints when it starts (`Listening on ...`), and the
//   migrations it applied setting up a new database, on standard output;
// - everything `migrate` and `health` print: those are commands a person or
//   a deploy step runs and reads, and they start no logging at all;
// - the record of who changed what (`src/app.rs`), which is JSON of its own
//   shape on standard output, a line for each attempt.
//
// Everything else on standard error is an event, so that under `json` every
// line there is a line of JSON. That takes in the two things a server says
// without meaning to: a failure the generated routes answer 500 for (storage
// that failed, a caller who could not be identified), and a panic, which
// `start` has said as one. The routes say theirs as an event because
// formation.config.json asks for that (`"logs": "tracing"`, under `"server"`).
// Without the key they are written to print a plain line (`eprintln!`), which
// is not JSON under `json`: the key and this file go together.
//
// What is let through is `INFO` and above, from this program and from the
// crates it is built on alike. So a warning of sqlx's is here too: a
// statement that took over a second is named, by its SQL and never by the
// values sent with it. One connection is left out of that, the one a
// migration run holds its lock on, where waiting is what is meant to happen
// (`locked`, in `src/database.rs`).

use std::io;
use std::sync::{Arc, Mutex};

use tracing::{Level, Subscriber};
use tracing_subscriber::fmt::MakeWriter;

/// How an event is written.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Format {
    Text,
    Json,
}

/// What `LOG_FORMAT` asks for. Left unset, or empty, plain text.
pub fn format_from(setting: &dyn Fn(&str) -> Option<String>) -> Result<Format, String> {
    let said = setting("LOG_FORMAT").unwrap_or_default();

    match said.trim_matches([' ', '\t', '\r', '\n']) {
        "" | "text" => Ok(Format::Text),
        "json" => Ok(Format::Json),
        // Refused, and not taken for text: a collector that was promised
        // JSON and is sent something else drops every line it cannot read.
        other => Err(format!(
            "LOG_FORMAT is {}. It is how what the server says about itself is written: text or json. Leave it unset for text.",
            serde_json::Value::from(other)
        )),
    }
}

/// What turns events into lines of `format`, written with `writer`.
///
/// `start` hands it standard error. A test hands it a `Kept`, which is the
/// way to find out what was said: what a process writes to standard error is
/// not a test's to read.
pub fn subscriber<W>(format: Format, writer: W) -> Box<dyn Subscriber + Send + Sync>
where
    W: for<'writer> MakeWriter<'writer> + Send + Sync + 'static,
{
    // No colour, ever: what reads this is as often a file as a terminal. And
    // no target: the module an event came from is not what an operator is
    // looking for, and every line here says what it is about.
    let lines = tracing_subscriber::fmt()
        .with_writer(writer)
        .with_ansi(false)
        .with_target(false);

    match format {
        Format::Text => Box::new(lines.with_max_level(Level::INFO).finish()),
        Format::Json => Box::new(
            lines
                .json()
                // `message` beside `level`, and not inside a `fields` object.
                .flatten_event(true)
                .with_current_span(false)
                .with_span_list(false)
                .with_max_level(Level::INFO)
                .finish(),
        ),
    }
}

/// From here on, events are written to standard error. Once, as the server
/// starts: a second call changes nothing.
pub fn start(format: Format) {
    start_writing(format, std::io::stderr);
}

/// What `start` does, written with `writer`. `start` hands it standard
/// error. A test hands it a `Kept`, in a test file of its own: what this
/// sets, it sets for the whole process.
pub fn start_writing<W>(format: Format, writer: W)
where
    W: for<'writer> MakeWriter<'writer> + Send + Sync + 'static,
{
    // It fails only when something has already been set, and then that is
    // what is in force.
    let _ = tracing::subscriber::set_global_default(subscriber(format, writer));

    // A panic is said by Rust itself, in three lines of plain words, to
    // standard error. Under `json` that is three lines a collector cannot
    // read, about the one thing it most needs to. So there it is said as an
    // event instead: where, and what. Under `text` Rust's own words are
    // left as they are, with the backtrace `RUST_BACKTRACE=1` adds to them,
    // which is what somebody at a terminal is after.
    if format == Format::Json {
        std::panic::set_hook(Box::new(|panic| {
            tracing::error!("{}", panicked(&panic.to_string()));
        }));
    }
}

/// A panic as one line: Rust writes it as two, where it happened and what
/// was said, and an event is a line.
pub fn panicked(said: &str) -> String {
    said.replace('\n', " ")
}

/// Somewhere events are written that can be read back. For a test of what
/// was said:
///
/// ```text
/// let kept = Kept::default();
///
/// tracing::subscriber::with_default(subscriber(Format::Text, kept.clone()), || {
///     // whatever is expected to say something
/// });
///
/// assert!(kept.text().contains("what it should have said"));
/// ```
///
/// `with_default` is for the length of a closure. A test that has to wait
/// on something (`.await`) holds on to what `tracing::subscriber::set_default`
/// returns instead.
///
/// Either way it listens on its own thread alone, and `tracing` remembers
/// for a whole program whether anybody was listening the first time an event
/// was given. So a test like this goes in a test file where nothing gives
/// that event with nobody listening: beside tests that do, on other threads,
/// it reads nothing on the runs where one of them got there first.
#[derive(Clone, Default)]
pub struct Kept(Arc<Mutex<Vec<u8>>>);

impl Kept {
    /// Everything written so far, a line to an event.
    pub fn text(&self) -> String {
        // A lock that was held by something that panicked still holds what
        // was written before it did.
        let written = self.0.lock().unwrap_or_else(|held| held.into_inner());

        String::from_utf8_lossy(&written).into_owned()
    }
}

impl io::Write for Kept {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0
            .lock()
            .unwrap_or_else(|held| held.into_inner())
            .extend_from_slice(bytes);

        Ok(bytes.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

impl<'writer> MakeWriter<'writer> for Kept {
    type Writer = Kept;

    fn make_writer(&'writer self) -> Kept {
        self.clone()
    }
}

#[cfg(test)]
mod tests {
    use super::{Format, Kept, format_from, panicked, subscriber};

    // What Rust says of a panic is where it happened, a line break, and what
    // was said. A line break inside an event's words is fine in JSON and is
    // two lines in text, so there is none.
    #[test]
    fn a_panic_is_said_in_one_line() {
        assert_eq!(
            panicked("panicked at src/app.rs:12:5:\nno such table"),
            "panicked at src/app.rs:12:5: no such table"
        );
    }

    // Read back from what was written, which is the only way to know what a
    // collector would be handed.
    #[test]
    fn an_event_is_a_line_of_text_or_a_line_of_json() {
        let said = |format| {
            let kept = Kept::default();

            tracing::subscriber::with_default(subscriber(format, kept.clone()), || {
                tracing::warn!("{}", "A \"quoted\" notice");
                tracing::error!("It did not start");
                // Below what is let through.
                tracing::debug!("not said");
            });

            kept.text()
        };
        let text = said(Format::Text);
        let json: Vec<serde_json::Value> = said(Format::Json)
            .lines()
            .map(|line| serde_json::from_str(line).expect("a line of JSON"))
            .collect();

        // The time, the level, and the words exactly as they were given.
        assert_eq!(text.lines().count(), 2, "{text}");
        assert!(
            text.lines()
                .next()
                .is_some_and(|line| line.ends_with("Z  WARN A \"quoted\" notice")),
            "{text}"
        );
        assert!(text.ends_with("Z ERROR It did not start\n"), "{text}");

        assert_eq!(json.len(), 2);
        assert_eq!(json[0]["level"], "WARN");
        assert_eq!(json[0]["message"], "A \"quoted\" notice");
        assert_eq!(json[1]["level"], "ERROR");
        assert_eq!(json[1]["message"], "It did not start");
        // And nothing else: the three a collector is told to expect.
        assert_eq!(
            json[0]
                .as_object()
                .map(|event| event.keys().map(String::as_str).collect::<Vec<_>>()),
            Some(vec!["timestamp", "level", "message"])
        );
    }

    #[test]
    fn the_format_is_text_unless_json_is_asked_for() {
        assert_eq!(format_from(&|_| None), Ok(Format::Text));
        assert_eq!(format_from(&|_| Some(String::new())), Ok(Format::Text));
        assert_eq!(format_from(&|_| Some("text".to_string())), Ok(Format::Text));
        assert_eq!(
            format_from(&|_| Some(" json\n".to_string())),
            Ok(Format::Json)
        );
    }

    #[test]
    fn a_format_that_is_neither_is_refused() {
        assert_eq!(
            format_from(&|_| Some("JSON".to_string())),
            Err("LOG_FORMAT is \"JSON\". It is how what the server says about itself is written: text or json. Leave it unset for text.".to_string())
        );
    }
}
