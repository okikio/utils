//! Generate Rust types from a contract bundle exported by `@okikio/schema/contract`.
//!
//! The generator reads `contracts/index.json`, checks every digest, and writes one Rust module per contract with its
//! types, its document and a conformance test that runs the shared cases. It needs no JavaScript runtime and no
//! network. A repository task runs it and commits the output, so a crate that uses the types builds with plain
//! `cargo build`:
//!
//! ```text
//! okikio-contract-gen contracts crates/<crate>/src/generated.rs --contract <id> …
//! ```

mod canonical;
mod emit;
mod names;

pub use canonical::canonical;
pub use names::{pascal, snake};

use serde_json::Value;
use sha2::{Digest, Sha256};
use std::path::Path;

/// Format name of a bundle index this generator reads.
pub const FORMAT: &str = "okikio.contract.bundle.v1";

/// A bundle read from a folder, with every digest checked.
#[derive(Debug, Clone)]
pub struct Bundle {
    /// Digest of the index.
    pub digest: String,
    /// Documents with their canonical JSON, sorted by id.
    pub documents: Vec<(Value, String)>,
}

/// `sha256:` and the lower-case hex SHA-256 of a text.
pub fn digest(text: &str) -> String {
    let hash = Sha256::digest(text.as_bytes());
    let mut out = String::from("sha256:");
    for byte in hash {
        out.push_str(&format!("{byte:02x}"));
    }
    out
}

/// Visit every subschema of a document with its JSON pointer, as `walk()` in `@okikio/schema/contract` does.
///
/// # Errors
///
/// The first error that `visit` returns.
pub fn walk(
    schema: &Value,
    visit: &mut dyn FnMut(&Value, &str) -> Result<(), String>,
) -> Result<(), String> {
    fn inner(
        schema: &Value,
        path: &str,
        visit: &mut dyn FnMut(&Value, &str) -> Result<(), String>,
    ) -> Result<(), String> {
        let Some(node) = schema.as_object() else {
            return Ok(());
        };
        visit(schema, path)?;
        for key in [
            "additionalProperties",
            "not",
            "if",
            "then",
            "else",
            "contains",
            "propertyNames",
            "items",
        ] {
            match node.get(key) {
                Some(Value::Array(list)) => {
                    for (index, entry) in list.iter().enumerate() {
                        inner(entry, &format!("{path}/{key}/{index}"), visit)?;
                    }
                }
                Some(entry) => inner(entry, &format!("{path}/{key}"), visit)?,
                None => {}
            }
        }
        for key in ["anyOf", "oneOf", "allOf", "prefixItems"] {
            if let Some(Value::Array(list)) = node.get(key) {
                for (index, entry) in list.iter().enumerate() {
                    inner(entry, &format!("{path}/{key}/{index}"), visit)?;
                }
            }
        }
        for key in [
            "properties",
            "patternProperties",
            "$defs",
            "definitions",
            "dependentSchemas",
        ] {
            if let Some(Value::Object(entries)) = node.get(key) {
                for (name, entry) in entries {
                    inner(
                        entry,
                        &format!(
                            "{path}/{key}/{}",
                            name.replace('~', "~0").replace('/', "~1")
                        ),
                        visit,
                    )?;
                }
            }
        }
        Ok(())
    }
    inner(schema, "", visit)
}

fn read_json(path: &Path) -> Result<Value, String> {
    let text =
        std::fs::read_to_string(path).map_err(|error| format!("{}: {error}", path.display()))?;
    serde_json::from_str(&text).map_err(|error| format!("{}: {error}", path.display()))
}

/// Read a bundle folder and check the index digest and the digest of every document.
///
/// # Errors
///
/// When a file is missing or is not JSON, the format is unknown, or a digest does not match.
pub fn load(folder: &Path) -> Result<Bundle, String> {
    let index = read_json(&folder.join("index.json"))?;
    if index.get("format") != Some(&Value::from(FORMAT)) {
        return Err(format!("the bundle format is not {FORMAT}"));
    }
    let entries = index
        .get("entries")
        .cloned()
        .unwrap_or(Value::Array(Vec::new()));
    let expected = index
        .get("digest")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned();
    let actual = digest(&canonical(
        &serde_json::json!({ "format": FORMAT, "entries": entries }),
    )?);
    if actual != expected {
        return Err(format!(
            "the index digest is {expected}, but its entries give {actual}"
        ));
    }
    let mut documents = Vec::new();
    for entry in entries.as_array().into_iter().flatten() {
        let path = entry
            .get("path")
            .and_then(Value::as_str)
            .ok_or("an entry has no path")?;
        if path.contains("..") || path.starts_with('/') {
            return Err(format!("the entry path {path} leaves the bundle"));
        }
        let document = read_json(&folder.join(path))?;
        let text = canonical(&document)?;
        let found = digest(&text);
        if Some(found.as_str()) != entry.get("digest").and_then(Value::as_str) {
            return Err(format!("{path} does not match its digest"));
        }
        documents.push((document, text));
    }
    Ok(Bundle {
        digest: expected,
        documents,
    })
}

/// Generate one Rust file with a module per selected contract and one conformance test per contract.
///
/// An empty `only` selects every contract.
///
/// # Errors
///
/// When a selected id is not in the bundle, or a contract cannot be generated.
pub fn generate(bundle: &Bundle, only: &[String]) -> Result<String, String> {
    for id in only {
        if !bundle
            .documents
            .iter()
            .any(|(document, _)| document.get("id") == Some(&Value::from(id.as_str())))
        {
            return Err(format!("the bundle has no contract {id}"));
        }
    }
    let mut source = format!(
        "// @generated by okikio-contract-gen {} from a contract bundle ({}). Do not edit.\n\n",
        env!("CARGO_PKG_VERSION"),
        bundle.digest
    );
    let mut tests = String::new();
    for (document, text) in &bundle.documents {
        let id = document
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or_default();
        if !only.is_empty() && !only.iter().any(|selected| selected == id) {
            continue;
        }
        let module = emit::module(document, text)?;
        source.push_str(&module.source);
        source.push('\n');
        tests.push_str(&format!(
            "    #[test]\n    fn {}() {{\n        okikio_contract::conformance::assert::<super::{}::Contract>();\n    }}\n\n",
            module.name.trim_start_matches("r#"),
            module.name
        ));
    }
    source.push_str("/// Every case of every contract above, derived newer-writer cases included.\n#[cfg(test)]\nmod conformance {\n");
    source.push_str(tests.trim_end());
    source.push_str("\n}\n");
    Ok(source)
}
