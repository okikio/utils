//! Turn one contract document into a Rust module.
//!
//! The output direction decides the Rust type, because the Rust value is what a reader returns: a reader adds the
//! constant defaults of the input direction first. Every keyword of the schema must be one this generator knows. A
//! keyword it does not know, such as `pattern` without a named rule, fails the generation instead of being dropped.

use crate::names::{pascal, snake};
use serde_json::{Map, Value};
use std::collections::BTreeSet;
use std::fmt::Write;

/// Keywords that the runtime checks or that only annotate.
const KNOWN: &[&str] = &[
    "type",
    "properties",
    "required",
    "additionalProperties",
    "propertyNames",
    "items",
    "prefixItems",
    "minItems",
    "maxItems",
    "enum",
    "const",
    "anyOf",
    "minimum",
    "maximum",
    "exclusiveMinimum",
    "exclusiveMaximum",
    "minLength",
    "maxLength",
    "default",
    "deprecated",
    "description",
    "title",
    "examples",
    "$schema",
    "x-rule",
    "x-enum",
];

/// Keywords that are allowed only on a node with a named rule, because the rule is what readers check.
const RULED: &[&str] = &["format", "pattern"];

/// Generated Rust of one module.
pub struct Module {
    /// Module name.
    pub name: String,
    /// Module source, without the conformance test.
    pub source: String,
}

struct Emitter {
    id: String,
    types: Vec<String>,
    names: BTreeSet<String>,
}

fn quote(text: &str) -> String {
    serde_json::to_string(text).unwrap_or_default()
}

fn raw(text: &str) -> String {
    let mut hashes = String::from("#");
    while text.contains(&format!("\"{hashes}")) {
        hashes.push('#');
    }
    format!("r{hashes}\"{text}\"{hashes}")
}

impl Emitter {
    fn fail(&self, path: &str, message: &str) -> String {
        format!(
            "contract {} at {}: {message}",
            self.id,
            if path.is_empty() { "/" } else { path }
        )
    }

    fn unique(&mut self, name: String) -> String {
        let mut candidate = name.clone();
        let mut count = 2;
        while !self.names.insert(candidate.clone()) {
            candidate = format!("{name}{count}");
            count += 1;
        }
        candidate
    }

    fn check(&self, node: &Map<String, Value>, path: &str) -> Result<(), String> {
        for key in node.keys() {
            if RULED.contains(&key.as_str()) {
                if !node.contains_key("x-rule") {
                    return Err(self.fail(
                        path,
                        &format!("{key} needs a named rule; readers in Rust cannot check it"),
                    ));
                }
                continue;
            }
            if key == "x-opaque" {
                return Err(self.fail(path, "an opaque place has no portable meaning"));
            }
            if !KNOWN.contains(&key.as_str()) {
                return Err(self.fail(path, &format!("the keyword {key} is not supported")));
            }
        }
        if let Some(Value::Object(names)) = node.get("propertyNames")
            && names
                .iter()
                .any(|(key, value)| key != "type" || value != "string")
        {
            return Err(self.fail(
                path,
                "propertyNames other than a plain string is not supported",
            ));
        }
        Ok(())
    }

    /// Return the Rust type of a schema node, emitting named types it needs.
    fn ty(&mut self, schema: &Value, hint: &str, path: &str) -> Result<String, String> {
        let Some(node) = schema.as_object() else {
            return Ok("serde_json::Value".into());
        };
        self.check(node, path)?;
        if let Some(Value::Array(branches)) = node.get("anyOf") {
            let nulls = branches
                .iter()
                .filter(|branch| branch.get("type") == Some(&Value::from("null")))
                .count();
            if branches.len() == 2 && nulls == 1 {
                let (index, other) = branches
                    .iter()
                    .enumerate()
                    .find(|(_, branch)| branch.get("type") != Some(&Value::from("null")))
                    .unwrap_or((0, &branches[0]));
                let inner = self.ty(other, hint, &format!("{path}/anyOf/{index}"))?;
                return Ok(format!("okikio_contract::Nullable<{inner}>"));
            }
            for (index, branch) in branches.iter().enumerate() {
                self.ty(branch, hint, &format!("{path}/anyOf/{index}"))?;
            }
            return Ok("serde_json::Value".into());
        }
        let strings = |key: &str| {
            node.get(key)
                .and_then(Value::as_array)
                .and_then(|values| values.iter().map(Value::as_str).collect::<Option<Vec<_>>>())
        };
        if let Some(values) = strings("x-enum").or_else(|| strings("enum")) {
            let name = self.enumeration(hint, &values, path)?;
            return Ok(format!("okikio_contract::Open<{name}>"));
        }
        if node.contains_key("const") || node.contains_key("enum") {
            return Ok("serde_json::Value".into());
        }
        Ok(match node.get("type").and_then(Value::as_str) {
            Some("string") => "String".into(),
            Some("integer") => "i64".into(),
            Some("number") => "f64".into(),
            Some("boolean") => "bool".into(),
            Some("array") => match node.get("items") {
                Some(items @ Value::Object(_)) if !node.contains_key("prefixItems") => {
                    format!(
                        "Vec<{}>",
                        self.ty(items, &format!("{hint}Item"), &format!("{path}/items"))?
                    )
                }
                _ => "serde_json::Value".into(),
            },
            Some("object") => match (node.get("properties"), node.get("additionalProperties")) {
                (Some(Value::Object(_)), _) => self.structure(node, hint, path)?,
                (None, Some(values @ Value::Object(_))) => format!(
                    "std::collections::BTreeMap<String, {}>",
                    self.ty(
                        values,
                        &format!("{hint}Value"),
                        &format!("{path}/additionalProperties")
                    )?
                ),
                _ => "serde_json::Map<String, serde_json::Value>".into(),
            },
            _ => "serde_json::Value".into(),
        })
    }

    fn enumeration(&mut self, hint: &str, values: &[&str], path: &str) -> Result<String, String> {
        let name = self.unique(hint.to_owned());
        let mut variants: Vec<(String, &str)> = Vec::new();
        for value in values {
            let variant = pascal(value);
            if variants.iter().any(|(existing, _)| *existing == variant) {
                return Err(self.fail(
                    path,
                    &format!("enum values give the same Rust variant {variant}"),
                ));
            }
            variants.push((variant, value));
        }
        let mut out = String::new();
        let _ = writeln!(
            out,
            "/// Known values of `{}`. Other values from a newer writer stay readable as [`okikio_contract::Open::Unknown`].",
            path.rsplit('/').next().unwrap_or("")
        );
        out.push_str("#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]\n");
        let _ = writeln!(out, "pub enum {name} {{");
        for (variant, value) in &variants {
            let _ = writeln!(out, "    /// The wire value `{value}`.\n    {variant},");
        }
        out.push_str("}\n\n");
        let _ = writeln!(out, "impl okikio_contract::Known for {name} {{");
        out.push_str("    fn known(value: &str) -> Option<Self> {\n        match value {\n");
        for (variant, value) in &variants {
            let _ = writeln!(
                out,
                "            {} => Some(Self::{variant}),",
                quote(value)
            );
        }
        out.push_str("            _ => None,\n        }\n    }\n\n    fn as_str(&self) -> &'static str {\n        match self {\n");
        for (variant, value) in &variants {
            let _ = writeln!(out, "            Self::{variant} => {},", quote(value));
        }
        out.push_str("        }\n    }\n}\n");
        self.types.push(out);
        Ok(name)
    }

    fn structure(
        &mut self,
        node: &Map<String, Value>,
        hint: &str,
        path: &str,
    ) -> Result<String, String> {
        let name = self.unique(hint.to_owned());
        let properties = node
            .get("properties")
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();
        let required: BTreeSet<&str> = node
            .get("required")
            .and_then(Value::as_array)
            .map(|list| list.iter().filter_map(Value::as_str).collect())
            .unwrap_or_default();
        let mut fields = String::new();
        let mut used = BTreeSet::new();
        for (key, field) in &properties {
            let member = snake(key);
            if !used.insert(member.clone()) {
                return Err(self.fail(path, &format!("fields give the same Rust name {member}")));
            }
            let inner = self.ty(
                field,
                &format!("{name}{}", pascal(key)),
                &format!("{path}/properties/{key}"),
            )?;
            if let Some(text) = field.get("description").and_then(Value::as_str) {
                let _ = writeln!(fields, "    /// {}", text.replace('\n', " "));
            } else {
                let _ = writeln!(fields, "    /// Wire field `{key}`.");
            }
            if field.get("deprecated") == Some(&Value::Bool(true)) {
                fields.push_str(
                    "    #[deprecated(note = \"deprecated in the contract; read, not written\")]\n",
                );
            }
            if required.contains(key.as_str()) {
                let _ = writeln!(
                    fields,
                    "    #[serde(rename = {})]\n    pub {member}: {inner},",
                    quote(key)
                );
            } else {
                let _ = writeln!(
                    fields,
                    "    #[serde(rename = {}, default, skip_serializing_if = \"okikio_contract::Absent::is_absent\")]\n    pub {member}: okikio_contract::Absent<{inner}>,",
                    quote(key)
                );
            }
        }
        if node.get("additionalProperties") != Some(&Value::Bool(false))
            && !node
                .get("additionalProperties")
                .is_some_and(Value::is_object)
        {
            let member = if used.contains("extra") {
                "unknown_fields"
            } else {
                "extra"
            };
            let _ = writeln!(
                fields,
                "    /// Fields this reader does not know, kept on read and dropped on write.\n    #[serde(flatten)]\n    pub {member}: okikio_contract::Extra,"
            );
        }
        let mut out = String::new();
        let _ = writeln!(
            out,
            "/// Object at `{}` of contract `{}`.",
            if path.is_empty() { "/" } else { path },
            self.id
        );
        out.push_str("#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]\n");
        let _ = writeln!(out, "pub struct {name} {{\n{fields}}}");
        self.types.push(out);
        Ok(name)
    }
}

/// Generate the module of one contract document. `text` is its canonical JSON.
///
/// # Errors
///
/// When the document is not portable, or a schema uses a keyword or form this generator does not support.
pub fn module(document: &Value, text: &str) -> Result<Module, String> {
    let field = |key: &str| {
        document
            .get(key)
            .ok_or_else(|| format!("a document has no {key}"))
    };
    let id = field("id")?
        .as_str()
        .ok_or("a document id is not text")?
        .to_owned();
    let version = field("version")?
        .as_u64()
        .ok_or("a document version is not a number")?;
    if field("profile")? != "portable" {
        return Err(format!(
            "contract {id}: only portable contracts are generated"
        ));
    }
    let output = document
        .pointer("/directions/output")
        .ok_or_else(|| format!("contract {id} has no output schema"))?;
    let input = document
        .pointer("/directions/input")
        .ok_or_else(|| format!("contract {id} has no input schema"))?;
    let mut emitter = Emitter {
        id: id.clone(),
        types: Vec::new(),
        names: BTreeSet::new(),
    };
    // Check the input direction too, so an unsupported input keyword cannot hide behind a supported output.
    crate::walk(input, &mut |node, path| {
        node.as_object()
            .map_or(Ok(()), |node| emitter.check(node, path))
    })?;
    let root = pascal(id.rsplit('.').next().unwrap_or(&id));
    let value = emitter.ty(output, &root, "")?;
    let name = snake(&id);
    let mut source = String::new();
    let _ = writeln!(source, "/// Contract `{id}`, version {version}.");
    let _ = writeln!(source, "pub mod {name} {{");
    let _ = writeln!(
        source,
        "/// The contract document as canonical JSON.\npub const DOCUMENT: &str = {};\n",
        raw(text)
    );
    let _ = writeln!(
        source,
        "/// Contract `{id}`, version {version}: read with [`okikio_contract::parse`], write with [`okikio_contract::write`]."
    );
    source.push_str("pub struct Contract;\n\n");
    source.push_str("impl okikio_contract::Contract for Contract {\n");
    let _ = writeln!(
        source,
        "    const ID: &'static str = {};\n    const VERSION: u32 = {version};",
        quote(&id)
    );
    let _ = writeln!(source, "    type Value = {value};\n");
    source.push_str("    fn document() -> &'static okikio_contract::Document {\n");
    source.push_str("        static PARSED: std::sync::OnceLock<okikio_contract::Document> = std::sync::OnceLock::new();\n");
    source.push_str("        PARSED.get_or_init(|| okikio_contract::Document::from_json(DOCUMENT).expect(\"the generated document is valid\"))\n    }\n}\n\n");
    if !emitter.names.contains(&value) {
        let _ = writeln!(
            source,
            "/// Value of contract `{id}`.\npub type {root} = {value};\n"
        );
    }
    for item in &emitter.types {
        source.push_str(item);
        source.push('\n');
    }
    source.push_str("}\n");
    Ok(Module { name, source })
}
