//! Check a JSON value against the JSON Schema subset that contract documents use, and apply or strip declared fields.
//!
//! Serde checks types, but not bounds, required fields, unknown fields or named rules. This module checks them on the
//! parsed JSON value before typed deserialization can lose information, and again on the written value.

use crate::rules::{Rule, check, utf16_len};
use serde_json::{Map, Value};

/// One problem found in a value.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Issue {
    /// JSON pointer into the value.
    pub path: String,
    /// What is wrong.
    pub message: String,
}

/// Compare two JSON values, with numbers compared by value, so `1` and `1.0` are equal as in JavaScript.
pub fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        (Value::Array(x), Value::Array(y)) => {
            x.len() == y.len() && x.iter().zip(y).all(|(x, y)| same(x, y))
        }
        (Value::Object(x), Value::Object(y)) => {
            x.len() == y.len()
                && x.iter()
                    .all(|(key, value)| y.get(key).is_some_and(|other| same(value, other)))
        }
        _ => a == b,
    }
}

fn type_matches(name: &str, value: &Value) -> bool {
    match name {
        "object" => value.is_object(),
        "array" => value.is_array(),
        "string" => value.is_string(),
        "boolean" => value.is_boolean(),
        "null" => value.is_null(),
        "number" => value.is_number(),
        "integer" => value.as_f64().is_some_and(|number| number.fract() == 0.0),
        _ => false,
    }
}

fn escape(segment: &str) -> String {
    segment.replace('~', "~0").replace('/', "~1")
}

/// Check `value` against `schema` and return every problem. An empty list means the value is valid.
pub fn validate(schema: &Value, value: &Value) -> Vec<Issue> {
    let mut issues = Vec::new();
    visit(schema, value, "", &mut issues);
    issues
}

fn visit(schema: &Value, value: &Value, path: &str, issues: &mut Vec<Issue>) {
    let Some(node) = schema.as_object() else {
        if schema == &Value::Bool(false) {
            issues.push(Issue {
                path: path.into(),
                message: "no value is allowed here".into(),
            });
        }
        return;
    };
    let mut fail = |message: String| {
        issues.push(Issue {
            path: path.into(),
            message,
        })
    };
    if let Some(Value::String(name)) = node.get("type")
        && !type_matches(name, value)
    {
        fail(format!("expected {name}"));
        return;
    }
    if let Some(Value::Array(options)) = node.get("enum")
        && !options.iter().any(|option| same(option, value))
    {
        fail("value is not one of the allowed values".into());
    }
    if let Some(expected) = node.get("const")
        && !same(expected, value)
    {
        fail("value is not the required constant".into());
    }
    if let Some(number) = value.as_f64() {
        let bound = |key: &str| node.get(key).and_then(Value::as_f64);
        if bound("minimum").is_some_and(|minimum| number < minimum)
            || bound("maximum").is_some_and(|maximum| number > maximum)
            || bound("exclusiveMinimum").is_some_and(|minimum| number <= minimum)
            || bound("exclusiveMaximum").is_some_and(|maximum| number >= maximum)
        {
            fail("number is outside the declared bounds".into());
        }
    }
    if let Some(text) = value.as_str() {
        let length = text.chars().count() as u64;
        let bound = |key: &str| node.get(key).and_then(Value::as_u64);
        if bound("minLength").is_some_and(|minimum| length < minimum)
            || bound("maxLength").is_some_and(|maximum| length > maximum)
        {
            fail("string length is outside the declared bounds".into());
        }
    }
    if let Some(rule) = node.get("x-rule") {
        match serde_json::from_value::<Rule>(rule.clone())
            .ok()
            .and_then(|rule| check(&rule, value))
        {
            Some(true) => {}
            Some(false) => fail(format!("value does not satisfy the rule {rule}")),
            None => fail(format!("unknown rule {rule}")),
        }
    }
    if let Some(Value::Array(branches)) = node.get("anyOf")
        && !branches
            .iter()
            .any(|branch| validate(branch, value).is_empty())
    {
        fail("value matches no allowed form".into());
    }
    if let Value::Object(entries) = value {
        object(node, entries, path, issues);
    }
    if let Value::Array(items) = value {
        array(node, items, path, issues);
    }
}

fn object(
    node: &Map<String, Value>,
    entries: &Map<String, Value>,
    path: &str,
    issues: &mut Vec<Issue>,
) {
    let properties = node.get("properties").and_then(Value::as_object);
    if let Some(Value::Array(required)) = node.get("required") {
        for name in required.iter().filter_map(Value::as_str) {
            if !entries.contains_key(name) {
                issues.push(Issue {
                    path: format!("{path}/{}", escape(name)),
                    message: "required field is absent".into(),
                });
            }
        }
    }
    for (key, entry) in entries {
        let at = format!("{path}/{}", escape(key));
        match properties.and_then(|properties| properties.get(key)) {
            Some(schema) => visit(schema, entry, &at, issues),
            None => match node.get("additionalProperties") {
                Some(Value::Bool(false)) => issues.push(Issue {
                    path: at,
                    message: "unknown field".into(),
                }),
                Some(schema @ Value::Object(_)) => visit(schema, entry, &at, issues),
                _ => {}
            },
        }
    }
}

fn array(node: &Map<String, Value>, items: &[Value], path: &str, issues: &mut Vec<Issue>) {
    let count = items.len() as u64;
    if node
        .get("minItems")
        .and_then(Value::as_u64)
        .is_some_and(|minimum| count < minimum)
        || node
            .get("maxItems")
            .and_then(Value::as_u64)
            .is_some_and(|maximum| count > maximum)
    {
        issues.push(Issue {
            path: path.into(),
            message: "array length is outside the declared bounds".into(),
        });
    }
    let prefix = node
        .get("prefixItems")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    for (index, item) in items.iter().enumerate() {
        let at = format!("{path}/{index}");
        if let Some(schema) = prefix.get(index).or_else(|| node.get("items")) {
            visit(schema, item, &at, issues);
        }
    }
}

/// Pick the `anyOf` branch whose `type` matches a value, or the schema itself.
fn branch<'a>(schema: &'a Value, value: &Value) -> &'a Value {
    match schema.get("anyOf").and_then(Value::as_array) {
        Some(branches) => branches
            .iter()
            .find(|branch| {
                branch
                    .get("type")
                    .and_then(Value::as_str)
                    .is_some_and(|name| type_matches(name, value))
            })
            .unwrap_or(schema),
        None => schema,
    }
}

/// Add each absent field that has a `default`, at every level of `value`, as TypeScript readers do.
pub fn apply_defaults(schema: &Value, value: &mut Value) {
    let schema = branch(schema, value);
    match value {
        Value::Object(entries) => {
            let Some(properties) = schema.get("properties").and_then(Value::as_object) else {
                return;
            };
            for (key, field) in properties {
                if let Some(default) = field.get("default")
                    && !entries.contains_key(key)
                {
                    entries.insert(key.clone(), default.clone());
                }
                if let Some(entry) = entries.get_mut(key) {
                    apply_defaults(field, entry);
                }
            }
            if let Some(extra @ Value::Object(_)) = schema.get("additionalProperties") {
                for (key, entry) in entries.iter_mut() {
                    if !properties.contains_key(key) {
                        apply_defaults(extra, entry);
                    }
                }
            }
        }
        Value::Array(items) => {
            if let Some(item) = schema.get("items").filter(|item| item.is_object()) {
                items
                    .iter_mut()
                    .for_each(|entry| apply_defaults(item, entry));
            }
        }
        _ => {}
    }
}

/// Remove every field that `schema` does not declare, at every level, so a writer writes only declared fields.
pub fn strip(schema: &Value, value: &mut Value) {
    let schema = branch(schema, value);
    match value {
        Value::Object(entries) => {
            let Some(properties) = schema.get("properties").and_then(Value::as_object) else {
                return;
            };
            let properties = Some(properties);
            let extra = schema
                .get("additionalProperties")
                .filter(|extra| extra.is_object());
            entries.retain(|key, _| {
                properties.is_some_and(|properties| properties.contains_key(key)) || extra.is_some()
            });
            for (key, entry) in entries.iter_mut() {
                if let Some(field) = properties
                    .and_then(|properties| properties.get(key))
                    .or(extra)
                {
                    strip(field, entry);
                }
            }
        }
        Value::Array(items) => {
            if let Some(item) = schema.get("items").filter(|item| item.is_object()) {
                items.iter_mut().for_each(|entry| strip(item, entry));
            }
        }
        _ => {}
    }
}

/// Nesting depth and node count of a value. A primitive root has depth zero.
pub fn size(value: &Value) -> (u64, u64) {
    let mut deepest = 0;
    let mut nodes = 0;
    let mut stack = vec![(value, 0_u64)];
    while let Some((item, level)) = stack.pop() {
        nodes += 1;
        match item {
            Value::Array(items) => {
                deepest = deepest.max(level + 1);
                stack.extend(items.iter().map(|entry| (entry, level + 1)));
            }
            Value::Object(entries) => {
                deepest = deepest.max(level + 1);
                stack.extend(entries.values().map(|entry| (entry, level + 1)));
            }
            _ => {}
        }
    }
    (deepest, nodes)
}

/// Length in UTF-16 code units, re-exported for generated code.
pub fn units(text: &str) -> usize {
    utf16_len(text)
}
