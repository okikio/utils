//! Named rules: the Rust implementation of each rule that `@okikio/schema/contract` names.
//!
//! The TypeScript implementation is `check()` in `packages/schema/contract/rules.ts`. Both run the shared cases in
//! `packages/schema/contract/fixtures/rules.json`.

use serde::Deserialize;
use serde_json::Value;

/// Largest integer that a JavaScript number holds exactly: 2^53 - 1.
pub const MAX_SAFE_INTEGER: i64 = 9_007_199_254_740_991;

/// A rule as a contract records it in `x-rule`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Rule {
    /// Rule name, for example `rfc3339-instant`.
    pub name: String,
    /// Inclusive lower bound, for `safe-integer` and `length`.
    #[serde(default)]
    pub minimum: Option<i64>,
    /// Inclusive upper bound, for `safe-integer` and `length`.
    #[serde(default)]
    pub maximum: Option<i64>,
    /// Largest count of digits before and after the point together, for `decimal-string`.
    #[serde(default)]
    pub digits: Option<u64>,
    /// Largest count of digits after the point, for `decimal-string`.
    #[serde(default)]
    pub scale: Option<u64>,
    /// Maximum nesting, for `json`.
    #[serde(default)]
    pub depth: Option<u64>,
    /// Maximum nodes, for `json`.
    #[serde(default)]
    pub nodes: Option<u64>,
    /// Maximum UTF-16 code units of keys and strings, for `json`.
    #[serde(default)]
    pub units: Option<u64>,
}

/// Every rule name that this runtime implements.
pub const NAMES: [&str; 6] = [
    "rfc3339-instant",
    "safe-integer",
    "integer-string",
    "decimal-string",
    "length",
    "json",
];

/// Run one rule on a value. Returns `None` for an unknown rule name, so a caller can refuse it.
pub fn check(rule: &Rule, value: &Value) -> Option<bool> {
    Some(match rule.name.as_str() {
        "rfc3339-instant" => value.as_str().is_some_and(instant),
        "safe-integer" => safe_integer(value).is_some_and(|number| {
            rule.minimum.is_none_or(|minimum| number >= minimum)
                && rule.maximum.is_none_or(|maximum| number <= maximum)
        }),
        "integer-string" => value.as_str().is_some_and(integer),
        "decimal-string" => value.as_str().is_some_and(|text| {
            decimal(text) && {
                let (total, fraction) = counts(text);
                rule.digits.is_none_or(|digits| total <= digits)
                    && rule.scale.is_none_or(|scale| fraction <= scale)
            }
        }),
        "length" => value.as_str().is_some_and(|text| {
            let units = utf16_len(text) as i64;
            rule.minimum.is_none_or(|minimum| units >= minimum)
                && rule.maximum.is_none_or(|maximum| units <= maximum)
        }),
        "json" => bounded(
            value,
            rule.depth.unwrap_or(128),
            rule.nodes.unwrap_or(1_000_000),
            rule.units.unwrap_or(16_777_216),
        ),
        _ => return None,
    })
}

/// Length of a string in UTF-16 code units, as JavaScript counts it.
pub fn utf16_len(text: &str) -> usize {
    text.chars().map(char::len_utf16).sum()
}

/// The integer of a JSON number, when it is an integer from -(2^53 - 1) to 2^53 - 1.
pub fn safe_integer(value: &Value) -> Option<i64> {
    let number = value.as_number()?;
    if let Some(integer) = number.as_i64() {
        return (-MAX_SAFE_INTEGER..=MAX_SAFE_INTEGER)
            .contains(&integer)
            .then_some(integer);
    }
    if number.as_u64().is_some() {
        return None;
    }
    let float = number.as_f64()?;
    (float.fract() == 0.0 && float.abs() <= MAX_SAFE_INTEGER as f64).then_some(float as i64)
}

/// Read `count` ASCII digits at `at`.
fn digits(bytes: &[u8], at: usize, count: usize) -> Option<u32> {
    let slice = bytes.get(at..at + count)?;
    slice.iter().try_fold(0_u32, |total, byte| {
        byte.is_ascii_digit()
            .then(|| total * 10 + u32::from(byte - b'0'))
    })
}

/// Days in a month of the proleptic Gregorian calendar.
fn days(year: u32, month: u32) -> u32 {
    match month {
        2 if year % 4 == 0 && (year % 100 != 0 || year % 400 == 0) => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}

/// `YYYY-MM-DDTHH:MM:SS[.fraction](Z|±HH:MM)` with upper-case `T` and `Z`, a real day and no leap second.
pub fn instant(text: &str) -> bool {
    let bytes = text.as_bytes();
    let field = |at, count| digits(bytes, at, count);
    let (Some(year), Some(month), Some(day), Some(hour), Some(minute), Some(second)) = (
        field(0, 4),
        field(5, 2),
        field(8, 2),
        field(11, 2),
        field(14, 2),
        field(17, 2),
    ) else {
        return false;
    };
    if bytes.get(4) != Some(&b'-')
        || bytes.get(7) != Some(&b'-')
        || bytes.get(10) != Some(&b'T')
        || bytes.get(13) != Some(&b':')
        || bytes.get(16) != Some(&b':')
    {
        return false;
    }
    let mut at = 19;
    if bytes.get(at) == Some(&b'.') {
        let start = at + 1;
        at = start;
        while bytes.get(at).is_some_and(u8::is_ascii_digit) {
            at += 1;
        }
        if at == start {
            return false;
        }
    }
    let offset = match bytes.get(at) {
        Some(b'Z') => at + 1 == bytes.len(),
        Some(b'+' | b'-') => {
            at + 6 == bytes.len()
                && bytes[at + 3] == b':'
                && field(at + 1, 2).is_some_and(|hours| hours <= 23)
                && field(at + 4, 2).is_some_and(|minutes| minutes <= 59)
        }
        _ => false,
    };
    offset
        && (1..=12).contains(&month)
        && day >= 1
        && day <= days(year, month)
        && hour <= 23
        && minute <= 59
        && second <= 59
}

/// Base-10 integer text of any size: an optional `-` and ASCII digits with no leading zero.
pub fn integer(text: &str) -> bool {
    let body = text.strip_prefix('-').unwrap_or(text);
    !body.is_empty()
        && body.bytes().all(|byte| byte.is_ascii_digit())
        && (body == "0" || !body.starts_with('0'))
}

/// Digits of decimal text that already passed [`decimal`]: all digits, and the digits after the point.
/// A sign and the point do not count.
pub fn counts(text: &str) -> (u64, u64) {
    let body = text.strip_prefix('-').unwrap_or(text);
    match body.split_once('.') {
        Some((whole, fraction)) => ((whole.len() + fraction.len()) as u64, fraction.len() as u64),
        None => (body.len() as u64, 0),
    }
}

/// Base-10 decimal text: an optional `-`, digits with no leading zero, an optional fraction.
pub fn decimal(text: &str) -> bool {
    let body = text.strip_prefix('-').unwrap_or(text);
    let (whole, fraction) = match body.split_once('.') {
        Some((whole, fraction)) => (whole, Some(fraction)),
        None => (body, None),
    };
    let digits_only =
        |part: &str| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit());
    digits_only(whole)
        && (whole == "0" || !whole.starts_with('0'))
        && fraction.is_none_or(digits_only)
}

/// A JSON value inside depth, node and UTF-16 unit limits. A primitive root has depth zero.
pub fn bounded(value: &Value, depth: u64, nodes: u64, units: u64) -> bool {
    let mut seen = 0_u64;
    let mut text = 0_u64;
    let mut stack = vec![(value, 0_u64)];
    while let Some((item, level)) = stack.pop() {
        seen += 1;
        if seen > nodes {
            return false;
        }
        match item {
            Value::Null | Value::Bool(_) | Value::Number(_) => {}
            Value::String(value) => {
                text += utf16_len(value) as u64;
                if text > units {
                    return false;
                }
            }
            Value::Array(items) => {
                if level + 1 > depth {
                    return false;
                }
                stack.extend(items.iter().map(|entry| (entry, level + 1)));
            }
            Value::Object(entries) => {
                if level + 1 > depth {
                    return false;
                }
                for (key, entry) in entries {
                    text += utf16_len(key) as u64;
                    if text > units {
                        return false;
                    }
                    stack.push((entry, level + 1));
                }
            }
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Deserialize)]
    struct Case {
        rule: Rule,
        accept: Vec<Value>,
        reject: Vec<Value>,
    }

    #[test]
    fn runs_the_shared_rule_cases() {
        let cases: Vec<Case> = serde_json::from_str(include_str!(
            "../../../packages/schema/contract/fixtures/rules.json"
        ))
        .unwrap();
        let mut names = std::collections::BTreeSet::new();
        for case in cases {
            names.insert(case.rule.name.clone());
            for value in case.accept {
                assert_eq!(
                    check(&case.rule, &value),
                    Some(true),
                    "{} accepts {value}",
                    case.rule.name
                );
            }
            for value in case.reject {
                assert_eq!(
                    check(&case.rule, &value),
                    Some(false),
                    "{} rejects {value}",
                    case.rule.name
                );
            }
        }
        assert_eq!(names, NAMES.iter().map(|name| (*name).to_owned()).collect());
    }

    #[test]
    fn refuses_an_unknown_rule() {
        let rule = Rule {
            name: "nope".into(),
            minimum: None,
            maximum: None,
            digits: None,
            scale: None,
            depth: None,
            nodes: None,
            units: None,
        };
        assert_eq!(check(&rule, &Value::Null), None);
    }
}
