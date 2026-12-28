/**
 * Build, pack and check the WebAssembly modules of `@okikio/hash`.
 *
 * The Rust workspace in `packages/hash/rust/` is the source. This program writes two derived forms of
 * each family and a manifest that ties them to the source:
 *
 * ```text
 *   packages/hash/rust/<family>/src   ──cargo──►  .tmp/cargo/hash/…/hash_<family>.wasm
 *                                     ──binaryen──► packages/hash/wasm/raw/<family>.wasm    (the /wasm entry)
 *                                     ──deflate + Base64──► packages/hash/wasm/packed/<family>.ts (the default)
 *   packages/hash/wasm/manifest.json  ← source digest, byte digests, sizes, tool versions
 * ```
 *
 * The packed text is Base64 rather than Ascii85 (Z85) on purpose: Z85 is shorter only when the JavaScript is
 * served uncompressed, and hosts decode Base64 natively while Z85 needs a JavaScript decoder. The measurements
 * are in `docs/hash/04-measurements.md`.
 *
 * Modes:
 *
 * - `--write` builds and replaces the derived files. It needs `cargo` (Mise and rustup read the repository's
 *   `rust-toolchain.toml`).
 * - `--check` (default) needs no Rust. It fails when the Rust source changed after the last `--write`, or
 *   when a derived file does not match the manifest. CI runs this on every change.
 * - `--verify` builds into `.tmp/` and fails when the result differs from the committed files. The CI `rust`
 *   lane runs this when the Rust source, the toolchain file or these programs change.
 * - `--lint` runs `cargo fmt --check` and `cargo clippy` with warnings denied. The crates are `no_std` WebAssembly
 *   libraries with no Rust test harness; the package tests compare their output with the published vectors.
 * - `--vectors` copies a sample of each crate's published known-answer tests into
 *   `packages/hash/fixtures/vectors.json`, so the package tests compare WASM output with the upstream
 *   vectors without reading Cargo's download directory.
 *
 * | Module             | Owns                                                              |
 * | ------------------ | ----------------------------------------------------------------- |
 * | `wasm.ts`          | the modes, the family settings, build, pack, check and verify     |
 * | `wasm/cargo.ts`    | workspace and output paths, and running `cargo` and `rustc`       |
 * | `wasm/catalog.ts`  | the CRC catalogue generated from `crc-catalog`                    |
 * | `wasm/vectors.ts`  | known-answer vectors sampled from each crate                      |
 *
 * @module
 */
import { env } from 'node:process';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { packed, raw, root, run, source, target } from './cargo.ts';
import { catalog } from './catalog.ts';
import { vectors } from './vectors.ts';
import { deflateRawSync, inflateRawSync } from 'node:zlib';

/**
 * Build settings per family, from the measurements in docs/hash/04-measurements.md.
 *
 * - `optimize`/`shrink` are Binaryen levels. Every family runs at the same speed at `-O3` and `-Oz`.
 *   Shrinking saves under 0.2% for SHA-2, its hottest path, so it keeps `-O3`; SHA-3 and BLAKE shrink.
 * - `rustflags` are added to `.cargo/config.toml` for that family only. Keccak 0.2 keeps its 24 rounds in
 *   a loop on stable Rust; a higher unroll threshold lets LLVM unroll it, which halves SHA-3 time in WASM.
 * - `crate` builds another family's crate with different flags: `fast-wide` is the `fast` crate with the
 *   wide-arithmetic feature, which gives rapidhash and XXH3 a 64×64→128-bit multiply. `wide` adds the
 *   matching Binaryen feature.
 */
const families = {
	sha2: { optimize: 3, shrink: 0, rustflags: [] },
	sha3: { optimize: 2, shrink: 2, rustflags: ['-C', 'llvm-args=-unroll-threshold=2000'] },
	blake: { optimize: 2, shrink: 2, rustflags: [] },
	legacy: { optimize: 2, shrink: 2, rustflags: [] },
	national: { optimize: 2, shrink: 2, rustflags: [] },
	contest: { optimize: 2, shrink: 2, rustflags: [] },
	fsb: { optimize: 2, shrink: 2, rustflags: [] },
	mac: { optimize: 3, shrink: 0, rustflags: [] },
	fast: { optimize: 3, shrink: 0, rustflags: [] },
	'fast-wide': {
		crate: 'fast',
		wide: true,
		optimize: 3,
		shrink: 0,
		rustflags: ['-C', 'target-feature=+wide-arithmetic'],
	},
	checksum: { optimize: 2, shrink: 2, rustflags: [] },
} as const;

/** The settings of one module, with the optional fields that only some entries set. */
interface SettingsType {
	readonly crate?: string;
	readonly wide?: boolean;
	readonly optimize: number;
	readonly shrink: number;
	readonly rustflags: readonly string[];
}

type FamilyType = keyof typeof families;

interface EntryType {
	readonly sha256: string;
	readonly bytes: number;
	readonly packed: number;
}

interface ManifestType {
	readonly source: string;
	readonly rust: string;
	readonly binaryen: string;
	readonly families: Record<FamilyType, EntryType>;
}

const sha256 = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');

/** Digest of every authored file that affects the modules, in a stable order. */
function digestSource(): string {
	const files: string[] = [];
	const visit = (directory: string) => {
		for (const name of readdirSync(directory).sort()) {
			const path = join(directory, name);
			if (name === 'target') continue;
			if (statSync(path).isDirectory()) visit(path);
			else files.push(path);
		}
	};
	visit(source);
	// The toolchain file sits at the repository root, but it decides the compiler, so it is part of the source.
	files.push(join(root, 'rust-toolchain.toml'));
	const hash = createHash('sha256');
	for (const path of files) {
		hash.update(relative(source, path).replaceAll('\\', '/')).update('\0').update(readFileSync(path)).update('\0');
	}
	return hash.digest('hex');
}

/** Compile the workspace and optimize each family. */
async function build(): Promise<{ modules: Record<FamilyType, Uint8Array>; rust: string; binaryen: string }> {
	catalog();
	// Panic locations name crate files. Remapping keeps machine paths out of the modules, so a build on
	// another machine produces the same bytes. Cargo joins this array with the one in .cargo/config.toml.
	const home = env.CARGO_HOME ?? join(homedir(), '.cargo');
	const remap = [`--remap-path-prefix=${join(home, 'registry/src')}=/crates`, `--remap-path-prefix=${root}=/utils/`];
	const { default: binaryen } = await import('binaryen');
	const f = binaryen.Features;
	const features = f.MutableGlobals | f.NontrappingFPToInt | f.SIMD128 | f.BulkMemory | f.BulkMemoryOpt | f.SignExt |
		f.ReferenceTypes | f.Multivalue | f.CallIndirectOverlong;
	const modules = {} as Record<FamilyType, Uint8Array>;
	// A variant shares its crate's output file, so each module is optimized before the next build.
	for (const [family, settings] of Object.entries(families) as [FamilyType, SettingsType][]) {
		const crate = settings.crate ?? family;
		const flags = JSON.stringify([...remap, ...settings.rustflags]);
		run('cargo', [
			'build',
			'--release',
			'--locked',
			'-p',
			`hash-${crate}`,
			'--config',
			`target.wasm32-unknown-unknown.rustflags=${flags}`,
		]);
		const module = binaryen.readBinary(readFileSync(join(target, `hash_${crate}.wasm`)));
		try {
			// The features rustc enables for wasm32 by default plus `.cargo/config.toml`. Binaryen tracks
			// LLVM's bulk-memory as two flags, so both are set.
			module.setFeatures(settings.wide ? features | f.WideArithmetic : features);
			binaryen.setOptimizeLevel(settings.optimize);
			binaryen.setShrinkLevel(settings.shrink);
			binaryen.setDebugInfo(false);
			module.optimize();
			module.runPasses(['strip-debug', 'strip-producers', 'strip-target-features']);
			if (!module.validate()) throw new Error(`binaryen produced an invalid ${family} module`);
			modules[family] = module.emitBinary();
		} finally {
			module.dispose();
		}
	}
	const pkg = JSON.parse(
		readFileSync(new URL('../../node_modules/binaryen/package.json', import.meta.url), 'utf8'),
	) as {
		version: string;
	};
	return { modules, rust: run('rustc', ['--version']), binaryen: pkg.version };
}

/** The generated module that carries one packed family. */
function packedModule(family: FamilyType, wasm: Uint8Array): { text: string; size: number } {
	const text = deflateRawSync(wasm, { level: 9 }).toString('base64');
	const body = [
		`// Generated by \`mise run build:wasm -- --write\` from packages/hash/rust/${
			(families[family] as SettingsType).crate ?? family
		}. Do not edit.`,
		`/** The ${family} hash module: Base64 of deflate-raw compressed WebAssembly (${wasm.length} bytes). */`,
		'export const text =',
		`\t'${text}';`,
		'',
	].join('\n');
	return { text: body, size: text.length };
}

function write(): Promise<void> {
	return build().then(({ modules, rust, binaryen }) => {
		mkdirSync(raw, { recursive: true });
		mkdirSync(packed, { recursive: true });
		const entries = {} as Record<FamilyType, EntryType>;
		for (const family of Object.keys(families) as FamilyType[]) {
			const wasm = modules[family];
			const { text, size } = packedModule(family, wasm);
			writeFileSync(join(raw, `${family}.wasm`), wasm);
			writeFileSync(join(packed, `${family}.ts`), text);
			entries[family] = { sha256: sha256(wasm), bytes: wasm.length, packed: size };
			console.log(`${family}: ${wasm.length} bytes, packed ${size} characters`);
		}
		const manifest: ManifestType = { source: digestSource(), rust, binaryen, families: entries };
		writeFileSync(join(raw, '../manifest.json'), `${JSON.stringify(manifest, null, '\t')}\n`);
	});
}

/** Compare committed files with the manifest and the current source. Needs no Rust. */
function check(): void {
	const path = join(raw, '../manifest.json');
	if (!existsSync(path)) throw new Error('packages/hash/wasm/manifest.json is missing; run the wasm build');
	const manifest = JSON.parse(readFileSync(path, 'utf8')) as ManifestType;
	const problems: string[] = [];
	if (manifest.source !== digestSource()) {
		problems.push('the Rust source changed after the last build; run `mise run build:wasm -- --write`');
	}
	for (const family of Object.keys(families) as FamilyType[]) {
		const entry = manifest.families[family];
		const wasm = readFileSync(join(raw, `${family}.wasm`));
		if (!entry || sha256(wasm) !== entry.sha256) problems.push(`wasm/raw/${family}.wasm does not match the manifest`);
		const text = /export const text =\s*'([^']*)';/u.exec(readFileSync(join(packed, `${family}.ts`), 'utf8'))?.[1];
		if (!text || !inflateRawSync(Buffer.from(text, 'base64')).equals(wasm)) {
			problems.push(`wasm/packed/${family}.ts does not unpack to wasm/raw/${family}.wasm`);
		}
	}
	if (problems.length) throw new Error(problems.join('\n'));
	console.log('hash WebAssembly modules match their source');
}

/** Rebuild and compare with the committed modules. Needs Rust and binaryen. */
async function verify(): Promise<void> {
	check();
	const { modules } = await build();
	const changed = (Object.keys(families) as FamilyType[]).filter((family) =>
		sha256(modules[family]) !== sha256(readFileSync(join(raw, `${family}.wasm`)))
	);
	if (changed.length) throw new Error(`a fresh build differs for: ${changed.join(', ')}`);
	console.log('a fresh build reproduces every committed module');
}

/** Check formatting and lints of the Rust workspace. Needs Rust with rustfmt and clippy. */
function lint(): void {
	run('cargo', ['fmt', '--all', '--', '--check']);
	run('cargo', ['clippy', '--workspace', '--locked', '--', '-D', 'warnings']);
	console.log('the hash Rust workspace is formatted and lint-free');
}

const { values } = parseArgs({
	options: {
		write: { type: 'boolean' },
		verify: { type: 'boolean' },
		vectors: { type: 'boolean' },
		lint: { type: 'boolean' },
	},
});
if (values.lint) lint();
else if (values.vectors) vectors();
else if (values.write) await write();
else if (values.verify) await verify();
else await check();
