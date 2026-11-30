//! Canonical JSON, byte for byte the same as `canonical()` in `@okikio/schema/contract`.
//!
//! Object keys are sorted by UTF-16 code units, strings are escaped as `JSON.stringify` escapes them, and numbers use
//! the ECMAScript form. A number that ECMAScript writes with an exponent (below 1e-6 or from 1e21) is refused instead
//! of guessed, so a digest never differs between the two implementations.

use serde_json::Value;
use std::fmt::Write;

/// Write a JSON value as canonical text.
///
/// # Errors
///
/// When a number needs the ECMAScript exponent form.
pub fn canonical(value: &Value) -> Result<String, String> {
    let mut out = String::new();
    write(value, &mut out)?;
    Ok(out)
}

fn write(value: &Value, out: &mut String) -> Result<(), String> {
    match value {
        Value::Null => out.push_str("null"),
        Value::Bool(flag) => out.push_str(if *flag { "true" } else { "false" }),
        Value::Number(number) => number_text(number, out)?,
        Value::String(text) => string(text, out),
        Value::Array(items) => {
            out.push('[');
            for (index, item) in items.iter().enumerate() {
                if index > 0 {
                    out.push(',');
                }
                write(item, out)?;
            }
            out.push(']');
        }
        Value::Object(entries) => {
            let mut keys: Vec<&String> = entries.keys().collect();
            keys.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
            out.push('{');
            for (index, key) in keys.into_iter().enumerate() {
                if index > 0 {
                    out.push(',');
                }
                string(key, out);
                out.push(':');
                write(&entries[key], out)?;
            }
            out.push('}');
        }
    }
    Ok(())
}

fn number_text(number: &serde_json::Number, out: &mut String) -> Result<(), String> {
    if let Some(integer) = number.as_i64() {
        let _ = write!(out, "{integer}");
        return Ok(());
    }
    if let Some(integer) = number.as_u64() {
        if integer as f64 >= 1e21 {
            return Err(format!("{integer} needs the ECMAScript exponent form"));
        }
        let _ = write!(out, "{integer}");
        return Ok(());
    }
    let float = number.as_f64().ok_or("a JSON number is not finite")?;
    let size = float.abs();
    if size != 0.0 && !(1e-6..1e21).contains(&size) {
        return Err(format!("{float} needs the ECMAScript exponent form"));
    }
    if float == 0.0 {
        out.push('0');
    } else if float.fract() == 0.0 {
        let _ = write!(out, "{}", float as i128);
    } else {
        let _ = write!(out, "{float}");
    }
    Ok(())
}

fn string(text: &str, out: &mut String) {
    out.push('"');
    for character in text.chars() {
        match character {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{08}' => out.push_str("\\b"),
            '\u{0C}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            control if (control as u32) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", control as u32);
            }
            other => out.push(other),
        }
    }
    out.push('"');
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn matches_the_typescript_form() {
        let value =
            json!({ "b": 1, "a": [true, null, 1.5, -0.0, 2.0], "é": "x\u{1}\n\"", "Z": {} });
        assert_eq!(
            canonical(&value).unwrap(),
            r#"{"Z":{},"a":[true,null,1.5,0,2],"b":1,"é":"x\u0001\n\""}"#
        );
    }

    #[test]
    fn sorts_keys_by_utf16_code_units() {
        // U+FF61 sorts before U+1F600 by code point, but after it by UTF-16 code unit (0xFF61 > 0xD83D).
        let value = json!({ "\u{FF61}": 1, "\u{1F600}": 2 });
        assert_eq!(
            canonical(&value).unwrap(),
            "{\"\u{1F600}\":2,\"\u{FF61}\":1}"
        );
    }

    #[test]
    fn refuses_exponent_numbers() {
        assert!(canonical(&json!(1e21)).is_err());
        assert!(canonical(&json!(1e-7)).is_err());
    }
}
