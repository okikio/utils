//! Runtime for contracts exported by `@okikio/schema/contract`.
//!
//! A TypeScript package defines a contract, exports it to a bundle (`contracts/**`), and `okikio-contract-gen` turns
//! the bundle into Rust types. This crate is what those types use:
//!
//! | Item | Purpose |
//! | --- | --- |
//! | [`Extra`] | Unknown object fields, kept on read and dropped on write |
//! | [`Open`] | An enum value: a known variant, or text from a newer writer |
//! | [`Absent`] | A field that is omitted, never written as `null` |
//! | [`Nullable`] | A field whose value can be `null` |
//! | [`rules`] | The named rules (`rfc3339-instant`, `safe-integer`, `integer-string`, `decimal-string`, `length`, `json`) |
//! | [`read`], [`parse`], [`write`] | Limits, schema checks, defaults and declared-field writes around serde |
//! | [`conformance`] | Run the shared cases of a contract, derived newer-writer cases included |
//!
//! Reading follows the same steps as the TypeScript reader:
//!
//! 1. Check the byte limit, then parse JSON.
//! 2. Check the depth and node limits.
//! 3. Check the value against the input schema: types, bounds, required and unknown fields, named rules.
//! 4. Add the constant defaults.
//! 5. Deserialize into the Rust type.
//!
//! Writing serializes, drops undeclared fields, and checks the result against the output schema.

mod absent;
pub mod conformance;
mod document;
mod extra;
mod nullable;
mod open;
pub mod rules;
pub mod validate;

pub use absent::Absent;
pub use document::{Accept, Directions, Document, Fixtures, Limits, Reject};
pub use extra::Extra;
pub use nullable::Nullable;
pub use open::{Known, Open};
pub use validate::Issue;

use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::Value;
use std::fmt;

/// A contract that generated code implements.
pub trait Contract {
    /// Stable id of the contract.
    const ID: &'static str;
    /// Major version of the contract.
    const VERSION: u32;
    /// The Rust type of one value.
    type Value: Serialize + DeserializeOwned;
    /// The contract document, parsed once.
    fn document() -> &'static Document;
}

/// Why a value could not be read or written.
#[derive(Debug)]
pub enum Error {
    /// The text is larger than the byte limit, or the value is deeper or larger than its limits.
    Limit(String),
    /// The text is not JSON.
    Json(serde_json::Error),
    /// The value breaks the schema of the contract.
    Invalid(Vec<Issue>),
    /// The value passed the schema but does not fit the Rust type.
    Shape(serde_json::Error),
}

impl fmt::Display for Error {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::Limit(message) => write!(formatter, "limit: {message}"),
            Error::Json(error) => write!(formatter, "JSON: {error}"),
            Error::Invalid(issues) => {
                write!(formatter, "invalid:")?;
                for issue in issues {
                    write!(
                        formatter,
                        " {} {};",
                        if issue.path.is_empty() {
                            "/"
                        } else {
                            &issue.path
                        },
                        issue.message
                    )?;
                }
                Ok(())
            }
            Error::Shape(error) => write!(formatter, "shape: {error}"),
        }
    }
}

impl std::error::Error for Error {}

/// Read JSON text as a value of contract `C`.
///
/// # Errors
///
/// [`Error::Limit`] past the byte limit, [`Error::Json`] for text that is not JSON, and the errors of [`read`].
pub fn parse<C: Contract>(text: &str) -> Result<C::Value, Error> {
    let limits = &C::document().limits;
    if limits.bytes.is_some_and(|bytes| text.len() as u64 > bytes) {
        return Err(Error::Limit(format!(
            "{} bytes is more than {}",
            text.len(),
            limits.bytes.unwrap_or(0)
        )));
    }
    read::<C>(serde_json::from_str(text).map_err(Error::Json)?)
}

/// Read a parsed JSON value as a value of contract `C`.
///
/// # Errors
///
/// [`Error::Limit`] past the depth or node limit, [`Error::Invalid`] when the value breaks the input schema, and
/// [`Error::Shape`] when it does not fit the Rust type.
pub fn read<C: Contract>(mut value: Value) -> Result<C::Value, Error> {
    let document = C::document();
    let (depth, nodes) = validate::size(&value);
    if document.limits.depth.is_some_and(|limit| depth > limit) {
        return Err(Error::Limit(format!(
            "depth {depth} is more than {}",
            document.limits.depth.unwrap_or(0)
        )));
    }
    if document.limits.nodes.is_some_and(|limit| nodes > limit) {
        return Err(Error::Limit(format!(
            "{nodes} nodes is more than {}",
            document.limits.nodes.unwrap_or(0)
        )));
    }
    let issues = validate::validate(&document.directions.input, &value);
    if !issues.is_empty() {
        return Err(Error::Invalid(issues));
    }
    validate::apply_defaults(&document.directions.input, &mut value);
    serde_json::from_value(value).map_err(Error::Shape)
}

/// Write a value of contract `C` as JSON text, with only the declared fields.
///
/// # Errors
///
/// [`Error::Shape`] when serde cannot serialize the value, and [`Error::Invalid`] when the written value breaks the
/// output schema.
pub fn write<C: Contract>(value: &C::Value) -> Result<String, Error> {
    let document = C::document();
    let mut written = serde_json::to_value(value).map_err(Error::Shape)?;
    validate::strip(&document.directions.output, &mut written);
    let issues = validate::validate(&document.directions.output, &written);
    if !issues.is_empty() {
        return Err(Error::Invalid(issues));
    }
    serde_json::to_string(&written).map_err(Error::Shape)
}
