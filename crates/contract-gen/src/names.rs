//! Rust names for contract ids and JSON field names.

/// Rust keywords that a field name must not use as is.
const KEYWORDS: &[&str] = &[
    "as", "async", "await", "break", "const", "continue", "crate", "dyn", "else", "enum", "extern",
    "false", "fn", "for", "gen", "if", "impl", "in", "let", "loop", "match", "mod", "move", "mut",
    "pub", "ref", "return", "self", "Self", "static", "struct", "super", "trait", "true", "type",
    "unsafe", "use", "where", "while", "abstract", "become", "box", "do", "final", "macro",
    "override", "priv", "try", "typeof", "unsized", "virtual", "yield",
];

/// Split a name into lower-case words at `-`, `_`, `.`, `/`, spaces and lower-to-upper case changes.
pub fn words(name: &str) -> Vec<String> {
    let mut words = Vec::new();
    let mut word = String::new();
    let mut previous_lower = false;
    for character in name.chars() {
        if !character.is_ascii_alphanumeric() {
            if !word.is_empty() {
                words.push(std::mem::take(&mut word));
            }
            previous_lower = false;
            continue;
        }
        if character.is_ascii_uppercase() && previous_lower && !word.is_empty() {
            words.push(std::mem::take(&mut word));
        }
        previous_lower = character.is_ascii_lowercase() || character.is_ascii_digit();
        word.push(character.to_ascii_lowercase());
    }
    if !word.is_empty() {
        words.push(word);
    }
    words
}

/// `snake_case` for a module or a field. A leading digit gets a `_` prefix; a keyword becomes a raw identifier.
pub fn snake(name: &str) -> String {
    let mut text = words(name).join("_");
    if text.is_empty() {
        text.push_str("field");
    }
    if text.starts_with(|character: char| character.is_ascii_digit()) {
        text.insert(0, '_');
    }
    if KEYWORDS.contains(&text.as_str()) {
        if matches!(text.as_str(), "self" | "Self" | "super" | "crate") {
            text.push('_');
        } else {
            text.insert_str(0, "r#");
        }
    }
    text
}

/// `PascalCase` for a type or an enum variant. A leading digit gets a `V` prefix.
pub fn pascal(name: &str) -> String {
    let mut text: String = words(name)
        .iter()
        .map(|word| {
            let mut characters = word.chars();
            characters.next().map_or_else(String::new, |first| {
                first.to_ascii_uppercase().to_string() + characters.as_str()
            })
        })
        .collect();
    if text.is_empty() {
        text.push_str("Value");
    }
    if text.starts_with(|character: char| character.is_ascii_digit()) {
        text.insert(0, 'V');
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_fields_types_and_modules() {
        assert_eq!(snake("maximumBorrows"), "maximum_borrows");
        assert_eq!(
            snake("capability.effect.meter.reading"),
            "capability_effect_meter_reading"
        );
        assert_eq!(snake("type"), "r#type");
        assert_eq!(snake("self"), "self_");
        assert_eq!(snake("2xx"), "_2xx");
        assert_eq!(pascal("reading"), "Reading");
        assert_eq!(pascal("newer-writer-value"), "NewerWriterValue");
        assert_eq!(pascal("429"), "V429");
        assert_eq!(pascal("leaseMs"), "LeaseMs");
    }
}
