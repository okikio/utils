//! The portable document of one contract, as `@okikio/schema/contract` exports it.

use serde::Deserialize;
use serde_json::Value;

/// Size limits that a reader applies before it reads a value.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
pub struct Limits {
    /// Maximum UTF-8 bytes of the JSON text.
    #[serde(default)]
    pub bytes: Option<u64>,
    /// Maximum nesting depth. A primitive root has depth zero.
    #[serde(default)]
    pub depth: Option<u64>,
    /// Maximum primitive and container nodes.
    #[serde(default)]
    pub nodes: Option<u64>,
}

/// A value that every reader accepts. Absent `output` means the input unchanged.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Accept {
    /// Case name.
    pub name: String,
    /// Wire input.
    pub input: Value,
    /// Expected output after defaults.
    #[serde(default)]
    pub output: Option<Value>,
}

/// A value that every reader rejects.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Reject {
    /// Case name.
    pub name: String,
    /// Wire input.
    pub input: Value,
}

/// Shared cases of one contract.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
pub struct Fixtures {
    /// Values every reader accepts.
    #[serde(default)]
    pub accept: Vec<Accept>,
    /// Values every reader rejects.
    #[serde(default)]
    pub reject: Vec<Reject>,
}

/// JSON Schema of each direction, with contract markers.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Directions {
    /// What a reader accepts.
    pub input: Value,
    /// What a reader returns and a writer writes.
    pub output: Value,
}

/// One contract document. Unknown fields of a newer exporter are ignored.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Document {
    /// Stable id.
    pub id: String,
    /// Major version.
    pub version: u32,
    /// Folder in a bundle.
    pub area: String,
    /// `portable` or `typescript`.
    pub profile: String,
    /// `preserve` keeps unknown object fields; `exact` rejects them.
    pub read: String,
    /// Always `exact`.
    pub write: String,
    /// JSON Schema of each direction.
    pub directions: Directions,
    /// Rule names used anywhere in the directions.
    #[serde(default)]
    pub rules: Vec<String>,
    /// Size limits.
    #[serde(default)]
    pub limits: Limits,
    /// Shared cases.
    #[serde(default)]
    pub fixtures: Fixtures,
}

impl Document {
    /// Read a document from its JSON text.
    pub fn from_json(text: &str) -> Result<Self, serde_json::Error> {
        serde_json::from_str(text)
    }
}
