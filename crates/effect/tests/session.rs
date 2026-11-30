//! Session and effect conformance: the generated Rust types agree with the TypeScript contracts in `contracts/`.

#![allow(missing_docs)]

use okikio_contract::{Absent, Error};
use okikio_effect::frame::{self, Frame, Frames};
use okikio_effect::generated::{capability_session_policy, capability_session_reference};
use okikio_effect::{Policy, Reference, envelope};
use std::path::Path;
use std::process::{Command, Stdio};

#[test]
fn generated_types_are_current() {
    use std::io::Write;
    let folder = Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/../../contracts"));
    let bundle = okikio_contract_gen::load(folder).expect("contracts/ loads with every digest");
    let source = okikio_contract_gen::generate(&bundle, &[]).expect("contracts/ generates");
    let mut child = Command::new("rustfmt")
        .args(["--edition", "2024"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("rustfmt runs");
    child
        .stdin
        .take()
        .expect("stdin")
        .write_all(source.as_bytes())
        .expect("write to rustfmt");
    let output = child.wait_with_output().expect("rustfmt finishes");
    assert!(
        String::from_utf8(output.stdout).expect("UTF-8") == include_str!("../src/generated.rs"),
        "src/generated.rs is stale: run `mise run contracts`"
    );
}

#[test]
fn passes_every_session_case() {
    okikio_contract::conformance::assert::<capability_session_reference::Contract>();
    okikio_contract::conformance::assert::<capability_session_policy::Contract>();
}

#[test]
fn applies_the_policy_default_and_refuses_unknown_fields() {
    let policy: Policy = okikio_contract::parse::<capability_session_policy::Contract>(
        r#"{"leaseMs":30,"idleMs":60,"borrowMs":90}"#,
    )
    .unwrap();
    assert_eq!(policy.maximum_borrows, 1);
    let extra = r#"{"leaseMs":30,"idleMs":60,"borrowMs":90,"cache":true}"#;
    assert!(matches!(
        okikio_contract::parse::<capability_session_policy::Contract>(extra),
        Err(Error::Invalid(_))
    ));
}

#[test]
fn never_writes_a_null_host() {
    let text =
        r#"{"id":"s","resource":"browser","owner":{"id":"w","generation":2},"incarnation":"i"}"#;
    let reference: Reference =
        okikio_contract::parse::<capability_session_reference::Contract>(text).unwrap();
    assert_eq!(reference.host, Absent(None));
    let written =
        okikio_contract::write::<capability_session_reference::Contract>(&reference).unwrap();
    assert!(!written.contains("host"), "{written}");
    let null = r#"{"id":"s","resource":"browser","owner":{"id":"w","generation":2},"incarnation":"i","host":null}"#;
    assert!(okikio_contract::parse::<capability_session_reference::Contract>(null).is_err());
}

#[test]
fn round_trips_effect_and_reading_frames() {
    let saved = envelope::read(
        r#"{"id":"file.saved","key":"run-1/save","value":{"path":"/a.txt"},"trace":"t"}"#,
    )
    .unwrap();
    let reading = okikio_contract::parse::<
        okikio_effect::generated::capability_meter_reading::Contract,
    >(r#"{"value":1.5,"at":"2026-11-30T12:00:00Z"}"#)
    .unwrap();
    let mut frames = Frames::new(Vec::new());
    frames.effect(&saved).unwrap();
    frames.reading("usage.cpu", &reading).unwrap();
    let text = String::from_utf8(frames.into_inner()).unwrap();
    let lines: Vec<&str> = text.lines().collect();
    assert_eq!(
        lines[0],
        r#"{"frame":"effect","value":{"id":"file.saved","key":"run-1/save","value":{"path":"/a.txt"}}}"#
    );
    let mut expected = saved.clone();
    expected.extra.clear();
    assert_eq!(frame::read(lines[0]).unwrap(), Frame::Effect(expected));
    assert_eq!(
        frame::read(lines[1]).unwrap(),
        Frame::Reading {
            meter: "usage.cpu".into(),
            reading
        }
    );
    assert!(frame::read(r#"{"frame":"other","value":1}"#).is_err());
    assert!(
        frame::read(r#"{"frame":"reading","value":{"value":1,"at":"2026-11-30T12:00:00Z"}}"#)
            .is_err()
    );
}

#[test]
fn refuses_a_frame_past_the_byte_limit() {
    let big = format!(
        r#"{{"id":"x","key":"k","value":"{}"}}"#,
        "a".repeat(frame::limit())
    );
    assert!(envelope::read(&big).is_err());
}
