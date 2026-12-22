// What this service believes about who is calling, given what a proxy in
// front of it wrote. No proxy and no certificate is here: the checking of a
// certificate is the proxy's, and what is this service's own is what it makes
// of the proxy's headers. Each case says what those were.

use std::collections::HashMap;

use golden_app_axum_fullstack_client_certificate::app::{Caller, Identify};
use golden_app_axum_fullstack_client_certificate::auth::{
    ANY_ISSUER, Issuers, Settings, TURNED_AWAY_SHOWN, TurnedAway, Verified, identify_from,
    identify_with, issuers_in, no_more_turned_away, roles_in, said_at_start, turned_away,
};

const JANE: &str = "CN=DOE.JANE.Q.1234567890,OU=STAFF,OU=PKI,OU=Example,O=Example Agency,C=US";
const SAM: &str = "CN=ROE.SAM.T.0987654321,OU=STAFF,OU=PKI,OU=Example,O=Example Agency,C=US";

// Two authorities as a proxy might name them: the ones that issue to people,
// and one under the same root that issues to something else. They are made
// up, like the subjects.
const PEOPLE: &str = "CN=TEST ID CA-1,OU=PKI,OU=Example,O=Example Agency,C=US";
const REISSUED: &str = "CN=TEST ID CA-2,OU=PKI,OU=Example,O=Example Agency,C=US";
const EMAIL: &str = "CN=TEST EMAIL CA-1,OU=PKI,OU=Example,O=Example Agency,C=US";

/// Something read by name out of pairs: a request's headers as a server hands
/// them on, in any case, or the settings a process was started with.
fn among(pairs: &[(&str, &str)], name: &str) -> Option<String> {
    pairs
        .iter()
        .find(|(held, _)| held.eq_ignore_ascii_case(name))
        .map(|(_, value)| value.to_string())
}

fn roles_of(listed: &[(&str, &[&str])]) -> HashMap<String, Vec<String>> {
    listed
        .iter()
        .map(|(subject, roles)| {
            (
                subject.to_string(),
                roles.iter().map(|role| role.to_string()).collect(),
            )
        })
        .collect()
}

fn identified(subject: &str, roles: &[&str]) -> Caller {
    Caller::Identified {
        subject: subject.to_string(),
        roles: roles.iter().map(|role| role.to_string()).collect(),
        issuer: None,
    }
}

/// Somebody let in under an issuer the settings list.
fn issued(subject: &str, roles: &[&str], issuer: &str) -> Caller {
    Caller::Identified {
        subject: subject.to_string(),
        roles: roles.iter().map(|role| role.to_string()).collect(),
        issuer: Some(issuer.to_string()),
    }
}

/// Who a request with these headers is taken to be, behind an nginx set to
/// say whether a certificate held.
async fn caller_of(headers: &[(&str, &str)], roles: &[(&str, &[&str])]) -> Caller {
    identify_with(Settings {
        subject_header: "ssl-client-subject-dn".to_string(),
        verified: Some(Verified {
            header: "ssl-client-verify".to_string(),
            value: "SUCCESS".to_string(),
        }),
        issuers: None,
        roles: roles_of(roles),
    })
    .identify(&|name| among(headers, name))
    .await
    .expect("a caller: reading a header cannot fail")
}

/// Who a request with these headers is taken to be, behind the same nginx,
/// by a service told that `PEOPLE` and `REISSUED` are the issuers whose
/// certificates count.
async fn issued_to(headers: &[(&str, &str)], roles: &[(&str, &[&str])]) -> Caller {
    identify_with(Settings {
        subject_header: "ssl-client-subject-dn".to_string(),
        verified: Some(Verified {
            header: "ssl-client-verify".to_string(),
            value: "SUCCESS".to_string(),
        }),
        issuers: Some(Issuers {
            header: "ssl-client-issuer-dn".to_string(),
            listed: vec![PEOPLE.to_string(), REISSUED.to_string()],
        }),
        roles: roles_of(roles),
    })
    .identify(&|name| among(headers, name))
    .await
    .expect("a caller: reading a header cannot fail")
}

/// What a proxy writes of Jane's certificate, held, from an issuer.
fn from(issuer: &str) -> [(&str, &str); 3] {
    [
        ("ssl-client-verify", "SUCCESS"),
        ("ssl-client-subject-dn", JANE),
        ("ssl-client-issuer-dn", issuer),
    ]
}

/// Who a request is taken to be from by a server started with these settings.
async fn started_with(settings: &[(&str, &str)], headers: &[(&str, &str)]) -> Caller {
    identify_from(&|name| among(settings, name))
        .expect("settings that will do")
        .expect("a way of identifying callers")
        .identify(&|name| among(headers, name))
        .await
        .expect("a caller: reading a header cannot fail")
}

#[tokio::test]
async fn it_is_whoever_the_proxy_says_the_certificate_was_with_the_roles_written_down_for_them() {
    assert_eq!(
        caller_of(
            &[
                ("ssl-client-verify", "SUCCESS"),
                ("ssl-client-subject-dn", JANE)
            ],
            &[(JANE, &["maintainer"]), (SAM, &["maintainer", "auditor"])],
        )
        .await,
        identified(JANE, &["maintainer"])
    );
}

#[tokio::test]
async fn it_is_someone_with_no_roles_when_nothing_is_written_down_for_them() {
    assert_eq!(
        caller_of(
            &[
                ("ssl-client-verify", "SUCCESS"),
                ("ssl-client-subject-dn", JANE)
            ],
            &[(SAM, &["maintainer"])],
        )
        .await,
        identified(JANE, &[])
    );
}

#[tokio::test]
async fn it_is_nobody_when_the_proxy_passed_the_request_on_without_a_certificate() {
    assert_eq!(caller_of(&[], &[]).await, Caller::Anonymous);
    assert_eq!(
        caller_of(&[("ssl-client-verify", "NONE")], &[]).await,
        Caller::Anonymous
    );
    assert_eq!(
        caller_of(&[("ssl-client-verify", "SUCCESS")], &[]).await,
        Caller::Anonymous
    );
    assert_eq!(
        caller_of(
            &[
                ("ssl-client-verify", "SUCCESS"),
                ("ssl-client-subject-dn", " ")
            ],
            &[],
        )
        .await,
        Caller::Anonymous
    );
}

// The subject of a certificate that did not hold is still a subject, and the
// proxy passes it on. Believing it would let anybody be anybody with a
// certificate they signed themselves.
#[tokio::test]
async fn it_is_nobody_when_the_proxy_says_the_certificate_did_not_hold_whoever_it_names() {
    assert_eq!(
        caller_of(
            &[
                ("ssl-client-verify", "FAILED:self signed certificate"),
                ("ssl-client-subject-dn", JANE),
            ],
            &[(JANE, &["maintainer"])],
        )
        .await,
        Caller::Anonymous
    );
    // And when it was asked for its verdict and gave none.
    assert_eq!(
        caller_of(
            &[("ssl-client-subject-dn", JANE)],
            &[(JANE, &["maintainer"])]
        )
        .await,
        Caller::Anonymous
    );
}

#[tokio::test]
async fn it_takes_the_subject_whole_a_part_of_somebody_elses_is_not_theirs() {
    let longer = format!("{JANE},X=1");

    assert_eq!(
        caller_of(
            &[
                ("ssl-client-verify", "SUCCESS"),
                ("ssl-client-subject-dn", &longer)
            ],
            &[(JANE, &["maintainer"])],
        )
        .await,
        identified(&longer, &[])
    );
    assert_eq!(
        caller_of(
            &[
                ("ssl-client-verify", "SUCCESS"),
                ("ssl-client-subject-dn", "CN=DOE.JANE.Q.1234567890"),
            ],
            &[(JANE, &["maintainer"])],
        )
        .await,
        identified("CN=DOE.JANE.Q.1234567890", &[])
    );
}

#[tokio::test]
async fn it_believes_the_subject_alone_behind_a_proxy_that_passes_on_nothing_it_did_not_check() {
    let identify = identify_with(Settings {
        subject_header: "X-Amzn-Mtls-Clientcert-Subject".to_string(),
        verified: None,
        issuers: None,
        roles: HashMap::new(),
    });

    assert_eq!(
        identify
            .identify(&|name| among(&[("x-amzn-mtls-clientcert-subject", JANE)], name))
            .await
            .expect("a caller"),
        identified(JANE, &[])
    );
    assert_eq!(
        identify
            .identify(&|name| among(&[], name))
            .await
            .expect("a caller"),
        Caller::Anonymous
    );
}

// A subject is a name, and any authority the proxy trusts can write any name.
// Each case below says who the proxy said issued the certificate.

#[tokio::test]
async fn it_is_somebody_whose_certificate_a_listed_issuer_signed_and_says_which() {
    assert_eq!(
        issued_to(&from(PEOPLE), &[(JANE, &["maintainer"])]).await,
        issued(JANE, &["maintainer"], PEOPLE)
    );
}

// The case all of this is for: Jane's subject, on a certificate from an
// authority the proxy trusts for something else.
#[tokio::test]
async fn it_is_nobody_whose_certificate_another_issuer_signed_whoever_it_names() {
    assert_eq!(
        issued_to(&from(EMAIL), &[(JANE, &["maintainer"])]).await,
        Caller::Anonymous
    );
}

#[tokio::test]
async fn it_is_nobody_when_the_proxy_names_no_issuer() {
    assert_eq!(
        issued_to(
            &[
                ("ssl-client-verify", "SUCCESS"),
                ("ssl-client-subject-dn", JANE)
            ],
            &[(JANE, &["maintainer"])],
        )
        .await,
        Caller::Anonymous
    );
    assert_eq!(issued_to(&from(""), &[]).await, Caller::Anonymous);
    assert_eq!(issued_to(&from("  "), &[]).await, Caller::Anonymous);
}

#[tokio::test]
async fn it_takes_the_issuer_whole_and_as_written_nothing_like_a_listed_name_is_one() {
    let longer = format!("{PEOPLE},X=1");
    let lower = PEOPLE.to_lowercase();
    let spaced = PEOPLE.replace(',', ", ");
    let both = format!("{PEOPLE}, {REISSUED}");

    for near in [
        longer.as_str(),
        "CN=TEST ID CA-1",
        lower.as_str(),
        spaced.as_str(),
        both.as_str(),
    ] {
        assert_eq!(
            issued_to(&from(near), &[]).await,
            Caller::Anonymous,
            "{near}"
        );
    }

    // Spaces at either end are the one thing let go, as they are of a subject.
    let padded = format!(" {PEOPLE} ");

    assert_eq!(
        issued_to(&from(&padded), &[]).await,
        issued(JANE, &[], PEOPLE)
    );
}

// Who somebody is, and what they may do, does not change with the card.
#[tokio::test]
async fn it_keeps_a_persons_subject_and_roles_when_another_listed_issuer_signs_for_them() {
    let roles: [(&str, &[&str]); 1] = [(JANE, &["maintainer"])];

    assert_eq!(
        issued_to(&from(PEOPLE), &roles).await,
        issued(JANE, &["maintainer"], PEOPLE)
    );
    assert_eq!(
        issued_to(&from(REISSUED), &roles).await,
        issued(JANE, &["maintainer"], REISSUED)
    );
}

#[tokio::test]
async fn it_still_asks_the_proxy_for_its_verdict_under_a_listed_issuer() {
    assert_eq!(
        issued_to(
            &[
                ("ssl-client-verify", "FAILED"),
                ("ssl-client-subject-dn", JANE),
                ("ssl-client-issuer-dn", PEOPLE),
            ],
            &[],
        )
        .await,
        Caller::Anonymous
    );
}

// The header an issuer is in is not read at all where no issuers are listed:
// what it says changes nothing.
#[tokio::test]
async fn it_goes_by_the_subject_alone_and_names_no_issuer_where_none_are_listed() {
    assert_eq!(
        caller_of(&from(EMAIL), &[(JANE, &["maintainer"])]).await,
        identified(JANE, &["maintainer"])
    );
}

// How whoever runs the service learns the name to list: the proxy's own
// spelling of an issuer that was turned away, on one line.
#[test]
fn it_says_which_issuer_a_certificate_was_turned_away_for() {
    assert_eq!(
        turned_away(EMAIL),
        format!(
            "A certificate the proxy vouched for was turned away: its issuer is not one of CLIENT_CERT_ISSUERS. The proxy wrote it as \"{EMAIL}\"."
        )
    );
    // Not "named none, or named one twice" alone: a header with a byte this
    // service does not read is a third way to the same place.
    assert_eq!(
        turned_away(""),
        "A certificate the proxy vouched for was turned away: no issuer could be read for it from CLIENT_CERT_ISSUER_HEADER. The proxy named none, named one twice, or wrote one with a character that is not printable ASCII, which this service does not read."
    );
    // Text off a caller's certificate does not get a line of its own.
    assert!(!turned_away("CN=A\nCN=B").contains('\n'));
}

#[test]
fn the_issuers_whose_certificates_count_are_each_name_with_the_spaces_at_its_ends_let_go() {
    assert_eq!(
        issuers_in(&format!(r#"["{PEOPLE}", " {REISSUED} "]"#)),
        Ok(vec![PEOPLE.to_string(), REISSUED.to_string()])
    );
}

#[test]
fn it_stops_on_issuers_that_are_not_json_are_not_a_list_of_names_or_are_none() {
    let not_a_list =
        "CLIENT_CERT_ISSUERS is not a list of issuers, each a name in quotes. See src/auth.rs.";
    let refused = [
        (
            "CN=TEST ID CA-1",
            "CLIENT_CERT_ISSUERS is not JSON. See src/auth.rs.",
        ),
        ("{", "CLIENT_CERT_ISSUERS is not JSON. See src/auth.rs."),
        (r#""CN=TEST ID CA-1""#, not_a_list),
        (r#"{ "CN=TEST ID CA-1": true }"#, not_a_list),
        (r#"["CN=TEST ID CA-1", 7]"#, not_a_list),
        (r#"["CN=TEST ID CA-1", ""]"#, not_a_list),
        (r#"[" "]"#, not_a_list),
        (
            "[]",
            "CLIENT_CERT_ISSUERS lists no issuer, and a certificate from none of them is nobody's: no one could sign in. See src/auth.rs.",
        ),
    ];

    for (text, why) in refused {
        assert_eq!(issuers_in(text), Err(why.to_string()), "{text}");
    }
}

#[test]
fn who_has_which_roles_is_each_subjects_list() {
    assert_eq!(
        roles_in(&format!(r#"{{ "{JANE}": ["maintainer"], "{SAM}": [] }}"#)),
        Ok(roles_of(&[(JANE, &["maintainer"]), (SAM, &[])]))
    );
}

#[test]
fn it_stops_on_what_is_not_json_or_is_not_subjects_with_lists_of_names() {
    let refused = [
        ("{", "is not JSON"),
        ("[]", "is not an object of subjects"),
        ("\"maintainer\"", "is not an object of subjects"),
        (
            r#"{ "CN=A": "maintainer" }"#,
            "gives \"CN=A\" something that is not a list of role names",
        ),
        (
            r#"{ "CN=A": ["maintainer", 1] }"#,
            "gives \"CN=A\" something that is not a list of role names",
        ),
    ];

    for (text, why) in refused {
        let told = roles_in(text).expect_err("something that is refused");

        assert!(told.contains(why), "{text}: {told}");
    }
}

#[test]
fn it_stops_when_it_is_not_told_which_header_the_subject_is_in() {
    for settings in [&[][..], &[("CLIENT_CERT_SUBJECT_HEADER", "")][..]] {
        let told =
            identify_from(&|name| among(settings, name)).expect_err("a server that does not start");

        assert!(
            told.contains("CLIENT_CERT_SUBJECT_HEADER is not set"),
            "{told}"
        );
    }
}

#[tokio::test]
async fn it_asks_the_proxy_for_its_verdict_when_told_where_that_is_in_nginxs_word_unless_told_another()
 {
    let nginx = [
        ("CLIENT_CERT_SUBJECT_HEADER", "ssl-client-subject-dn"),
        ("CLIENT_CERT_VERIFIED_HEADER", "ssl-client-verify"),
    ];
    let another = [
        ("CLIENT_CERT_SUBJECT_HEADER", "ssl-client-subject-dn"),
        ("CLIENT_CERT_VERIFIED_HEADER", "x-client-verified"),
        ("CLIENT_CERT_VERIFIED_VALUE", "true"),
    ];

    assert_eq!(
        started_with(
            &nginx,
            &[
                ("ssl-client-verify", "SUCCESS"),
                ("ssl-client-subject-dn", JANE)
            ],
        )
        .await,
        identified(JANE, &[])
    );
    assert_eq!(
        started_with(&nginx, &[("ssl-client-subject-dn", JANE)]).await,
        Caller::Anonymous
    );
    assert_eq!(
        started_with(
            &another,
            &[
                ("x-client-verified", "true"),
                ("ssl-client-subject-dn", JANE)
            ],
        )
        .await,
        identified(JANE, &[])
    );
    assert_eq!(
        started_with(
            &another,
            &[
                ("x-client-verified", "SUCCESS"),
                ("ssl-client-subject-dn", JANE)
            ],
        )
        .await,
        Caller::Anonymous
    );
}

#[tokio::test]
async fn it_lets_go_of_what_a_file_leaves_around_the_proxys_word_as_around_every_other_setting() {
    let from_a_file = [
        ("CLIENT_CERT_SUBJECT_HEADER", "ssl-client-subject-dn"),
        ("CLIENT_CERT_VERIFIED_HEADER", "x-client-verified"),
        ("CLIENT_CERT_VERIFIED_VALUE", " true\r\n"),
    ];
    // And one with nothing but that in it is one nobody set: nginx's word.
    let left_empty = [
        ("CLIENT_CERT_SUBJECT_HEADER", "ssl-client-subject-dn"),
        ("CLIENT_CERT_VERIFIED_HEADER", "x-client-verified"),
        ("CLIENT_CERT_VERIFIED_VALUE", " \n"),
    ];

    assert_eq!(
        started_with(
            &from_a_file,
            &[
                ("x-client-verified", "true"),
                ("ssl-client-subject-dn", JANE)
            ],
        )
        .await,
        identified(JANE, &[])
    );
    assert_eq!(
        started_with(
            &from_a_file,
            &[
                ("x-client-verified", "false"),
                ("ssl-client-subject-dn", JANE)
            ],
        )
        .await,
        Caller::Anonymous
    );
    assert_eq!(
        started_with(
            &left_empty,
            &[
                ("x-client-verified", "SUCCESS"),
                ("ssl-client-subject-dn", JANE)
            ],
        )
        .await,
        identified(JANE, &[])
    );
}

#[tokio::test]
async fn it_reads_the_roles_it_is_told_and_gives_nobody_any_when_told_none() {
    let roles = format!(r#"{{ "{JANE}": ["maintainer"] }}"#);
    let headers = [("x-subject", JANE)];

    assert_eq!(
        started_with(
            &[
                ("CLIENT_CERT_SUBJECT_HEADER", "x-subject"),
                ("CLIENT_CERT_ROLES", &roles),
            ],
            &headers,
        )
        .await,
        identified(JANE, &["maintainer"])
    );
    assert_eq!(
        started_with(&[("CLIENT_CERT_SUBJECT_HEADER", "x-subject")], &headers).await,
        identified(JANE, &[])
    );
}

#[test]
fn it_stops_when_the_roles_it_is_told_are_not_roles() {
    let told = identify_from(&|name| {
        among(
            &[
                ("CLIENT_CERT_SUBJECT_HEADER", "x-subject"),
                ("CLIENT_CERT_ROLES", "maintainer"),
            ],
            name,
        )
    })
    .expect_err("a server that does not start");

    assert!(told.contains("CLIENT_CERT_ROLES is not JSON"), "{told}");
}

#[tokio::test]
async fn it_holds_a_caller_to_the_issuers_it_is_told_by_the_header_it_is_told() {
    let issuers = format!(r#"["{PEOPLE}"]"#);
    let roles = format!(r#"{{ "{JANE}": ["maintainer"] }}"#);
    let settings = [
        ("CLIENT_CERT_SUBJECT_HEADER", "x-subject"),
        ("CLIENT_CERT_ISSUER_HEADER", "x-issuer"),
        ("CLIENT_CERT_ISSUERS", issuers.as_str()),
        ("CLIENT_CERT_ROLES", roles.as_str()),
    ];

    assert_eq!(
        started_with(&settings, &[("x-subject", JANE), ("x-issuer", PEOPLE)]).await,
        issued(JANE, &["maintainer"], PEOPLE)
    );
    assert_eq!(
        started_with(&settings, &[("x-subject", JANE), ("x-issuer", EMAIL)]).await,
        Caller::Anonymous
    );
    assert_eq!(
        started_with(&settings, &[("x-subject", JANE)]).await,
        Caller::Anonymous
    );
}

// With neither set it is as it was before there was a list: the subject
// alone, for a proxy that trusts one authority and no other.
#[tokio::test]
async fn it_reads_no_issuer_when_it_is_told_neither_the_header_nor_the_issuers() {
    let settings = [
        ("CLIENT_CERT_SUBJECT_HEADER", "x-subject"),
        ("CLIENT_CERT_ISSUER_HEADER", ""),
        ("CLIENT_CERT_ISSUERS", " "),
    ];

    assert_eq!(
        started_with(&settings, &[("x-subject", JANE), ("x-issuer", EMAIL)]).await,
        identified(JANE, &[])
    );
    assert_eq!(
        started_with(&settings, &[("x-subject", JANE)]).await,
        identified(JANE, &[])
    );
}

// Half of it reads, to whoever set it, as a check that is on.
#[test]
fn it_stops_when_it_is_told_the_issuers_and_not_their_header_or_the_header_and_not_the_issuers() {
    let issuers = format!(r#"["{PEOPLE}"]"#);
    let no_header = identify_from(&|name| {
        among(
            &[
                ("CLIENT_CERT_SUBJECT_HEADER", "x-subject"),
                ("CLIENT_CERT_ISSUERS", issuers.as_str()),
            ],
            name,
        )
    })
    .expect_err("a server that does not start");
    let no_issuers = identify_from(&|name| {
        among(
            &[
                ("CLIENT_CERT_SUBJECT_HEADER", "x-subject"),
                ("CLIENT_CERT_ISSUER_HEADER", "x-issuer"),
                ("CLIENT_CERT_ISSUERS", ""),
            ],
            name,
        )
    })
    .expect_err("a server that does not start");

    assert_eq!(
        no_header,
        "CLIENT_CERT_ISSUERS is set and CLIENT_CERT_ISSUER_HEADER is not. The two go together: CLIENT_CERT_ISSUER_HEADER says where the proxy names a certificate's issuer, and CLIENT_CERT_ISSUERS which issuers sign people in. Set both, or neither. See src/auth.rs."
    );
    assert_eq!(
        no_issuers,
        "CLIENT_CERT_ISSUER_HEADER is set and CLIENT_CERT_ISSUERS is not. The two go together: CLIENT_CERT_ISSUER_HEADER says where the proxy names a certificate's issuer, and CLIENT_CERT_ISSUERS which issuers sign people in. Set both, or neither. See src/auth.rs."
    );
}

/// The value with no header turned nothing on: a header's name misspelt, and
/// every request was let in unasked.
#[test]
fn it_stops_when_it_is_told_what_a_certificate_that_held_is_said_to_be_and_not_the_header_that_says_it()
 {
    let no_header = identify_from(&|name| {
        among(
            &[
                ("CLIENT_CERT_SUBJECT_HEADER", "x-subject"),
                ("CLIENT_CERT_VERIFIED_VALUE", "SUCCESS"),
            ],
            name,
        )
    })
    .expect_err("a server that does not start");

    assert_eq!(
        no_header,
        "CLIENT_CERT_VERIFIED_VALUE is set and CLIENT_CERT_VERIFIED_HEADER is not. The two go together: CLIENT_CERT_VERIFIED_HEADER says where the proxy writes whether a certificate held, and CLIENT_CERT_VERIFIED_VALUE what it writes when one did. With no header named nothing is asked of a request, and whoever a subject is named for is let in as if the proxy had checked. Set CLIENT_CERT_VERIFIED_HEADER, or take CLIENT_CERT_VERIFIED_VALUE out."
    );
    // Empty is not set.
    assert!(
        identify_from(&|name| {
            among(
                &[
                    ("CLIENT_CERT_SUBJECT_HEADER", "x-subject"),
                    ("CLIENT_CERT_VERIFIED_VALUE", " "),
                ],
                name,
            )
        })
        .is_ok()
    );
}

#[test]
fn it_stops_when_the_issuers_it_is_told_are_not_a_list_of_names_or_are_none() {
    let told = |issuers: &str| {
        identify_from(&|name| {
            among(
                &[
                    ("CLIENT_CERT_SUBJECT_HEADER", "x-subject"),
                    ("CLIENT_CERT_ISSUER_HEADER", "x-issuer"),
                    ("CLIENT_CERT_ISSUERS", issuers),
                ],
                name,
            )
        })
        .expect_err("a server that does not start")
    };

    assert_eq!(
        told(PEOPLE),
        "CLIENT_CERT_ISSUERS is not JSON. See src/auth.rs."
    );
    assert_eq!(
        told(r#""CN=TEST ID CA-1""#),
        "CLIENT_CERT_ISSUERS is not a list of issuers, each a name in quotes. See src/auth.rs."
    );
    assert!(
        told("[]").contains("CLIENT_CERT_ISSUERS lists no issuer"),
        "{}",
        told("[]")
    );
}

// Spaces and tabs, which is what a proxy pads a header with, and nothing else
// that some language or other calls a space. The generated routes never hand
// over a value with such a character in it (a header that is not plain text
// is one that was not sent); this is what the file makes of one if something
// else did. The TypeScript output's tests have the same cases.
#[tokio::test]
async fn it_lets_go_of_spaces_and_tabs_at_a_values_ends_and_of_nothing_else() {
    let issuer = format!("\t {PEOPLE} \t");
    let subject = format!(" \t{JANE}\t ");

    assert_eq!(
        issued_to(
            &[
                ("ssl-client-verify", "\tSUCCESS "),
                ("ssl-client-subject-dn", subject.as_str()),
                ("ssl-client-issuer-dn", issuer.as_str()),
            ],
            &[(JANE, &["maintainer"])],
        )
        .await,
        issued(JANE, &["maintainer"], PEOPLE)
    );

    // A no-break space, a next-line character, a byte-order mark, a line feed.
    for pad in ["\u{a0}", "\u{85}", "\u{feff}", "\n"] {
        let after = format!("{PEOPLE}{pad}");
        let before = format!("{pad}{PEOPLE}");
        let verdict = format!("SUCCESS{pad}");
        let named = format!("{JANE}{pad}");

        assert_eq!(
            issued_to(&from(after.as_str()), &[(JANE, &["maintainer"])]).await,
            Caller::Anonymous,
            "{pad:?} after the issuer"
        );
        assert_eq!(
            issued_to(&from(before.as_str()), &[(JANE, &["maintainer"])]).await,
            Caller::Anonymous,
            "{pad:?} before the issuer"
        );
        assert_eq!(
            issued_to(
                &[
                    ("ssl-client-verify", verdict.as_str()),
                    ("ssl-client-subject-dn", JANE),
                    ("ssl-client-issuer-dn", PEOPLE),
                ],
                &[(JANE, &["maintainer"])],
            )
            .await,
            Caller::Anonymous,
            "{pad:?} after the verdict"
        );
        // And a subject padded with one is not Jane: it is somebody with
        // that name and no roles, which is nobody anybody wrote a rule for.
        assert_eq!(
            issued_to(
                &[
                    ("ssl-client-verify", "SUCCESS"),
                    ("ssl-client-subject-dn", named.as_str()),
                    ("ssl-client-issuer-dn", PEOPLE),
                ],
                &[(JANE, &["maintainer"])],
            )
            .await,
            issued(named.as_str(), &[], PEOPLE),
            "{pad:?} after the subject"
        );
    }
}

// A verdict that is asked for and not given has not been given, whatever
// word was expected.
#[tokio::test]
async fn it_takes_no_verdict_for_the_word_it_was_told_to_expect_even_an_empty_one() {
    let caller = identify_with(Settings {
        subject_header: "ssl-client-subject-dn".to_string(),
        verified: Some(Verified {
            header: "ssl-client-verify".to_string(),
            value: String::new(),
        }),
        issuers: None,
        roles: HashMap::new(),
    })
    .identify(&|name| among(&[("ssl-client-subject-dn", JANE)], name))
    .await
    .expect("a caller: reading a header cannot fail");

    assert_eq!(caller, Caller::Anonymous);
}

// Anybody with a certificate from an authority in the bundle that is not on
// the list sets the line off, with every request they send.
#[test]
fn it_says_each_issuer_it_turned_a_certificate_away_for_once() {
    let told = TurnedAway::default();
    let said: Vec<Option<String>> = [EMAIL, EMAIL, "", EMAIL, "", "CN=TEST OTHER CA-1", EMAIL]
        .into_iter()
        .map(|issuer| told.line_for(issuer))
        .collect();

    assert_eq!(
        said,
        [
            Some(turned_away(EMAIL)),
            None,
            Some(turned_away("")),
            None,
            None,
            Some(turned_away("CN=TEST OTHER CA-1")),
            None,
        ]
    );
}

#[test]
fn it_says_twenty_of_them_then_once_that_it_will_say_no_more_then_nothing() {
    let told = TurnedAway::default();
    let issuer = |at: usize| format!("CN=TEST OTHER CA-{at}");
    let said: Vec<String> = (0..1000)
        .filter_map(|at| told.line_for(&issuer(at)))
        .collect();
    let expected: Vec<String> = (0..20)
        .map(|at| turned_away(&issuer(at)))
        .chain([
            "Certificates from 20 issuers that are not among CLIENT_CERT_ISSUERS have been turned away since this server started, and each was said once. Others are still turned away, and are no longer shown."
                .to_string(),
        ])
        .collect();

    assert_eq!(TURNED_AWAY_SHOWN, 20);
    assert_eq!(said, expected);
    assert_eq!(no_more_turned_away(20), expected[20]);

    // The ones it said are not said again either, and nothing more is.
    let again: Vec<String> = (0..30)
        .chain(2000..2010)
        .filter_map(|at| told.line_for(&issuer(at)))
        .collect();

    assert_eq!(again, Vec::<String>::new());
}

// Every resource's routes hold a copy of what identifies callers. They
// count together, or the bound would be twenty for each resource.
#[test]
fn copies_of_what_it_has_said_count_together_and_another_server_counts_for_itself() {
    let told = TurnedAway::default();
    let copy = told.clone();
    let another = TurnedAway::default();

    assert_eq!(told.line_for(EMAIL), Some(turned_away(EMAIL)));
    assert_eq!(copy.line_for(EMAIL), None);
    assert_eq!(another.line_for(EMAIL), Some(turned_away(EMAIL)));
}

/// `name` as the message shows it: in quotes, as JSON writes it.
fn unmatchable(name: &str) -> String {
    format!(
        "CLIENT_CERT_ISSUERS lists {name}, which holds a character that is not printable ASCII. An issuer is read from the proxy's header in those characters alone, so this name would never match and nobody it was written for could sign in. See src/auth.rs."
    )
}

// An issuer is read from a header in printable ASCII and nothing else, so a
// name with any other character in it can never match. Left to start, the
// service would turn away everybody that name was written for.
//
// This table is in the TypeScript output's tests too (`test/auth.test.ts`),
// verdict for verdict: the two readers of JSON differ at the edges, and a
// setting one language starts on and the other refuses is a service that
// changes whom it lets in when it is rewritten. Each row is the text the
// setting would hold.
#[test]
fn it_holds_the_issuers_to_what_a_header_can_say_the_same_as_the_typescript_output_holds_them() {
    let not_json = "CLIENT_CERT_ISSUERS is not JSON. See src/auth.rs.".to_string();
    let not_a_list =
        "CLIENT_CERT_ISSUERS is not a list of issuers, each a name in quotes. See src/auth.rs."
            .to_string();
    let mark_first = format!("\u{feff}[\"{PEOPLE}\"]");
    let half_among = format!(r#"["{PEOPLE}", "CN=\udc00"]"#);
    let inside = format!(r#"["{PEOPLE}", [1e999]]"#);
    let refused = [
        (
            "a next-line character, written as an escape",
            r#"["\u0085"]"#,
            unmatchable("\"\u{85}\""),
        ),
        (
            "a next-line character, written as itself",
            "[\"\u{85}\"]",
            unmatchable("\"\u{85}\""),
        ),
        (
            "a byte-order mark for a name",
            "[\"\u{feff}\"]",
            unmatchable("\"\u{feff}\""),
        ),
        (
            "a byte-order mark for a name, as an escape",
            "[\"\u{feff}\"]",
            unmatchable("\"\u{feff}\""),
        ),
        (
            "a byte-order mark before the list",
            mark_first.as_str(),
            not_json.clone(),
        ),
        (
            "half of a pair of characters",
            r#"["\ud800"]"#,
            not_json.clone(),
        ),
        (
            "half of a pair, among good names",
            half_among.as_str(),
            not_json.clone(),
        ),
        ("a number too large to be one", "[1e400]", not_json.clone()),
        (
            "a number too large, below zero",
            "[-1e400]",
            not_json.clone(),
        ),
        (
            "a number too large, inside a name's place",
            inside.as_str(),
            not_json.clone(),
        ),
        ("a number that is one", "[1e300]", not_a_list.clone()),
        (
            "a tab inside a name",
            r#"["CN=A\tB"]"#,
            unmatchable(r#""CN=A\tB""#),
        ),
        (
            "a tab at a name's end",
            r#"["CN=A\t"]"#,
            unmatchable(r#""CN=A\t""#),
        ),
        (
            "a line end inside a name",
            r#"["CN=A\nB"]"#,
            unmatchable(r#""CN=A\nB""#),
        ),
        (
            "a letter with an accent",
            "[\"CN=JOS\u{c9}\"]",
            unmatchable("\"CN=JOS\u{c9}\""),
        ),
        (
            "a no-break space before a name",
            "[\"\u{a0}CN=A\"]",
            unmatchable("\"\u{a0}CN=A\""),
        ),
        (
            "a delete",
            "[\"CN=A\u{7f}\"]",
            unmatchable("\"CN=A\u{7f}\""),
        ),
        (
            "a nothing",
            r#"["CN=A\u0000"]"#,
            unmatchable(r#""CN=A\u0000""#),
        ),
        (
            "a pair of characters that stand for one",
            r#"["CN=😀"]"#,
            unmatchable("\"CN=\u{1f600}\""),
        ),
        // Which of two things wrong is said: what is not a name before what
        // a name holds, and that before a name that is empty.
        (
            "a name that cannot match and a number",
            "[\"\u{e9}\", 7]",
            not_a_list.clone(),
        ),
        (
            "a name that cannot match and an empty one",
            "[\"\", \"\u{e9}\"]",
            unmatchable("\"\u{e9}\""),
        ),
        (
            "two names that cannot match",
            "[\"CN=\u{e9}\", \"CN=\u{e8}\"]",
            unmatchable("\"CN=\u{e9}\""),
        ),
        ("only spaces", r#"["   "]"#, not_a_list.clone()),
    ];

    for (what, written, why) in refused {
        assert_eq!(issuers_in(written), Err(why), "{what}");
    }

    let taken: [(&str, &str, &str); 5] = [
        ("spaces around a name", r#"[" CN=A  "]"#, "CN=A"),
        (
            "spaces and line ends around the list",
            " \n[\"CN=A\"]\r\n\t",
            "CN=A",
        ),
        (
            "every printable character",
            r##"[" !#$%&'()*+,-./0-9:;<=>?@A-Z[]^_`a-z{|}~"]"##,
            "!#$%&'()*+,-./0-9:;<=>?@A-Z[]^_`a-z{|}~",
        ),
        ("an escape for a printable character", r#"["CN=A"]"#, "CN=A"),
        (
            "a quote and a backslash, escaped",
            r#"["CN=\"A\\B\""]"#,
            r#"CN="A\B""#,
        ),
    ];

    for (what, written, name) in taken {
        assert_eq!(issuers_in(written), Ok(vec![name.to_string()]), "{what}");
    }
}

// What the reader of JSON stops on in a list of issuers it stops on in the
// roles, and the TypeScript output is held to the same.
#[test]
fn it_stops_on_roles_that_are_not_json_to_either_language() {
    let mark_first = format!("\u{feff}{{ \"{JANE}\": [] }}");

    for text in [
        r#"{"CN=A": [1e400]}"#,
        r#"{"CN=A": ["\ud800"]}"#,
        r#"{"CN=\udc00": []}"#,
        mark_first.as_str(),
    ] {
        assert_eq!(
            roles_in(text),
            Err("CLIENT_CERT_ROLES is not JSON. See src/auth.rs.".to_string()),
            "{text}"
        );
    }
}

// Leaving the issuers out is allowed, and is a decision about the proxy that
// nothing in the service can check. So the server says what it is then doing
// every time it starts, where whoever runs it will read it.
#[test]
fn it_says_when_it_starts_that_every_certificate_signs_in_where_it_is_told_no_issuers() {
    let unheld = Settings {
        subject_header: "ssl-client-subject-dn".to_string(),
        verified: None,
        issuers: None,
        roles: HashMap::new(),
    };

    assert_eq!(
        said_at_start(&unheld),
        Some(
            "CLIENT_CERT_ISSUERS is not set: every certificate the proxy vouches for signs its holder in, whichever authority issued it. That is right only behind a proxy that trusts one authority, which issues to nobody but the people meant to sign in. To name the authorities whose certificates count, set CLIENT_CERT_ISSUER_HEADER and CLIENT_CERT_ISSUERS. See src/auth.rs."
        )
    );
    assert_eq!(said_at_start(&unheld), Some(ANY_ISSUER));
}

#[test]
fn it_says_nothing_when_it_starts_where_it_is_told_the_issuers() {
    let held = Settings {
        subject_header: "ssl-client-subject-dn".to_string(),
        verified: None,
        issuers: Some(Issuers {
            header: "ssl-client-issuer-dn".to_string(),
            listed: vec![PEOPLE.to_string()],
        }),
        roles: HashMap::new(),
    };

    assert_eq!(said_at_start(&held), None);
}

// What is around a setting is let go when it is spaces, tabs and line ends,
// which is what a file leaves there, and nothing else is: the TypeScript
// output reads a setting the same way, and a byte-order mark in front of a
// list is not JSON to either.
#[tokio::test]
async fn it_reads_a_setting_without_the_spaces_and_line_ends_around_it_and_with_anything_else_there()
 {
    let padded = format!(" \n[\"{PEOPLE}\"]\r\n");
    let settings = [
        ("CLIENT_CERT_SUBJECT_HEADER", " x-subject\n"),
        ("CLIENT_CERT_ISSUER_HEADER", "\tx-issuer\r\n"),
        ("CLIENT_CERT_ISSUERS", padded.as_str()),
    ];

    assert_eq!(
        started_with(&settings, &[("x-subject", JANE), ("x-issuer", PEOPLE)]).await,
        issued(JANE, &[], PEOPLE)
    );

    let told = |issuers: &str| {
        identify_from(&|name| {
            among(
                &[
                    ("CLIENT_CERT_SUBJECT_HEADER", "x-subject"),
                    ("CLIENT_CERT_ISSUER_HEADER", "x-issuer"),
                    ("CLIENT_CERT_ISSUERS", issuers),
                ],
                name,
            )
        })
        .expect_err("a server that does not start")
    };
    let mark_first = format!("\u{feff}[\"{PEOPLE}\"]");
    let space_first = format!("\u{a0}[\"{PEOPLE}\"]");
    let line_first = format!("\u{85}[\"{PEOPLE}\"]");

    for issuers in [
        mark_first.as_str(),
        space_first.as_str(),
        line_first.as_str(),
    ] {
        assert_eq!(
            told(issuers),
            "CLIENT_CERT_ISSUERS is not JSON. See src/auth.rs.",
            "{issuers:?}"
        );
    }

    // A no-break space is not nothing: this is a setting somebody set.
    let half = identify_from(&|name| {
        among(
            &[
                ("CLIENT_CERT_SUBJECT_HEADER", "x-subject"),
                ("CLIENT_CERT_ISSUERS", "\u{a0}"),
            ],
            name,
        )
    })
    .expect_err("a server that does not start");

    assert!(
        half.starts_with("CLIENT_CERT_ISSUERS is set and CLIENT_CERT_ISSUER_HEADER is not."),
        "{half}"
    );
}
