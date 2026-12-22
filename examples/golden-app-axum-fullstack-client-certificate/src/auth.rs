// How this service finds out who is calling: by the certificate the caller's
// connection was made with (a smart card's, for one), as the proxy in front
// of this service reports it.
//
// This service never sees the certificate. A proxy does: a gateway, an
// Ingress controller, a cloud's load balancer. It ends the TLS connection,
// asks the client for a certificate, checks that an authority it trusts
// signed it and that it has not expired or been revoked, and passes the
// request on with headers that say whose certificate it was and who issued
// it. All this file does is read those headers.
//
// So this service believes headers, and whoever can put one in front of it
// is whoever they say they are. Two things have to be true where it runs, and
// neither can be checked from in here:
//
//   - Nothing but that proxy reaches this service. On Kubernetes that is
//     `deploy/kubernetes/base/network.yaml`, which lets nothing in, and one
//     policy that lets the proxy in and names nothing wider
//     (`deploy/kubernetes/base/identity.yaml`). It is also a cluster that
//     enforces policies: the README has the line that tells.
//   - The proxy writes these headers itself on every request, over whatever
//     a client sent under the same names. Not every proxy says that it does,
//     so find out, for each header this file is told to read. Send a request
//     through the proxy with the subject's header already set to somebody
//     else, and ask `/whoami` who it took you for. Then send one with the
//     issuer's header set to an issuer on your list, from a certificate that
//     issuer did not sign: a proxy that writes the subject and no issuer
//     leaves the issuer for the caller to choose, and the list checks
//     nothing. The same for the verdict's header, where one is read. A proxy
//     that passes a client's header through unchanged lets a client name
//     itself. One that adds its own beside the client's is caught here: a
//     header that arrives twice is read as one that did not arrive (the
//     generated routes see to that, in `src/resources/<name>/routes.rs`),
//     and the caller is nobody.
//
// What the generated routes hand this file is a header's value only when it
// arrived once and holds nothing but printable ASCII, spaces and tabs.
// Anything else is a header that was not sent. The spaces and tabs at its
// ends are let go here, and nothing else is: what is left is compared whole.
//
// Who may do what once a caller is known is not decided here. It is in
// formation.config.json, as each resource's "access", and is enforced by the
// generated handlers (`src/resources/<name>/handlers.rs`).
//
// The settings, read from the environment when the server starts:
//
//   CLIENT_CERT_SUBJECT_HEADER   required. The header the proxy puts the
//                                certificate's subject in. For an AWS
//                                Application Load Balancer that verifies:
//                                X-Amzn-Mtls-Clientcert-Subject
//                                For nginx as an Ingress controller:
//                                ssl-client-subject-dn
//   CLIENT_CERT_ISSUER_HEADER    with the next, or not at all. The header the
//                                proxy puts the certificate's issuer in: the
//                                authority that signed it. For an AWS
//                                Application Load Balancer that verifies:
//                                X-Amzn-Mtls-Clientcert-Issuer
//                                For nginx as an Ingress controller:
//                                ssl-client-issuer-dn
//   CLIENT_CERT_ISSUERS          with the one before, or not at all. The
//                                issuers whose certificates sign people in,
//                                as a JSON list of their names. See
//                                `issuers_in` below, and "Who issued it".
//   CLIENT_CERT_VERIFIED_HEADER  optional. The header in which the proxy says
//                                whether the certificate held, for a proxy
//                                that can pass a request on either way. For
//                                nginx: ssl-client-verify
//   CLIENT_CERT_VERIFIED_VALUE   optional. What that header says of a
//                                certificate that held. Default `SUCCESS`,
//                                which is nginx's word for it.
//   CLIENT_CERT_ROLES            optional. Who has which roles, as JSON. See
//                                `roles_in` below.
//
// The subject is taken whole, exactly as the proxy wrote it, and is who the
// caller is from then on: in the record of who changed what, and in the
// roles. On a smart card it may look like
//
//   CN=DOE.JANE.Q.1234567890,OU=STAFF,OU=PKI,OU=Example,O=Example Agency,C=US
//
// It is not taken apart to find a name or a number in it. How a subject is
// written out differs from one proxy to the next (which end it starts from,
// what separates the parts, how a comma inside a part is escaped), and a
// reader that gets one of those wrong takes one person for another. It also
// means the roles are written for one proxy: change the proxy, and look at
// what `/whoami` says before trusting that they still match.
//
// Who issued it
//
// A subject is only a name, and it is the issuer that makes it somebody's.
// The proxy lets through every certificate signed by any authority in its
// trust bundle, and anybody an authority signs for can be given any subject
// that authority cares to write. So a bundle of more than one authority (an
// organisation's and a partner's, or the authorities for people beside the ones for
// email, devices and software under the same root) is a bundle in which a
// certificate from the wrong one, carrying Jane's subject, is Jane, with
// Jane's roles. Take it that the proxy does not tell the difference: what a
// certificate is for is written in it, and nothing here has seen a load
// balancer read that. It checks the signature.
//
// `CLIENT_CERT_ISSUERS` is what tells it here. With it set, a caller is
// somebody only when the issuer the proxy names is one of the names listed,
// compared whole and exactly, spaces and tabs at either end aside. A
// certificate from any other issuer, or a request that names none, is
// nobody's, whatever subject it carries. The issuer a caller was let in
// under is then part of who they are: `/whoami` answers with it, and it is
// on the record of everything they change.
//
// Who somebody is stays the subject, and the roles are still written against
// the subject alone. A person keeps their subject when their card is issued
// again by another of the listed authorities, which is how an organisation with several
// authorities for people works, and their roles must not lapse the day it is.
//
// A name on the list is the issuer exactly as this proxy writes it, for the
// reason a subject is. To find it: list what you expect, sign in with a real
// certificate, and ask `/whoami`. An answer that names you has the issuer in
// it, as it matched. An answer of nobody means the name as listed is not the
// name as written, and the server has said so on its standard error, with the
// name as the proxy wrote it, to be copied from there. It says so once for
// each name, and for the first twenty names: somebody with a certificate
// from another authority cannot fill the output by asking again. A name that
// never matches signs nobody in. It never signs everybody in.
//
// What it is not is a second check of the signature. The issuer is a name the
// proxy read off the certificate it verified, so an authority in the bundle
// that signs for a subordinate under one of the listed names is believed as
// that name. Keep the bundle to authorities that would not.
//
// With both settings left unset the issuer is not read, and a caller is
// whoever the subject says. That is right for exactly one arrangement: a
// proxy whose trust bundle holds one authority, which signs for nothing but
// the people meant to sign in. It is an assumption about the proxy that
// nothing here can check, so say whose certificates count wherever the
// bundle is, or could come to be, more than that. The server says which of
// the two it is doing when it starts (`said_at_start`), so that the
// assumption is on its standard error and not only in this comment.
//
// What this does not read: Envoy's `x-forwarded-client-cert`, which holds
// several things in one header. Behind Envoy, either have it set headers of
// the subject and the issuer alone, or take that header apart here.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};

use serde_json::Value;

use crate::app::{Caller, Identify, IdentifyError};

/// The header that says whether the certificate held, and what it says of one that did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Verified {
    pub header: String,
    pub value: String,
}

/// Whose certificates sign people in: the header the certificate's issuer is
/// in, and the issuers taken, each exactly as the proxy writes it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Issuers {
    pub header: String,
    pub listed: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Settings {
    /// The header the certificate's subject is in.
    pub subject_header: String,
    /// Where the proxy gives its verdict, for one that passes a request on either way.
    pub verified: Option<Verified>,
    /// Whose certificates count. With none, the issuer is not read at all,
    /// which is for a proxy that trusts one authority and no other: see "Who
    /// issued it" above.
    pub issuers: Option<Issuers>,
    /// Who has which roles, by subject. Nobody who is not listed has any.
    pub roles: HashMap<String, Vec<String>>,
}

/// A header's value with the spaces and tabs at its ends let go, which is all
/// a proxy pads one with. Not `trim()`: that also takes off a next-line
/// character and a dozen others, and what counts as one differs from one
/// language to the next. The TypeScript output of this file lets go of these
/// two and nothing else, and the two must not take one request for two
/// people.
fn trimmed(value: &str) -> &str {
    value.trim_matches([' ', '\t'])
}

/// How many issuers the server says it turned a certificate away for, in one
/// run.
pub const TURNED_AWAY_SHOWN: usize = 20;

/// The issuers the server has already said it turned a certificate away for,
/// so that it cannot be made to say it without end. Anybody holding a
/// certificate from an authority in the proxy's bundle that is not on the
/// list sets the line off, with every request they care to send, and the
/// proxy has vouched for them. So each issuer is said once, and after
/// `TURNED_AWAY_SHOWN` of them one line says the rest will not be, which is
/// all a request can then add to the output. What the line is for needs no
/// more than that: whoever runs the service is looking for one name, the
/// first time it turns up.
///
/// This is the one thing here that changes after it is made, and it is kept
/// behind `line_for`. It is shared and not copied, like the settings: every
/// resource's routes hold a copy of what identifies callers, and they count
/// together. It holds `TURNED_AWAY_SHOWN` names and one more, however many
/// are sent.
#[derive(Debug, Clone, Default)]
pub struct TurnedAway(Arc<Mutex<Vec<String>>>);

impl TurnedAway {
    /// The line to write of a certificate turned away for this issuer (empty
    /// when none could be read), or `None` when it has been said already or
    /// no more are being said. Public so a test can count them.
    pub fn line_for(&self, issuer: &str) -> Option<String> {
        // A lock that another thread panicked under still guards a list that
        // is whole: a name was pushed or it was not.
        let mut told = self.0.lock().unwrap_or_else(PoisonError::into_inner);

        if told.len() > TURNED_AWAY_SHOWN || told.iter().any(|said| said == issuer) {
            return None;
        }

        told.push(issuer.to_string());

        Some(if told.len() > TURNED_AWAY_SHOWN {
            no_more_turned_away(TURNED_AWAY_SHOWN)
        } else {
            turned_away(issuer)
        })
    }
}

/// Who sent a request, by the certificate the proxy says it came with.
///
/// The settings are shared and not copied: every resource's routes hold one
/// of these, and the list of who has which roles is as long as the people.
#[derive(Debug, Clone)]
pub struct ByCertificate {
    settings: Arc<Settings>,
    told: TurnedAway,
}

impl Identify for ByCertificate {
    /// Nobody, for a request the proxy passed on without a certificate, for
    /// one whose certificate the proxy says did not hold, and for one whose
    /// certificate was issued by an authority that is not among those the
    /// settings list.
    async fn identify(
        &self,
        header: &(dyn Fn(&str) -> Option<String> + Sync),
    ) -> Result<Caller, IdentifyError> {
        let settings = &self.settings;
        // A proxy that is asked for its verdict and gives none has not said yes.
        let held = settings.verified.as_ref().is_none_or(|verified| {
            header(&verified.header).is_some_and(|said| trimmed(&said) == verified.value)
        });
        let subject = header(&settings.subject_header)
            .map(|subject| trimmed(&subject).to_string())
            .unwrap_or_default();

        if !held || subject.is_empty() {
            return Ok(Caller::Anonymous);
        }

        let issuer = match &settings.issuers {
            // Nobody asked: the settings name no issuers.
            None => None,
            Some(issuers) => {
                let named = header(&issuers.header)
                    .map(|named| trimmed(&named).to_string())
                    .unwrap_or_default();

                // Compared whole. A name that is part of a listed one, or
                // holds one, is another authority's.
                if named.is_empty() || !issuers.listed.contains(&named) {
                    // Said, because nothing else would: the caller is told
                    // only that they are nobody, and whoever listed the
                    // issuers has no other way to learn how the proxy spells
                    // the one that was turned away. Once for each, and
                    // for so many: see `TurnedAway`.
                    if let Some(line) = self.told.line_for(&named) {
                        tracing::warn!("{line}");
                    }

                    return Ok(Caller::Anonymous);
                }

                Some(named)
            }
        };

        Ok(Caller::Identified {
            // By the subject alone, whoever issued the certificate: see "Who
            // issued it".
            roles: settings.roles.get(&subject).cloned().unwrap_or_default(),
            subject,
            issuer,
        })
    }
}

/// What the server says of a certificate it turned away for its issuer, given
/// the issuer as the proxy wrote it (empty when none could be read). The
/// issuer is written as JSON: it is text a caller's certificate carried, and
/// quoted it stays on one line and reads as what it is. Public so a test can
/// read it.
///
/// With no issuer to show, it says every way that comes about, because from
/// here they are one: a header the generated routes would not hand over is a
/// header that was not sent, whether it was missing, there twice, or there
/// with a byte in it that is not plain text.
pub fn turned_away(issuer: &str) -> String {
    if issuer.is_empty() {
        "A certificate the proxy vouched for was turned away: no issuer could be read for it from CLIENT_CERT_ISSUER_HEADER. The proxy named none, named one twice, or wrote one with a character that is not printable ASCII, which this service does not read."
            .to_string()
    } else {
        format!(
            "A certificate the proxy vouched for was turned away: its issuer is not one of CLIENT_CERT_ISSUERS. The proxy wrote it as {}.",
            Value::String(issuer.to_string())
        )
    }
}

/// What it says in place of the next one, once, and then nothing.
pub fn no_more_turned_away(shown: usize) -> String {
    format!(
        "Certificates from {shown} issuers that are not among CLIENT_CERT_ISSUERS have been turned away since this server started, and each was said once. Others are still turned away, and are no longer shown."
    )
}

/// What the server says when it starts and no issuers are listed: what it is
/// then doing, in so many words. Leaving the two settings out is allowed, and
/// is a decision about the proxy that nothing here can check, so it is said
/// every time the server starts and not left to be remembered.
pub const ANY_ISSUER: &str = "CLIENT_CERT_ISSUERS is not set: every certificate the proxy vouches for signs its holder in, whichever authority issued it. That is right only behind a proxy that trusts one authority, which issues to nobody but the people meant to sign in. To name the authorities whose certificates count, set CLIENT_CERT_ISSUER_HEADER and CLIENT_CERT_ISSUERS. See src/auth.rs.";

/// What a server with these settings says when it starts: nothing, where the
/// issuers are listed. Apart from `identify_from`, which writes it, so that a
/// test can read it.
pub fn said_at_start(settings: &Settings) -> Option<&'static str> {
    settings.issuers.is_none().then_some(ANY_ISSUER)
}

/// A way of identifying callers out of settings already read. Public so a
/// test can say what the proxy wrote and check what this service makes of it.
pub fn identify_with(settings: Settings) -> ByCertificate {
    ByCertificate {
        settings: Arc::new(settings),
        told: TurnedAway::default(),
    }
}

/// Who has which roles, out of the JSON `CLIENT_CERT_ROLES` holds. A
/// certificate says who somebody is and nothing about what they may do here,
/// so that is written down where the service is deployed, by whoever runs it:
///
/// ```text
/// {
///   "CN=DOE.JANE.Q.1234567890,OU=STAFF,OU=PKI,OU=Example,O=Example Agency,C=US": ["maintainer"],
///   "CN=ROE.SAM.T.0987654321,OU=STAFF,OU=PKI,OU=Example,O=Example Agency,C=US": ["maintainer", "auditor"]
/// }
/// ```
///
/// Each name is a subject exactly as the proxy writes it: copy it from what
/// `/whoami` answers. Somebody who is not listed is still signed in, with no
/// roles, and can do what is open to "signed-in".
///
/// It is a setting and not a file so that it arrives the way the others do:
/// on Kubernetes, one more key of the ConfigMap the rest are in, with nothing
/// to mount. It is read once, when the server starts, and a change reaches the
/// service when the service is started again. That suits a few people and a
/// prototype. Past that, this is the function to replace, with a table or a
/// directory asked per request.
///
/// It refuses anything that is not this shape: a service that guessed at who
/// may do what would be guessing in somebody's favour.
pub fn roles_in(text: &str) -> Result<HashMap<String, Vec<String>>, String> {
    let told = |why: String| format!("CLIENT_CERT_ROLES {why}. See src/auth.rs.");
    let parsed: Value = serde_json::from_str(text).map_err(|_| told("is not JSON".to_string()))?;
    let Value::Object(subjects) = parsed else {
        return Err(told(
            "is not an object of subjects, each with a list of roles".to_string(),
        ));
    };

    subjects
        .into_iter()
        .map(|(subject, roles)| {
            let names: Option<Vec<String>> = roles.as_array().and_then(|roles| {
                roles
                    .iter()
                    .map(|role| role.as_str().map(str::to_string))
                    .collect()
            });

            match names {
                Some(names) => Ok((subject, names)),
                None => Err(told(format!(
                    "gives {} something that is not a list of role names",
                    Value::String(subject)
                ))),
            }
        })
        .collect()
}

/// The issuers whose certificates sign people in, out of the JSON
/// `CLIENT_CERT_ISSUERS` holds: a list of names, each an issuer exactly as the
/// proxy writes it.
///
/// ```text
/// [
///   "CN=EXAMPLE ID CA-59,OU=PKI,OU=Example,O=Example Agency,C=US",
///   "CN=EXAMPLE ID CA-63,OU=PKI,OU=Example,O=Example Agency,C=US"
/// ]
/// ```
///
/// Those two are examples of the form and not a list to copy: which
/// authorities issue to the people who sign in here, and how this proxy
/// spells them, is found out where the service runs (see "Who issued it" at
/// the top of this file). A name is kept as written, spaces at either end
/// aside, and a certificate's issuer has to be one of them exactly.
///
/// It refuses anything that is not this shape, and a list with nothing in
/// it. A list that could not be read must not be taken for no list, which
/// would let every issuer in, and an empty one would let in nobody at all.
///
/// And a name with a character that is not printable ASCII: a letter with an
/// accent, a tab, a no-break space pasted in from a document. An issuer is
/// read from a header in those characters and no others, so such a name
/// matches nothing, ever, and the people it was written for would be turned
/// away with no word of why. Said when the server starts, it is a line to
/// fix.
///
/// The checks are made in this order, and the TypeScript output makes them
/// in the same one, so that a setting with two things wrong is refused for
/// the same one by both. What is JSON is this reader's to say, and the
/// TypeScript output is held to it: a number too large to be one and half of
/// a pair of characters are not, and neither is a byte-order mark before the
/// list.
pub fn issuers_in(text: &str) -> Result<Vec<String>, String> {
    let told = |why: &str| format!("CLIENT_CERT_ISSUERS {why}. See src/auth.rs.");
    let parsed: Value = serde_json::from_str(text).map_err(|_| told("is not JSON"))?;
    let written: Vec<&str> = parsed
        .as_array()
        .and_then(|issuers| issuers.iter().map(Value::as_str).collect())
        .ok_or_else(|| told("is not a list of issuers, each a name in quotes"))?;

    if let Some(unmatchable) = written
        .iter()
        .find(|issuer| !issuer.chars().all(|held| (' '..='~').contains(&held)))
    {
        return Err(told(&format!(
            "lists {}, which holds a character that is not printable ASCII. An issuer is read from the proxy's header in those characters alone, so this name would never match and nobody it was written for could sign in",
            Value::String((*unmatchable).to_string())
        )));
    }

    let names: Vec<String> = written
        .iter()
        .map(|issuer| issuer.trim_matches(' ').to_string())
        .collect();

    if names.iter().any(String::is_empty) {
        return Err(told("is not a list of issuers, each a name in quotes"));
    }

    if names.is_empty() {
        return Err(told(
            "lists no issuer, and a certificate from none of them is nobody's: no one could sign in",
        ));
    }

    Ok(names)
}

/// What the proxy says of a certificate that held, when nobody says otherwise: nginx's word.
const VERIFIED: &str = "SUCCESS";

/// How to find out who sent a request, from the settings the process was
/// started with: it is handed a way to read one by name. It refuses when it
/// is not told which header the subject is in: a service that cannot tell who
/// is calling must not start as if it could.
///
/// And when it is told half of whose certificates count: the header an issuer
/// is in with no issuers, or issuers with no header to find one in. Either
/// reads as a check that is on, to whoever set it, and would be a check of
/// nothing.
///
/// A setting that is there and empty is one nobody set: a compose file or a
/// ConfigMap hands on a name with nothing in it. What is let go around one
/// is spaces, tabs and line ends, which is what a file leaves there, and no
/// other character, as in the TypeScript output: `trim()` would also take
/// off a next-line character, and not a byte-order mark, where JavaScript's
/// does the opposite of each.
///
/// With no issuers listed it says so on standard error as it returns, every
/// time: see `said_at_start`.
pub fn identify_from(
    setting: &dyn Fn(&str) -> Option<String>,
) -> Result<Option<ByCertificate>, String> {
    let read = |name: &str| {
        setting(name)
            .unwrap_or_default()
            .trim_matches([' ', '\t', '\r', '\n'])
            .to_string()
    };
    let subject_header = read("CLIENT_CERT_SUBJECT_HEADER");
    let issuer_header = read("CLIENT_CERT_ISSUER_HEADER");
    let issuers = read("CLIENT_CERT_ISSUERS");
    let verified_header = read("CLIENT_CERT_VERIFIED_HEADER");
    let verified_value = read("CLIENT_CERT_VERIFIED_VALUE");
    let roles = read("CLIENT_CERT_ROLES");

    if subject_header.is_empty() {
        return Err(
            "This service identifies its callers and was not told how: CLIENT_CERT_SUBJECT_HEADER is not set. See src/auth.rs."
                .to_string(),
        );
    }

    if issuer_header.is_empty() != issuers.is_empty() {
        let (set, unset) = if issuers.is_empty() {
            ("CLIENT_CERT_ISSUER_HEADER", "CLIENT_CERT_ISSUERS")
        } else {
            ("CLIENT_CERT_ISSUERS", "CLIENT_CERT_ISSUER_HEADER")
        };

        return Err(format!(
            "{set} is set and {unset} is not. The two go together: CLIENT_CERT_ISSUER_HEADER says where the proxy names a certificate's issuer, and CLIENT_CERT_ISSUERS which issuers sign people in. Set both, or neither. See src/auth.rs."
        ));
    }

    // The value with no header to find it in turned nothing on, and read, to
    // whoever set it, as a check that is on: a header's name misspelt left
    // every request unasked.
    if !verified_value.is_empty() && verified_header.is_empty() {
        return Err(
            "CLIENT_CERT_VERIFIED_VALUE is set and CLIENT_CERT_VERIFIED_HEADER is not. The two go together: CLIENT_CERT_VERIFIED_HEADER says where the proxy writes whether a certificate held, and CLIENT_CERT_VERIFIED_VALUE what it writes when one did. With no header named nothing is asked of a request, and whoever a subject is named for is let in as if the proxy had checked. Set CLIENT_CERT_VERIFIED_HEADER, or take CLIENT_CERT_VERIFIED_VALUE out."
                .to_string(),
        );
    }

    let settings = Settings {
        subject_header,
        issuers: if issuers.is_empty() {
            None
        } else {
            Some(Issuers {
                header: issuer_header,
                listed: issuers_in(&issuers)?,
            })
        },
        verified: (!verified_header.is_empty()).then(|| Verified {
            header: verified_header,
            // Read as every other setting is, with what a file leaves
            // around it let go. As it was written, a line end after the word
            // (a secret kept in a file has one) was part of what the header
            // had to say, no proxy says it, and every caller was nobody.
            value: Some(verified_value)
                .filter(|value| !value.is_empty())
                .unwrap_or_else(|| VERIFIED.to_string()),
        }),
        roles: if roles.is_empty() {
            HashMap::new()
        } else {
            roles_in(&roles)?
        },
    };

    if let Some(line) = said_at_start(&settings) {
        tracing::warn!("{line}");
    }

    Ok(Some(identify_with(settings)))
}
