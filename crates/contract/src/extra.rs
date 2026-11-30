//! Unknown object fields that a reader keeps.

/// Fields of a wire object that this reader does not know.
///
/// Every generated struct of a `preserve` contract has `#[serde(flatten)] pub extra: Extra`, so a field added by a
/// newer writer is read and kept. [`crate::write`] drops these fields again, because writers write only declared
/// fields.
pub type Extra = serde_json::Map<String, serde_json::Value>;
