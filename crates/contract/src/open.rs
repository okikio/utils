//! Open enums: known values as Rust variants, other strings kept as text.

use serde::de::{Deserialize, Deserializer};
use serde::ser::{Serialize, Serializer};

/// A Rust enum whose variants are the known values of a contract enum.
pub trait Known: Sized {
    /// Return the variant of a known value, or `None` for any other text.
    fn known(value: &str) -> Option<Self>;
    /// Return the wire text of this variant.
    fn as_str(&self) -> &'static str;
}

/// A contract enum value: a known variant, or text from a newer writer.
///
/// Every generated enum is open, so a value added by a newer writer does not make an older reader fail. Code that
/// must act on a value matches [`Open::Known`] and handles [`Open::Unknown`] on purpose.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum Open<E> {
    /// A value this reader knows.
    Known(E),
    /// A value this reader does not know, kept unchanged.
    Unknown(String),
}

impl<E: Known> Open<E> {
    /// Return the wire text.
    pub fn as_str(&self) -> &str {
        match self {
            Open::Known(value) => value.as_str(),
            Open::Unknown(value) => value,
        }
    }

    /// Return the known variant, or `None` for an unknown value.
    pub fn known(&self) -> Option<&E> {
        match self {
            Open::Known(value) => Some(value),
            Open::Unknown(_) => None,
        }
    }
}

impl<E: Known> From<&str> for Open<E> {
    fn from(value: &str) -> Self {
        E::known(value).map_or_else(|| Open::Unknown(value.to_owned()), Open::Known)
    }
}

impl<E: Known> Serialize for Open<E> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(self.as_str())
    }
}

impl<'de, E: Known> Deserialize<'de> for Open<E> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let text = String::deserialize(deserializer)?;
        Ok(E::known(&text).map_or(Open::Unknown(text), Open::Known))
    }
}
