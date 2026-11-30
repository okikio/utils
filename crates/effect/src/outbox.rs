//! Named outbox statements, for a producer that stages envelopes in its own PostgreSQL transaction.
//!
//! The SQL text comes from `packages/storage/outbox/statements.sql`, the compiled statements that the TypeScript
//! outbox runs and its tests check against PostgreSQL. This module adds no database driver: it returns the SQL and the
//! text parameters, and the caller runs them with its own client in its own transaction.
//!
//! The TypeScript `append` does more than one insert. It locks the namespace (`guard`), records the policy, checks the
//! message count and byte limits, and compares a repeated key with the stored payload. A Rust producer that stages
//! directly must run the same steps; [`append`] returns the lock and the insert, and the checks stay the caller's
//! responsibility. When in doubt, use the `frame` feature and let the TypeScript host append.

use crate::Envelope;
use okikio_contract::Error;

/// The compiled statements of the TypeScript outbox, by name.
const STATEMENTS: &str = include_str!("../../../packages/storage/outbox/statements.sql");

/// One statement with its text parameters, in `$1`, `$2`, … order. `None` is SQL `NULL`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Statement {
    /// Statement name in `statements.sql`.
    pub name: &'static str,
    /// SQL text.
    pub sql: &'static str,
    /// Text parameters.
    pub params: Vec<Option<String>>,
}

/// Return the SQL of a named statement, or `None` when `statements.sql` has no such name.
pub fn statement(name: &str) -> Option<&'static str> {
    let marker = format!("-- {name}\n");
    let start = STATEMENTS.find(&marker)? + marker.len();
    let rest = &STATEMENTS[start..];
    let end = rest.find(";\n").map_or(rest.len(), |end| end + 1);
    Some(rest[..end].trim())
}

fn named(name: &'static str, params: Vec<Option<String>>) -> Statement {
    Statement {
        name,
        sql: statement(name).unwrap_or_default(),
        params,
    }
}

/// The statements that stage one envelope: the namespace lock, then the insert of a pending message.
///
/// `time` is the database time in epoch milliseconds, read with the `now` statement after the lock.
///
/// # Errors
///
/// When the envelope breaks its contract.
pub fn append(namespace: &str, envelope: &Envelope, time: f64) -> Result<[Statement; 2], Error> {
    let written = crate::envelope::write(envelope)?;
    let value: serde_json::Value = serde_json::from_str(&written).map_err(Error::Json)?;
    let payload = value
        .get("value")
        .map(serde_json::Value::to_string)
        .unwrap_or_else(|| "null".into());
    Ok([
        named(
            "guard",
            vec![Some(format!("outbox:{namespace}")), Some("0".into())],
        ),
        named(
            "insert",
            vec![
                Some(namespace.into()),
                Some(envelope.id.clone()),
                Some(envelope.key.clone()),
                Some(payload),
                Some("pending".into()),
                Some(time.to_string()),
                Some(time.to_string()),
            ],
        ),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_named_statements() {
        for name in ["guard", "insert", "now"] {
            assert!(
                statement(name).is_some_and(|sql| sql.ends_with(';')),
                "{name}"
            );
        }
        assert!(
            statement("insert")
                .unwrap()
                .starts_with("insert into \"utils_outbox\".\"messages\"")
        );
        assert_eq!(statement("nope"), None);
    }

    #[test]
    fn stages_an_envelope_as_text_parameters() {
        let envelope = crate::envelope::read(
            r#"{"id":"file.saved","key":"k","value":{"path":"/a"},"later":1}"#,
        )
        .unwrap();
        let [guard, insert] = append("main", &envelope, 1_764_504_000_000.0).unwrap();
        assert_eq!(
            guard.params,
            vec![Some("outbox:main".into()), Some("0".into())]
        );
        assert_eq!(insert.params[3].as_deref(), Some(r#"{"path":"/a"}"#));
        assert_eq!(insert.params[4].as_deref(), Some("pending"));
        assert_eq!(insert.sql.matches('$').count(), insert.params.len());
    }
}
