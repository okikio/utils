//! JSON frames to a host channel.
//!
//! A frame is one line of JSON followed by `\n`:
//!
//! ```text
//! {"frame":"effect","value":{"id":"file.saved","key":"run-1/save","value":{"path":"/a.txt"}}}
//! {"frame":"reading","meter":"usage.cpu","value":{"at":"2026-11-30T12:00:00Z","value":1.5}}
//! ```
//!
//! `value` is written with [`okikio_contract::write`], so it holds only declared fields and passes the output schema.
//! A frame is never longer than the envelope byte limit. The host reads each line, checks it with the same contract,
//! and stages it in its own transaction.

use crate::generated::{capability_effect_envelope, capability_meter_reading};
use crate::{Envelope, Reading};
use okikio_contract::{Contract, Error};
use serde_json::{Map, Value};
use std::io::Write;

/// Why a frame was not written or read.
#[derive(Debug)]
pub enum FrameError {
    /// The value breaks its contract.
    Contract(Error),
    /// The frame is longer than the byte limit.
    Size(usize),
    /// The frame is not one of the known kinds.
    Kind(String),
    /// The channel failed.
    Io(std::io::Error),
}

impl std::fmt::Display for FrameError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            FrameError::Contract(error) => write!(formatter, "contract: {error}"),
            FrameError::Size(size) => write!(
                formatter,
                "a frame of {size} bytes is longer than {}",
                limit()
            ),
            FrameError::Kind(kind) => write!(formatter, "unknown frame kind {kind}"),
            FrameError::Io(error) => write!(formatter, "channel: {error}"),
        }
    }
}

impl std::error::Error for FrameError {}

/// One frame read back.
#[derive(Debug, Clone, PartialEq)]
pub enum Frame {
    /// An effect occurrence.
    Effect(Envelope),
    /// One reading of a meter.
    Reading {
        /// Meter id.
        meter: String,
        /// The reading.
        reading: Reading,
    },
}

/// Largest frame in bytes: the byte limit of the envelope contract.
pub fn limit() -> usize {
    capability_effect_envelope::Contract::document()
        .limits
        .bytes
        .map_or(usize::MAX, |bytes| bytes as usize)
}

/// Writes frames to a channel, one line each.
pub struct Frames<W: Write> {
    channel: W,
}

impl<W: Write> Frames<W> {
    /// Write frames to `channel`.
    pub fn new(channel: W) -> Self {
        Frames { channel }
    }

    fn send(
        &mut self,
        kind: &str,
        extra: Option<(&str, &str)>,
        value: &str,
    ) -> Result<(), FrameError> {
        let mut frame = Map::new();
        frame.insert("frame".into(), Value::from(kind));
        if let Some((key, text)) = extra {
            frame.insert(key.into(), Value::from(text));
        }
        frame.insert(
            "value".into(),
            serde_json::from_str(value)
                .map_err(|error| FrameError::Contract(Error::Json(error)))?,
        );
        let mut line = serde_json::to_string(&frame)
            .map_err(|error| FrameError::Contract(Error::Shape(error)))?;
        if line.len() > limit() {
            return Err(FrameError::Size(line.len()));
        }
        line.push('\n');
        self.channel
            .write_all(line.as_bytes())
            .map_err(FrameError::Io)?;
        self.channel.flush().map_err(FrameError::Io)
    }

    /// Write one effect occurrence.
    ///
    /// # Errors
    ///
    /// When the envelope breaks its contract, the frame is too long, or the channel fails.
    pub fn effect(&mut self, envelope: &Envelope) -> Result<(), FrameError> {
        let value = okikio_contract::write::<capability_effect_envelope::Contract>(envelope)
            .map_err(FrameError::Contract)?;
        self.send("effect", None, &value)
    }

    /// Write one reading of a meter.
    ///
    /// # Errors
    ///
    /// When the reading breaks its contract, the frame is too long, or the channel fails.
    pub fn reading(&mut self, meter: &str, reading: &Reading) -> Result<(), FrameError> {
        let value = okikio_contract::write::<capability_meter_reading::Contract>(reading)
            .map_err(FrameError::Contract)?;
        self.send("reading", Some(("meter", meter)), &value)
    }

    /// Return the channel.
    pub fn into_inner(self) -> W {
        self.channel
    }
}

/// Read one frame line, with the same contract checks as the host.
///
/// # Errors
///
/// When the line is too long, is not JSON, has an unknown kind, or its value breaks its contract.
pub fn read(line: &str) -> Result<Frame, FrameError> {
    let line = line.strip_suffix('\n').unwrap_or(line);
    if line.len() > limit() {
        return Err(FrameError::Size(line.len()));
    }
    let mut frame: Map<String, Value> =
        serde_json::from_str(line).map_err(|error| FrameError::Contract(Error::Json(error)))?;
    let value = frame.remove("value").unwrap_or(Value::Null);
    match frame.get("frame").and_then(Value::as_str) {
        Some("effect") => okikio_contract::read::<capability_effect_envelope::Contract>(value)
            .map(Frame::Effect)
            .map_err(FrameError::Contract),
        Some("reading") => {
            let meter = frame
                .get("meter")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned();
            if meter.is_empty() {
                return Err(FrameError::Kind("reading without a meter".into()));
            }
            okikio_contract::read::<capability_meter_reading::Contract>(value)
                .map(|reading| Frame::Reading { meter, reading })
                .map_err(FrameError::Contract)
        }
        other => Err(FrameError::Kind(other.unwrap_or("none").to_owned())),
    }
}
