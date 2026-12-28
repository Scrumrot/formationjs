// Not generated. The generated handlers of two followed lists (followed/: the
// sightings, and the gauges, whose changes are told too), run as a service would run them, with everything they would
// otherwise find out for themselves asked of whoever started this: what time
// it is, how long a wait took, and which records a statement finds.
//
// That is what the stories of a followed list need (laws/stories.ts). A story
// is told in TypeScript, over a repository that shows each record at a moment
// of its own and a clock the story moves. It is told to the TypeScript handlers
// in process and to these through this program, and the spec holds what the
// two send to each other, chunk for chunk (spec/following.test.ts).
//
// It reads a line of JSON and answers with lines of JSON. Told to follow, to
// take the next turn or to hang up, it does, and says what came of it. While
// it does, each thing the handlers ask is a line of its own, and the line
// read next is the answer. One connection is open at a time, and nothing here
// runs beside anything else, so a question is always answered before the next
// is asked.
//
//   in   {"do":"follow","query":"after=..."}   out  {"answered":{"status":200,"first":"..."}}
//        and "list":"gauges" for the list of gauges, where it says nothing the sightings
//        and "room":600 where the story says how many sent records the process has room for
//   in   {"do":"next"}                         out  {"sent":"..."} | {"over":true} | {"failed":"..."}
//   in   {"do":"hang-up"}                      out  {"hung":true}
//
//   out  {"ask":"now"}                         in   {"now":1767614400000}
//   out  {"ask":"wait","milliseconds":2000}    in   {"waited":true}, or false for a wait with no end
//   out  {"ask":"follow","limit":200,"after":{"id":"...","createdAt":"..."}}
//                                              in   {"records":[...]}
//        and "ask":"changed" for the same in the order they were last changed

use std::future::Future;
use std::io::{BufRead, Write};
use std::pin::Pin;
use std::sync::Arc;

use golden_rust::followed::app::{Arrived, FollowClock, Following, Unrecorded};
use golden_rust::followed::resources::gauges::handlers::{
    self as gauges, GaugeEvents, GaugeFollowed, GaugeFollowers, GaugeNext,
};
use golden_rust::followed::resources::gauges::model::Gauge;
use golden_rust::followed::resources::gauges::repository::{
    GaugeFollowQuery, GaugeListQuery, GaugePage, GaugeRepository, GaugeStorageError,
};
use golden_rust::followed::resources::sightings::handlers::{
    self as sightings, SightingEvents, SightingFollowed, SightingFollowers, SightingNext,
};
use golden_rust::followed::resources::sightings::model::Sighting;
use golden_rust::followed::resources::sightings::repository::{
    SightingFollowQuery, SightingListQuery, SightingPage, SightingRepository, SightingStorageError,
};
use serde_json::{Value, json};

/// The lines to whoever started this, and from them.
fn say(line: &Value) {
    let mut out = std::io::stdout().lock();

    writeln!(out, "{line}").expect("a line written");
    out.flush().expect("a line sent");
}

/// The next line, or nothing once there are no more.
fn heard() -> Option<Value> {
    let mut line = String::new();

    match std::io::stdin().lock().read_line(&mut line) {
        Ok(read) if read > 0 => serde_json::from_str(&line).ok(),
        _ => None,
    }
}

/// Asks, and waits for the answer.
fn ask(question: Value) -> Value {
    say(&question);
    heard().unwrap_or(Value::Null)
}

/// The clock and the repository of a story: both are whoever started this.
#[derive(Clone, Copy)]
struct Told;

impl FollowClock for Told {
    fn now(&self) -> f64 {
        ask(json!({ "ask": "now" }))["now"]
            .as_f64()
            .unwrap_or(f64::NAN)
    }

    fn wait(&self, milliseconds: f64) -> Pin<Box<dyn Future<Output = ()> + Send>> {
        // Asked when the wait begins, as a wait is counted from then. One with
        // no end is how a story leaves out the life of a connection.
        if ask(json!({ "ask": "wait", "milliseconds": milliseconds }))["waited"] == true {
            Box::pin(std::future::ready(()))
        } else {
            Box::pin(std::future::pending())
        }
    }
}

impl SightingRepository for Told {
    // A story follows and does nothing else.
    async fn list(&self, _query: SightingListQuery) -> Result<SightingPage, SightingStorageError> {
        Ok(SightingPage {
            items: Vec::new(),
            total: 0,
            next: None,
        })
    }

    async fn follow(
        &self,
        query: SightingFollowQuery,
    ) -> Result<Vec<Sighting>, SightingStorageError> {
        let after = query.after.map(|place| (place.key, place.held));

        Ok(found("follow", query.limit, after)?)
    }
}

impl GaugeRepository for Told {
    async fn list(&self, _query: GaugeListQuery) -> Result<GaugePage, GaugeStorageError> {
        Ok(GaugePage {
            items: Vec::new(),
            total: 0,
            next: None,
        })
    }

    async fn follow(&self, query: GaugeFollowQuery) -> Result<Vec<Gauge>, GaugeStorageError> {
        let after = query.after.map(|place| (place.key, place.held));

        Ok(found("follow", query.limit, after)?)
    }

    async fn changed(&self, query: GaugeFollowQuery) -> Result<Vec<Gauge>, GaugeStorageError> {
        let after = query.after.map(|place| (place.key, place.held));

        Ok(found("changed", query.limit, after)?)
    }
}

/// What a statement finds: the story says. A place is told as the TypeScript
/// repository is handed one: the key, and what the order reads, side by side.
fn found<Record: serde::de::DeserializeOwned>(
    statement: &str,
    limit: usize,
    after: Option<(String, serde_json::Map<String, Value>)>,
) -> Result<Vec<Record>, serde_json::Error> {
    let after = after.map(|(key, mut held)| {
        held.insert("id".to_string(), Value::from(key));
        Value::Object(held)
    });
    let answer = ask(json!({ "ask": statement, "limit": limit, "after": after }));

    serde_json::from_value(answer["records"].clone())
}

/// The connection that is open, of whichever list it is.
enum Open {
    Sightings(SightingEvents<Told, Unrecorded>),
    Gauges(GaugeEvents<Told, Unrecorded>),
}

/// The process a story has to itself: one connection is open at a time, so the
/// room a story says there is, is all this one's. Nobody is asked who they are
/// here, and a connection with no name has half of what a process remembers. So
/// the process is given twice what the story says.
fn alone(room: Option<u64>) -> Following {
    let following = Following::default().timed_by(Told);

    match room {
        None => following,
        Some(room) => following.remembering(
            usize::try_from(room)
                .unwrap_or(usize::MAX)
                .saturating_mul(2),
        ),
    }
}

fn main() {
    // One thread, and no timer: every wait is the story's.
    let runtime = tokio::runtime::Builder::new_current_thread()
        .build()
        .expect("a runtime");
    let mut open: Option<Open> = None;

    while let Some(told) = heard() {
        match told["do"].as_str() {
            Some("follow") => {
                let query: Vec<(String, String)> = url::form_urlencoded::parse(
                    told["query"].as_str().unwrap_or_default().as_bytes(),
                )
                .into_owned()
                .collect();
                let arrived = Arrived {
                    request: "a".to_string(),
                    peer: None,
                    claimed: None,
                };
                let following = alone(told["room"].as_u64());
                // The status and the first batch, or what went wrong. With nothing to
                // give the rest, the list was closed at once.
                let (answered, events) = if told["list"] == "gauges" {
                    match runtime.block_on(gauges::follow(
                        &GaugeFollowers::new(following),
                        Arc::new(Told),
                        Unrecorded,
                        &query,
                        arrived,
                    )) {
                        Ok(GaugeFollowed::Events(first, events)) => {
                            (Ok((200, first)), events.map(Open::Gauges))
                        }
                        Ok(other) => (Ok((other.status(), String::new())), None),
                        Err(error) => (Err(error.to_string()), None),
                    }
                } else {
                    match runtime.block_on(sightings::follow(
                        &SightingFollowers::new(following),
                        Arc::new(Told),
                        Unrecorded,
                        &query,
                        arrived,
                    )) {
                        Ok(SightingFollowed::Events(first, events)) => {
                            (Ok((200, first)), events.map(Open::Sightings))
                        }
                        Ok(other) => (Ok((other.status(), String::new())), None),
                        Err(error) => (Err(error.to_string()), None),
                    }
                };

                open = events;
                say(&match answered {
                    Ok((status, first)) => {
                        json!({ "answered": { "status": status, "first": first } })
                    }
                    Err(error) => json!({ "answered": { "status": 500, "error": error } }),
                });
            }
            Some("next") => say(&match open.take() {
                None => json!({ "over": true }),
                Some(Open::Sightings(events)) => match runtime.block_on(events.next()) {
                    SightingNext::Sent(events, text) => {
                        open = Some(Open::Sightings(events));
                        json!({ "sent": text })
                    }
                    SightingNext::Over => json!({ "over": true }),
                    SightingNext::Failed(error) => json!({ "failed": error.to_string() }),
                },
                Some(Open::Gauges(events)) => match runtime.block_on(events.next()) {
                    GaugeNext::Sent(events, text) => {
                        open = Some(Open::Gauges(events));
                        json!({ "sent": text })
                    }
                    GaugeNext::Over => json!({ "over": true }),
                    GaugeNext::Failed(error) => json!({ "failed": error.to_string() }),
                },
            }),
            Some("hang-up") => {
                // A hang-up is the connection dropped, and nothing else.
                open = None;
                say(&json!({ "hung": true }));
            }
            _ => break,
        }
    }
}
