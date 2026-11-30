//! Optional fields that are omitted, never written as `null`.

use serde::de::{Deserialize, Deserializer};
use serde::ser::{Error, Serialize, Serializer};

/// An optional field: present with a value, or absent.
///
/// A contract that allows a field to be absent does not allow `null` for it, unless the field is also
/// [`crate::Nullable`]. Generated fields use
/// `#[serde(default, skip_serializing_if = "Absent::is_absent")]`, so an absent value is omitted when written.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct Absent<T>(pub Option<T>);

impl<T> Absent<T> {
    /// Return true when the field is absent.
    pub fn is_absent(&self) -> bool {
        self.0.is_none()
    }

    /// Return the value, if present.
    pub fn get(&self) -> Option<&T> {
        self.0.as_ref()
    }
}

impl<T> Default for Absent<T> {
    fn default() -> Self {
        Absent(None)
    }
}

impl<T> From<Option<T>> for Absent<T> {
    fn from(value: Option<T>) -> Self {
        Absent(value)
    }
}

impl<T: Serialize> Serialize for Absent<T> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match &self.0 {
            Some(value) => value.serialize(serializer),
            None => Err(S::Error::custom(
                "an absent field is omitted, not written as null",
            )),
        }
    }
}

impl<'de, T: Deserialize<'de>> Deserialize<'de> for Absent<T> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        T::deserialize(deserializer).map(|value| Absent(Some(value)))
    }
}
