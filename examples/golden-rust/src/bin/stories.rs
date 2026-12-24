// Not generated. The generated handlers of a followed list (followed/, the
// sightings), run as a service would run them, with everything they would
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
//        and "room":600 where the story says how many sent records the process has room for
//   in   {"do":"next"}                         out  {"sent":"..."} | {"over":true} | {"failed":"..."}
//   in   {"do":"hang-up"}                      out  {"hung":true}
//
//   out  {"ask":"now"}                         in   {"now":1767614400000}
//   out  {"ask":"wait","milliseconds":2000}    in   {"waited":true}, or false for a wait with no end
//   out  {"ask":"follow","limit":200,"after":{"id":"...","createdAt":"..."}}
//                                              in   {"records":[...]}

use std::future::Future;
use std::io::{BufRead, Write};
use std::pin::Pin;
use std::sync::Arc;

use golden_rust::followed::app::{Arrived, FollowClock, Following, Unrecorded};
use golden_rust::followed::resources::sightings::handlers::{
    SightingEvents, SightingFollowed, SightingFollowers, SightingNext, follow,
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
        // A place as the TypeScript repository is handed one: the key, and what
        // the order reads, side by side.
        let after = query.after.map(|place| {
            let mut after = place.held;

            after.insert("id".to_string(), Value::from(place.key));
            Value::Object(after)
        });
        let answer = ask(json!({ "ask": "follow", "limit": query.limit, "after": after }));

        Ok(serde_json::from_value(answer["records"].clone())?)
    }
}

fn main() {
    // One thread, and no timer: every wait is the story's.
    let runtime = tokio::runtime::Builder::new_current_thread()
        .build()
        .expect("a runtime");
    let mut open: Option<SightingEvents<Told, Unrecorded>> = None;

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
                // A process to itself, for each story: one connection is open at a time,
                // so the room a story says there is, is all this one's. Nobody is asked
                // who they are here, and a connection with no name has half of what a
                // process remembers. So the process is given twice what the story says.
                let following = Following::default().timed_by(Told);
                let followers = SightingFollowers::new(match told["room"].as_u64() {
                    None => following,
                    Some(room) => following.remembering(
                        usize::try_from(room)
                            .unwrap_or(usize::MAX)
                            .saturating_mul(2),
                    ),
                });
                let answered = runtime.block_on(follow(
                    &followers,
                    Arc::new(Told),
                    Unrecorded,
                    &query,
                    arrived,
                ));

                say(&match answered {
                    Ok(SightingFollowed::Events(first, events)) => {
                        // With nothing to give the rest, the list was closed at once.
                        open = events;
                        json!({ "answered": { "status": 200, "first": first } })
                    }
                    Ok(other) => json!({ "answered": { "status": other.status() } }),
                    Err(error) => {
                        json!({ "answered": { "status": 500, "error": error.to_string() } })
                    }
                });
            }
            Some("next") => say(&match open.take() {
                None => json!({ "over": true }),
                Some(events) => match runtime.block_on(events.next()) {
                    SightingNext::Sent(events, text) => {
                        open = Some(events);
                        json!({ "sent": text })
                    }
                    SightingNext::Over => json!({ "over": true }),
                    SightingNext::Failed(error) => json!({ "failed": error.to_string() }),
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
