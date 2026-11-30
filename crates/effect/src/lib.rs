//! Rust producers of `@okikio/capability` effects, meter readings and session contracts.
//!
//! The types come from `contracts/`, the bundle that `mise run contracts` exports from TypeScript, through
//! `okikio-contract-gen`. They are committed in `src/generated.rs`, so this crate builds with no JavaScript runtime.
//!
//! | Type | Contract |
//! | --- | --- |
//! | [`Envelope`] | `capability.effect.envelope`: a stored effect occurrence |
//! | [`Reading`] | `capability.meter.reading`: one meter reading |
//! | [`Reference`] | `capability.session.reference`: a saved session reference |
//! | [`Policy`] | `capability.session.policy`: session lease and borrow limits |
//!
//! Two ways to hand an effect to the system:
//!
//! - `frame` (default): write JSON frames to a channel that a TypeScript host reads, such as the standard output of a
//!   child process. The host owns the transaction, the lease and the fence, so this is the default for a Rust child.
//! - `postgres`: the named outbox statements, for a producer that stages envelopes in its own transaction. It returns
//!   only the guard and insert statements. The policy, limit and repeated-key checks stay with the caller; see the
//!   `outbox` module.
//!
//! ```
//! use okikio_effect::{Envelope, envelope};
//!
//! let saved: Envelope = envelope::read(r#"{"id":"file.saved","key":"run-1/save","value":{"path":"/a.txt"}}"#)?;
//! assert_eq!(saved.id, "file.saved");
//! # Ok::<(), okikio_contract::Error>(())
//! ```

#[allow(missing_docs, clippy::all)]
pub mod generated;

#[cfg(feature = "frame")]
pub mod frame;
#[cfg(feature = "postgres")]
pub mod outbox;

pub use generated::capability_effect_envelope::Envelope;
pub use generated::capability_meter_reading::Reading;
pub use generated::capability_session_policy::Policy;
pub use generated::capability_session_reference::{Reference, ReferenceHost, ReferenceOwner};

/// Read and write effect envelopes.
pub mod envelope {
    use super::Envelope;
    use super::generated::capability_effect_envelope::Contract;
    use okikio_contract::Error;

    /// Read an envelope from JSON text: limits, schema, then the Rust type.
    ///
    /// # Errors
    ///
    /// The errors of [`okikio_contract::parse`].
    pub fn read(text: &str) -> Result<Envelope, Error> {
        okikio_contract::parse::<Contract>(text)
    }

    /// Write an envelope with only its declared fields.
    ///
    /// # Errors
    ///
    /// The errors of [`okikio_contract::write`].
    pub fn write(value: &Envelope) -> Result<String, Error> {
        okikio_contract::write::<Contract>(value)
    }
}
