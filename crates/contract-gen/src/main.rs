//! `okikio-contract-gen <bundle folder> <output file | -> [--contract <id>]…`

use std::path::PathBuf;
use std::process::ExitCode;

fn main() -> ExitCode {
    let mut arguments = std::env::args().skip(1);
    let mut positional = Vec::new();
    let mut only = Vec::new();
    while let Some(argument) = arguments.next() {
        if argument == "--contract" {
            match arguments.next() {
                Some(id) => only.push(id),
                None => return fail("--contract needs an id"),
            }
        } else {
            positional.push(argument);
        }
    }
    let [folder, output] = positional.as_slice() else {
        return fail(
            "usage: okikio-contract-gen <bundle folder> <output file | -> [--contract <id>]…",
        );
    };
    let result = okikio_contract_gen::load(&PathBuf::from(folder))
        .and_then(|bundle| okikio_contract_gen::generate(&bundle, &only));
    match result {
        Ok(source) if output == "-" => {
            print!("{source}");
            ExitCode::SUCCESS
        }
        Ok(source) => match std::fs::write(output, source) {
            Ok(()) => ExitCode::SUCCESS,
            Err(error) => fail(&format!("{output}: {error}")),
        },
        Err(error) => fail(&error),
    }
}

fn fail(message: &str) -> ExitCode {
    eprintln!("okikio-contract-gen: {message}");
    ExitCode::FAILURE
}
