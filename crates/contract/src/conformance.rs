//! Run the shared cases of a contract against a generated Rust type.
//!
//! The cases are the accepted and rejected cases of the document, plus the cases of a newer writer that
//! `@okikio/schema/contract` derives the same way: an unknown field `newerWriterField` on every object that keeps
//! unknown fields, and the value `newer-writer-value` in place of each open enum value.

use crate::validate::{same, validate};
use crate::{Contract, Document, read, write};
use serde_json::{Map, Value, json};

/// Name of the unknown field of a derived case.
pub const FIELD: &str = "newerWriterField";
/// Value that replaces an open enum value in a derived case.
pub const ENUM_VALUE: &str = "newer-writer-value";

/// Value of the unknown field of a derived case.
pub fn field_value() -> Value {
    json!({ "added": "by a newer writer", "items": [1, "two"] })
}

/// One case that the Rust type did not pass.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Failure {
    /// Case name.
    pub name: String,
    /// What went wrong.
    pub reason: String,
}

fn branch<'a>(schema: &'a Value, value: &Value) -> &'a Value {
    let Some(branches) = schema.get("anyOf").and_then(Value::as_array) else {
        return schema;
    };
    let kind = match value {
        Value::Null => "null",
        Value::Bool(_) => "boolean",
        Value::Number(_) => "number",
        Value::String(_) => "string",
        Value::Array(_) => "array",
        Value::Object(_) => "object",
    };
    branches
        .iter()
        .find(|branch| {
            let name = branch.get("type").and_then(Value::as_str);
            name == Some(kind) || (kind == "number" && name == Some("integer"))
        })
        .unwrap_or(schema)
}

fn property<'a>(schema: &'a Value, key: &str) -> &'a Value {
    static NONE: Value = Value::Null;
    schema
        .get("properties")
        .and_then(|properties| properties.get(key))
        .unwrap_or(&NONE)
}

fn add_field(schema: &Value, input: &Value, output: &Value) -> (Value, Value) {
    let schema = branch(schema, input);
    match (input, output) {
        (Value::Object(input), Value::Object(output)) => {
            let mut next_input = Map::new();
            let mut next_output = output.clone();
            for (key, value) in input {
                let (inner, outer) = add_field(
                    property(schema, key),
                    value,
                    output.get(key).unwrap_or(value),
                );
                next_input.insert(key.clone(), inner);
                if output.contains_key(key) {
                    next_output.insert(key.clone(), outer);
                }
            }
            // A record (`additionalProperties` is a schema) types every extra field, so it gets no unknown field.
            let open = matches!(
                schema.get("additionalProperties"),
                None | Some(Value::Bool(true))
            );
            if schema.get("type").and_then(Value::as_str) == Some("object")
                && open
                && !input.contains_key(FIELD)
            {
                next_input.insert(FIELD.into(), field_value());
                next_output.insert(FIELD.into(), field_value());
            }
            (Value::Object(next_input), Value::Object(next_output))
        }
        (Value::Array(input), Value::Array(output)) if input.len() == output.len() => {
            let items = schema.get("items").unwrap_or(&Value::Null);
            let (left, right) = input
                .iter()
                .zip(output)
                .map(|(value, out)| add_field(items, value, out))
                .unzip();
            (Value::Array(left), Value::Array(right))
        }
        _ => (input.clone(), output.clone()),
    }
}

fn replace_enum(schema: &Value, input: &Value, output: &Value) -> Option<(Value, Value)> {
    let schema = branch(schema, input);
    if schema.get("x-enum").is_some_and(Value::is_array) && input.is_string() {
        return Some((Value::from(ENUM_VALUE), Value::from(ENUM_VALUE)));
    }
    match (input, output) {
        (Value::Object(input), Value::Object(output)) => {
            let mut changed = false;
            let mut next_input = input.clone();
            let mut next_output = output.clone();
            for (key, value) in input {
                if let Some((inner, outer)) = replace_enum(
                    property(schema, key),
                    value,
                    output.get(key).unwrap_or(value),
                ) {
                    changed = true;
                    next_input.insert(key.clone(), inner);
                    if output.contains_key(key) {
                        next_output.insert(key.clone(), outer);
                    }
                }
            }
            changed.then_some((Value::Object(next_input), Value::Object(next_output)))
        }
        (Value::Array(input), Value::Array(output)) if input.len() == output.len() => {
            let items = schema.get("items").unwrap_or(&Value::Null);
            let pairs: Vec<_> = input
                .iter()
                .zip(output)
                .map(|(value, out)| replace_enum(items, value, out))
                .collect();
            if pairs.iter().all(Option::is_none) {
                return None;
            }
            let left = pairs
                .iter()
                .zip(input)
                .map(|(pair, value)| pair.as_ref().map_or(value, |pair| &pair.0).clone());
            let right = pairs
                .iter()
                .zip(output)
                .map(|(pair, value)| pair.as_ref().map_or(value, |pair| &pair.1).clone());
            Some((Value::Array(left.collect()), Value::Array(right.collect())))
        }
        _ => None,
    }
}

/// Every accepted case of a document: authored, then derived, each as `(name, input, expected output)`.
pub fn accepted(document: &Document) -> Vec<(String, Value, Value)> {
    let schema = &document.directions.input;
    let mut cases = Vec::new();
    let mut derived = Vec::new();
    for case in &document.fixtures.accept {
        let output = case.output.clone().unwrap_or_else(|| case.input.clone());
        if document.read == "preserve" {
            let (input, expected) = add_field(schema, &case.input, &output);
            if input != case.input {
                derived.push((format!("{} / newer field", case.name), input, expected));
            }
        }
        if let Some((input, expected)) = replace_enum(schema, &case.input, &output) {
            derived.push((format!("{} / newer enum value", case.name), input, expected));
        }
        cases.push((case.name.clone(), case.input.clone(), output));
    }
    cases.extend(derived);
    cases
}

/// Run every case of contract `C` and return the failures. An empty list means the Rust type agrees with TypeScript.
///
/// An accepted case must read, return the expected output, and write a value that passes the output schema. A
/// rejected case must fail to read.
pub fn run<C: Contract>() -> Vec<Failure> {
    let document = C::document();
    let mut failures = Vec::new();
    let mut fail = |name: &str, reason: String| {
        failures.push(Failure {
            name: name.into(),
            reason,
        })
    };
    for (name, input, expected) in accepted(document) {
        let value = match read::<C>(input) {
            Ok(value) => value,
            Err(error) => {
                fail(&name, format!("must be accepted: {error}"));
                continue;
            }
        };
        match serde_json::to_value(&value) {
            Ok(actual) if same(&actual, &expected) => {}
            Ok(actual) => fail(&name, format!("returned {actual}, not {expected}")),
            Err(error) => fail(&name, format!("cannot serialize: {error}")),
        }
        match write::<C>(&value).map(|text| serde_json::from_str::<Value>(&text)) {
            Ok(Ok(written)) => {
                let issues = validate(&document.directions.output, &written);
                if !issues.is_empty() {
                    fail(
                        &name,
                        format!("wrote a value outside the output schema: {issues:?}"),
                    );
                }
            }
            Ok(Err(error)) => fail(&name, format!("wrote text that is not JSON: {error}")),
            Err(error) => fail(&name, format!("cannot write: {error}")),
        }
    }
    for case in &document.fixtures.reject {
        if read::<C>(case.input.clone()).is_ok() {
            fail(&case.name, "must be rejected".into());
        }
    }
    failures
}

/// Run every case of contract `C` and panic with the list of failures. Use it in a `#[test]`.
///
/// # Panics
///
/// When a case fails.
pub fn assert<C: Contract>() {
    let failures = run::<C>();
    assert!(
        failures.is_empty(),
        "contract {} failed {} case(s): {failures:#?}",
        C::ID,
        failures.len()
    );
}
