// Where the server listens, how long it gives a request and how long it
// takes to leave, as the environment says. This file is yours.
//
//     PORT                     the port. Default 3000, and 0 for any free one
//     HOST                     the address, as numbers. Left unset, every
//                              address this machine has (0.0.0.0), which is
//                              what a container needs: one that listened on
//                              its own loopback alone could be reached by
//                              nobody outside it. `cargo run` sets 127.0.0.1
//                              (`.cargo/config.toml`), so that a server being
//                              worked on answers this machine and no other
//     REQUEST_TIMEOUT_SECONDS  how long one request may take. Default 30. See
//                              `src/timeout.rs` for what happens after
//     DRAIN_SECONDS            how long it goes on answering after it is told
//                              to stop. Default 0, which is to stop at once.
//                              See `asked_to_stop` in `src/main.rs` for what
//                              it is for
//
// They are read once, when the server starts, and a value that cannot be what
// its name says stops it there with a line that says so. The alternative is a
// server that listens somewhere nobody meant: a PORT that could not be read,
// taken for 3000 without a word. Or one that drops requests each time it is
// replaced: a DRAIN_SECONDS that is no number, taken for none.
//
// A setting that is there and empty is one nobody set, as a compose file or a
// ConfigMap hands on a name with nothing in it. (`DATABASE_URL` is the one
// exception, in `src/database.rs`, which says why.) One that is there and is
// not text is refused, whichever setting it is: see `Environment`.
//
// The service this project could have been created as in TypeScript reads the
// same four names, gives them the same defaults and refuses the same values
// in the same words. Keep them alike if you change one: whoever deploys both
// should have one thing to learn.

use std::ffi::OsString;
use std::fmt::Display;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::Mutex;
use std::time::Duration;

/// The environment every setting is read from, in `src/main.rs`.
///
/// To whatever reads a setting it is text, or it is not there. An
/// environment can hold a third thing: a value that is not text at all,
/// bytes that are not UTF-8 on Linux, which is what a secret made from the wrong file
/// hands a container. It must not pass for either of the two. Taken for not
/// there, a `DATABASE_URL` like that starts a server that keeps its records
/// in memory, and a `HOST` like that one that listens on every address.
///
/// So a reader is told it is not there, and its name is kept. `all_text` is
/// asked after each reading and before what was read is believed, and
/// refuses over every name that was kept. That it is asked for, and not left
/// to each reader, is what makes it hold for a setting added tomorrow.
#[derive(Default)]
pub struct Environment {
    not_text: Mutex<Vec<String>>,
}

impl Environment {
    /// A setting, as the environment holds it.
    pub fn setting(&self, name: &str) -> Option<String> {
        self.text_of(name, std::env::var_os(name))
    }

    /// What `setting` makes of a value. Apart from it so that a test can
    /// hand over a value no test may put in the real environment, which
    /// every other test running beside it reads too.
    pub fn text_of(&self, name: &str, value: Option<OsString>) -> Option<String> {
        match value?.into_string() {
            Ok(text) => Some(text),
            Err(_) => {
                // A lock that was held by something that panicked still
                // holds what was kept before it did.
                let mut not_text = self
                    .not_text
                    .lock()
                    .unwrap_or_else(|held| held.into_inner());

                if !not_text.iter().any(|kept| kept == name) {
                    not_text.push(name.to_string());
                }

                None
            }
        }
    }

    /// Refuses, with a line for each, over the settings read so far that
    /// were there and were not text.
    pub fn all_text(&self) -> Result<(), String> {
        let not_text = self
            .not_text
            .lock()
            .unwrap_or_else(|held| held.into_inner());

        if not_text.is_empty() {
            Ok(())
        } else {
            Err(not_text
                .iter()
                .map(|name| {
                    format!(
                        "{name} is set to something that is not text: what it holds is not valid Unicode. It is not taken for unset. Set it again, or unset it."
                    )
                })
                .collect::<Vec<String>>()
                .join("\n"))
        }
    }
}

/// Where to listen, how long a request is given, and how long the server
/// takes to leave.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Serving {
    pub port: u16,
    /// The address to listen on. `None` is every address this machine has.
    pub host: Option<IpAddr>,
    /// How long one request may take.
    pub request_timeout: Duration,
    /// How long it goes on answering after it is told to stop.
    pub drain: Duration,
}

impl Serving {
    /// The address and the port, as one thing to listen on.
    pub fn address(&self) -> SocketAddr {
        SocketAddr::new(
            self.host.unwrap_or(IpAddr::V4(Ipv4Addr::UNSPECIFIED)),
            self.port,
        )
    }
}

const DEFAULT_PORT: u16 = 3000;
const DEFAULT_REQUEST_TIMEOUT_SECONDS: u32 = 30;

/// The longest a request may be given: an hour. A limit here is what catches
/// the number written in milliseconds, which would otherwise be eight hours
/// and no limit at all to anybody waiting.
const MAX_REQUEST_TIMEOUT_SECONDS: u32 = 3600;

/// The longest the server may go on answering after it is told to stop: an
/// hour, the same as a request may be given, so that there is one bound to
/// learn. Nothing in front of a server needs longer to hear that it is
/// leaving: an hour is also the longest a load balancer of AWS's can be told
/// to go on with a target that is being taken away. And a limit is what
/// catches the number written in milliseconds: 5000, meant as five seconds,
/// would be a server that takes over eighty minutes to stop, each time it is
/// replaced.
///
/// What it cannot catch is a number longer than the server is given to stop
/// in (`terminationGracePeriodSeconds`, on Kubernetes), which ends the
/// process part of the way through: the server is not told that number.
const MAX_DRAIN_SECONDS: u32 = 3600;

/// A setting with what a file leaves around one let go, or `None` when nobody
/// set it.
fn said(setting: &dyn Fn(&str) -> Option<String>, name: &str) -> Option<String> {
    setting(name)
        .map(|value| value.trim_matches([' ', '\t', '\r', '\n']).to_string())
        .filter(|value| !value.is_empty())
}

/// A value as it is shown in a refusal: in quotes, with whatever would not
/// show written out. As JSON writes text, which is how the TypeScript service
/// shows the same value.
fn shown(value: &str) -> String {
    serde_json::Value::from(value).to_string()
}

/// A whole number written in digits and nothing else. Not `str::parse`
/// alone, which takes a `+` in front, and so not the same numbers another
/// language's parser takes.
fn whole(text: &str) -> Option<u32> {
    ((1..=9).contains(&text.len()) && text.bytes().all(|byte| byte.is_ascii_digit()))
        .then(|| text.parse().ok())
        .flatten()
}

/// The port alone: what `health` needs to find the server with.
pub fn port_from(setting: &dyn Fn(&str) -> Option<String>) -> Result<u16, String> {
    let Some(text) = said(setting, "PORT") else {
        return Ok(DEFAULT_PORT);
    };

    whole(&text)
        .and_then(|port| u16::try_from(port).ok())
        .ok_or_else(|| {
            format!(
                "PORT is {}. It is the port to listen on: a whole number from 0 to 65535, where 0 is any free one. Leave it unset for {DEFAULT_PORT}.",
                shown(&text)
            )
        })
}

/// An address and never a name. `localhost` is two addresses on most
/// machines, and which of them a server ends up on is the resolver's choice:
/// the one a client then tries first may be the other.
fn host_from(setting: &dyn Fn(&str) -> Option<String>) -> Result<Option<IpAddr>, String> {
    let Some(text) = said(setting, "HOST") else {
        return Ok(None);
    };

    text.parse().map(Some).map_err(|_| {
        format!(
            "HOST is {}. It is the address to listen on, written as numbers: 127.0.0.1 for this machine alone, 0.0.0.0 for every address it has. Leave it unset for every address.",
            shown(&text)
        )
    })
}

fn request_timeout_from(setting: &dyn Fn(&str) -> Option<String>) -> Result<Duration, String> {
    let Some(text) = said(setting, "REQUEST_TIMEOUT_SECONDS") else {
        return Ok(Duration::from_secs(DEFAULT_REQUEST_TIMEOUT_SECONDS.into()));
    };

    whole(&text)
        .filter(|seconds| (1..=MAX_REQUEST_TIMEOUT_SECONDS).contains(seconds))
        .map(|seconds| Duration::from_secs(seconds.into()))
        .ok_or_else(|| {
            format!(
                "REQUEST_TIMEOUT_SECONDS is {}. It is how long one request may take, in whole seconds: from 1 to {MAX_REQUEST_TIMEOUT_SECONDS}. Leave it unset for {DEFAULT_REQUEST_TIMEOUT_SECONDS}.",
                shown(&text)
            )
        })
}

/// Whole seconds, and 0 for none, which is what unset is. A value that is no
/// number is refused and not taken for 0: taken for 0, the server stops at
/// once and without a word where somebody set it to wait.
fn drain_from(setting: &dyn Fn(&str) -> Option<String>) -> Result<Duration, String> {
    let Some(text) = said(setting, "DRAIN_SECONDS") else {
        return Ok(Duration::ZERO);
    };

    whole(&text)
        .filter(|seconds| *seconds <= MAX_DRAIN_SECONDS)
        .map(|seconds| Duration::from_secs(seconds.into()))
        .ok_or_else(|| {
            format!(
                "DRAIN_SECONDS is {}. It is how long to go on answering after being told to stop, in whole seconds: from 0 to {MAX_DRAIN_SECONDS}, where 0 is to stop at once. Leave it unset for 0.",
                shown(&text)
            )
        })
}

/// What the environment says of where to listen and for how long, or one line
/// for each setting that cannot be what its name says. Every setting is read,
/// so that a start with two of them wrong says both.
pub fn settings_from(setting: &dyn Fn(&str) -> Option<String>) -> Result<Serving, Vec<String>> {
    match (
        port_from(setting),
        host_from(setting),
        request_timeout_from(setting),
        drain_from(setting),
    ) {
        (Ok(port), Ok(host), Ok(request_timeout), Ok(drain)) => Ok(Serving {
            port,
            host,
            request_timeout,
            drain,
        }),
        (port, host, request_timeout, drain) => {
            Err([port.err(), host.err(), request_timeout.err(), drain.err()]
                .into_iter()
                .flatten()
                .collect())
        }
    }
}

/// Which address a server is listening at, in words, for the line it prints
/// when it starts: the line says the port, and this is the other half of
/// where.
pub fn listening_at(host: Option<IpAddr>) -> String {
    match host {
        Some(host) => format!("at {host}"),
        None => "at every address this machine has".to_string(),
    }
}

/// What to say when the port could not be listened on: most often one that is
/// taken, or a HOST that is an address of some other machine.
pub fn unbound(serving: &Serving, cause: &dyn Display) -> String {
    format!(
        "Cannot listen {}, port {} ({cause}). HOST has to be an address this machine has, and PORT a port nothing else has taken.",
        listening_at(serving.host),
        serving.port
    )
}

#[cfg(test)]
mod tests {
    use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
    use std::time::Duration;

    use super::{Environment, Serving, listening_at, port_from, settings_from, unbound};

    /// A value that is not text, as this kind of machine can hold one.
    #[cfg(unix)]
    fn not_text() -> std::ffi::OsString {
        std::os::unix::ffi::OsStringExt::from_vec(vec![b'1', 0xff])
    }

    /// A value that is not text, as this kind of machine can hold one.
    #[cfg(windows)]
    fn not_text() -> std::ffi::OsString {
        std::os::windows::ffi::OsStringExt::from_wide(&[0x31, 0xd800])
    }

    // Read as unset by the reader, which is all a reader can be told, and
    // refused by name all the same. Without the second half a HOST like this
    // one is every address, and a DATABASE_URL like it is no database.
    #[cfg(any(unix, windows))]
    #[test]
    fn a_setting_that_is_not_text_is_refused_and_not_taken_for_unset() {
        let environment = Environment::default();

        assert_eq!(environment.text_of("PORT", None), None);
        assert_eq!(
            environment.text_of("PORT", Some("8080".into())),
            Some("8080".to_string())
        );
        assert_eq!(environment.all_text(), Ok(()));

        assert_eq!(environment.text_of("HOST", Some(not_text())), None);
        assert_eq!(environment.text_of("DATABASE_URL", Some(not_text())), None);
        // Asked for twice, said once.
        assert_eq!(environment.text_of("HOST", Some(not_text())), None);

        assert_eq!(
            environment.all_text(),
            Err([
                "HOST is set to something that is not text: what it holds is not valid Unicode. It is not taken for unset. Set it again, or unset it.",
                "DATABASE_URL is set to something that is not text: what it holds is not valid Unicode. It is not taken for unset. Set it again, or unset it.",
            ]
            .join("\n"))
        );
    }

    /// An environment that holds exactly what is given.
    fn holding(settings: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        move |name| {
            settings
                .iter()
                .find(|(named, _)| *named == name)
                .map(|(_, value)| value.to_string())
        }
    }

    const UNSET: Serving = Serving {
        port: 3000,
        host: None,
        request_timeout: Duration::from_secs(30),
        drain: Duration::ZERO,
    };

    #[test]
    fn each_setting_nobody_set_has_a_default() {
        assert_eq!(settings_from(&holding(&[])), Ok(UNSET));
        // There and empty is what a file that names a setting and gives it
        // nothing hands on: nobody set it.
        assert_eq!(
            settings_from(&holding(&[
                ("PORT", ""),
                ("HOST", " "),
                ("REQUEST_TIMEOUT_SECONDS", ""),
                ("DRAIN_SECONDS", "\t")
            ])),
            Ok(UNSET)
        );
        assert_eq!(UNSET.address().to_string(), "0.0.0.0:3000");
    }

    #[test]
    fn it_takes_a_port_an_address_and_a_number_of_seconds() {
        assert_eq!(
            settings_from(&holding(&[
                ("PORT", "0"),
                ("HOST", "127.0.0.1"),
                ("REQUEST_TIMEOUT_SECONDS", "5"),
                ("DRAIN_SECONDS", " 15 ")
            ])),
            Ok(Serving {
                port: 0,
                host: Some(IpAddr::V4(Ipv4Addr::LOCALHOST)),
                request_timeout: Duration::from_secs(5),
                drain: Duration::from_secs(15),
            })
        );
        assert_eq!(
            settings_from(&holding(&[("PORT", " 8080 "), ("HOST", "::1")])),
            Ok(Serving {
                port: 8080,
                host: Some(IpAddr::V6(Ipv6Addr::LOCALHOST)),
                ..UNSET
            })
        );
        assert_eq!(port_from(&holding(&[("PORT", "65535")])), Ok(65535));
    }

    #[test]
    fn a_port_that_is_no_port_is_refused() {
        for port in ["http", "80.0", "-1", "+80", "65536", "0x50", "8e1", "80 80"] {
            assert_eq!(
                settings_from(&holding(&[("PORT", port)])),
                Err(vec![format!(
                    "PORT is \"{port}\". It is the port to listen on: a whole number from 0 to 65535, where 0 is any free one. Leave it unset for 3000."
                )])
            );
        }
    }

    // A name is refused too, `localhost` with the rest: it is two addresses
    // on most machines, and which one a server ends up on is not the
    // server's choice.
    #[test]
    fn a_host_that_is_not_an_address_is_refused() {
        for host in [
            "localhost",
            "127.0.0.1:3000",
            "256.0.0.1",
            "127.1",
            "fe80::1%eth0",
            "[::1]",
            "*",
        ] {
            assert_eq!(
                settings_from(&holding(&[("HOST", host)])),
                Err(vec![format!(
                    "HOST is \"{host}\". It is the address to listen on, written as numbers: 127.0.0.1 for this machine alone, 0.0.0.0 for every address it has. Leave it unset for every address."
                )])
            );
        }
    }

    #[test]
    fn a_request_timeout_that_is_no_number_of_seconds_is_refused() {
        for seconds in ["0", "3601", "30s", "1.5", "-30"] {
            assert_eq!(
                settings_from(&holding(&[("REQUEST_TIMEOUT_SECONDS", seconds)])),
                Err(vec![format!(
                    "REQUEST_TIMEOUT_SECONDS is \"{seconds}\". It is how long one request may take, in whole seconds: from 1 to 3600. Leave it unset for 30."
                )])
            );
        }
    }

    // 0 is a time, the one that is to stop at once, and so is the hour at
    // the other end. What was taken for 0 without a word is refused: a
    // server set to wait that does not is one that drops requests each time
    // it is replaced, and says nothing of why.
    #[test]
    fn a_drain_that_is_no_number_of_seconds_is_refused_and_not_taken_for_none() {
        for (seconds, drain) in [("0", 0), ("5", 5), ("3600", 3600)] {
            assert_eq!(
                settings_from(&holding(&[("DRAIN_SECONDS", seconds)])),
                Ok(Serving {
                    drain: Duration::from_secs(drain),
                    ..UNSET
                })
            );
        }

        for seconds in ["3601", "5000", "5s", "0.5", "-1", "+5", "1e1", "five"] {
            assert_eq!(
                settings_from(&holding(&[("DRAIN_SECONDS", seconds)])),
                Err(vec![format!(
                    "DRAIN_SECONDS is \"{seconds}\". It is how long to go on answering after being told to stop, in whole seconds: from 0 to 3600, where 0 is to stop at once. Leave it unset for 0."
                )])
            );
        }
    }

    #[test]
    fn every_setting_that_is_wrong_is_said_and_not_the_first_alone() {
        assert_eq!(
            settings_from(&holding(&[
                ("PORT", "http"),
                ("HOST", "localhost"),
                ("REQUEST_TIMEOUT_SECONDS", "0"),
                ("DRAIN_SECONDS", "soon")
            ]))
            .map_err(|problems| problems.len()),
            Err(4)
        );
    }

    #[test]
    fn where_it_listens_is_said_in_words() {
        assert_eq!(listening_at(None), "at every address this machine has");
        assert_eq!(
            listening_at(Some(IpAddr::V4(Ipv4Addr::LOCALHOST))),
            "at 127.0.0.1"
        );
        assert_eq!(
            unbound(
                &Serving {
                    host: Some(IpAddr::V4(Ipv4Addr::new(192, 0, 2, 1))),
                    ..UNSET
                },
                &"no such address"
            ),
            "Cannot listen at 192.0.2.1, port 3000 (no such address). HOST has to be an address this machine has, and PORT a port nothing else has taken."
        );
    }
}
