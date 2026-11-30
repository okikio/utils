//! Generator tests on the sample bundle in `tests/sample/bundle/`, which `tests/sample/sample.ts` exports from TypeScript.

#![allow(missing_docs)]

include!("sample/generated.rs");

use okikio_contract::{Absent, Error, Nullable, Open};
use std::path::Path;
use std::process::{Command, Stdio};

fn bundle() -> &'static Path {
    Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/sample/bundle"))
}

fn rustfmt(source: &str) -> String {
    use std::io::Write;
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
    assert!(output.status.success(), "rustfmt failed");
    String::from_utf8(output.stdout).expect("rustfmt writes UTF-8")
}

#[test]
fn generated_sample_is_current() {
    let bundle = okikio_contract_gen::load(bundle()).expect("the sample bundle loads");
    let source = okikio_contract_gen::generate(&bundle, &[]).expect("the sample bundle generates");
    let committed = include_str!("sample/generated.rs");
    assert!(
        rustfmt(&source) == committed,
        "tests/sample/generated.rs is stale: run tests/sample/sample.ts, then okikio-contract-gen and rustfmt"
    );
}

#[test]
fn checks_every_digest() {
    let folder = std::env::temp_dir().join(format!("okikio-contract-gen-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&folder);
    std::fs::create_dir_all(folder.join("sample")).unwrap();
    for path in [
        "index.json",
        "sample/sample.policy.json",
        "sample/sample.reading.json",
    ] {
        std::fs::copy(bundle().join(path), folder.join(path)).unwrap();
    }
    assert!(okikio_contract_gen::load(&folder).is_ok());
    let path = folder.join("sample/sample.policy.json");
    let text = std::fs::read_to_string(&path)
        .unwrap()
        .replace("\"leaseMs\"", "\"leaseSeconds\"");
    std::fs::write(&path, text).unwrap();
    let error = okikio_contract_gen::load(&folder).unwrap_err();
    assert!(
        error.contains("sample/sample.policy.json does not match its digest"),
        "{error}"
    );
    let _ = std::fs::remove_dir_all(&folder);
}

#[test]
fn selects_contracts_and_refuses_unknown_ids() {
    let bundle = okikio_contract_gen::load(bundle()).unwrap();
    let only = okikio_contract_gen::generate(&bundle, &["sample.policy".into()]).unwrap();
    assert!(only.contains("pub mod sample_policy") && !only.contains("pub mod sample_reading"));
    assert!(
        okikio_contract_gen::generate(&bundle, &["nope".into()])
            .unwrap_err()
            .contains("no contract nope")
    );
}

fn document(directions: serde_json::Value, profile: &str) -> serde_json::Value {
    serde_json::json!({
        "id": "probe", "version": 1, "area": "probe", "profile": profile, "read": "preserve", "write": "exact",
        "directions": directions, "rules": [], "limits": {}, "fixtures": { "accept": [], "reject": [] }, "opaque": []
    })
}

fn generate(document: serde_json::Value) -> Result<String, String> {
    let text = okikio_contract_gen::canonical(&document)?;
    let bundle = okikio_contract_gen::Bundle {
        digest: "sha256:test".into(),
        documents: vec![(document, text)],
    };
    okikio_contract_gen::generate(&bundle, &[])
}

#[test]
fn refuses_what_rust_readers_cannot_check() {
    let pattern = serde_json::json!({ "type": "string", "pattern": "^a$" });
    let error = generate(document(
        serde_json::json!({ "input": pattern, "output": pattern }),
        "portable",
    ))
    .unwrap_err();
    assert!(error.contains("pattern needs a named rule"), "{error}");
    let unknown = serde_json::json!({ "type": "string", "x-custom": 1 });
    let error = generate(document(
        serde_json::json!({ "input": unknown, "output": unknown }),
        "portable",
    ))
    .unwrap_err();
    assert!(error.contains("x-custom is not supported"), "{error}");
    let opaque = serde_json::json!({ "x-opaque": "refine" });
    let error = generate(document(
        serde_json::json!({ "input": opaque, "output": {} }),
        "portable",
    ))
    .unwrap_err();
    assert!(error.contains("opaque"), "{error}");
    let plain = serde_json::json!({ "type": "string" });
    let error = generate(document(
        serde_json::json!({ "input": plain, "output": plain }),
        "typescript",
    ))
    .unwrap_err();
    assert!(error.contains("only portable"), "{error}");
}

#[test]
fn reads_defaults_keeps_unknown_fields_and_writes_declared_fields() {
    let text = r#"{"value":7,"at":"2026-11-30T00:00:00Z","note":null,"later":{"a":1}}"#;
    let reading = okikio_contract::parse::<sample_reading::Contract>(text).unwrap();
    assert_eq!(reading.unit, Open::Known(sample_reading::ReadingUnit::Byte));
    assert_eq!(reading.note, Nullable::Null);
    assert_eq!(reading.amount, Absent(None));
    assert_eq!(
        reading.extra.get("later"),
        Some(&serde_json::json!({ "a": 1 }))
    );
    let written = okikio_contract::write::<sample_reading::Contract>(&reading).unwrap();
    assert_eq!(
        written,
        r#"{"at":"2026-11-30T00:00:00Z","note":null,"unit":"byte","value":7}"#
    );
}

#[test]
fn keeps_an_unknown_enum_value_and_refuses_limits() {
    let text = r#"{"value":1,"at":"2026-11-30T00:00:00Z","note":null,"unit":"joule"}"#;
    let reading = okikio_contract::parse::<sample_reading::Contract>(text).unwrap();
    assert_eq!(reading.unit, Open::Unknown("joule".into()));
    let deep = r#"{"value":1,"at":"2026-11-30T00:00:00Z","note":null,"labels":{"a":true},"later":[[[[[[[[1]]]]]]]]}"#;
    assert!(matches!(
        okikio_contract::parse::<sample_reading::Contract>(deep),
        Err(Error::Limit(_))
    ));
    assert!(matches!(
        okikio_contract::parse::<sample_policy::Contract>("{"),
        Err(Error::Json(_))
    ));
}

#[test]
fn checks_the_output_when_writing() {
    let mut policy =
        okikio_contract::parse::<sample_policy::Contract>(r#"{"leaseMs":5,"mode":"fast"}"#)
            .unwrap();
    assert_eq!(policy.maximum_borrows, 1);
    policy.lease_ms = 0;
    assert!(matches!(
        okikio_contract::write::<sample_policy::Contract>(&policy),
        Err(Error::Invalid(_))
    ));
}
