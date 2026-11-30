/**
 * Define a portable contract: a schema, its profile, its limits and the cases every reader must pass.
 *
 * @module
 */
import { SchemaValidationError } from '../validation.ts';
import type { Reader } from '../validation.ts';
import type { Input, Output } from '../types.ts';
import { canonical } from './canonical.ts';
import { scan } from './profile.ts';
import type {
	AcceptType,
	ContractDocumentType,
	ContractOptionsType,
	ContractType,
	LimitsType,
	ProfileIssueType,
	RejectType,
} from './types.ts';

const ID = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*$/u;
const AREA = /^[a-z][a-z0-9-]*(?:\/[a-z][a-z0-9-]*)*$/u;

/** A contract cannot be defined or exported. */
export class ContractError extends TypeError {
	/** Contract id. */
	readonly contract: string;
	/** Places the profile does not allow, when that is the cause. */
	readonly issues: readonly ProfileIssueType[];

	/** Describe the contract and the cause. */
	constructor(contract: string, message: string, issues: readonly ProfileIssueType[] = []) {
		super(`Contract ${contract}: ${message}`);
		this.name = 'ContractError';
		this.contract = contract;
		this.issues = Object.freeze([...issues]);
	}
}

/** Check one positive safe-integer limit. */
function limit(id: string, value: unknown, name: string): void {
	if (value !== undefined && (!Number.isSafeInteger(value) || (value as number) < 1)) {
		throw new ContractError(id, `limit ${name} must be a positive safe integer.`);
	}
}

/** Check names and JSON inputs of a list of cases. */
function cases(id: string, list: readonly (AcceptType | RejectType)[], names: Set<string>): void {
	for (const entry of list) {
		if (typeof entry?.name !== 'string' || entry.name.length === 0) throw new ContractError(id, 'a case needs a name.');
		if (names.has(entry.name)) throw new ContractError(id, `case ${entry.name} is defined twice.`);
		names.add(entry.name);
		canonical(entry.input);
		if ('output' in entry && entry.output !== undefined) canonical(entry.output);
	}
}

/**
 * Define a contract.
 *
 * Definition is cheap and never throws for an opaque place: a module can define its contracts at load time. The
 * profile is applied by `issues()` and `document()`, which the bundle exporter calls.
 *
 * @example
 * ```ts
 * import * as schema from '@okikio/schema';
 * import * as wire from '@okikio/schema/wire';
 * import * as contract from '@okikio/schema/contract';
 * const Reading = contract.define('meter.reading', 1, wire.object({
 *   value: contract.safeInteger(),
 *   at: contract.instant(),
 * }), {
 *   fixtures: { accept: [{ name: 'basic', input: { value: 1, at: '2026-11-30T00:00:00Z' } }] },
 * });
 * Reading.document().rules; // ['safe-integer', 'rfc3339-instant']
 * ```
 *
 * @throws {ContractError} When the id, version, area, limits or case names are not valid.
 */
export function define<Definition extends Reader<unknown>>(
	id: string,
	version: number,
	definition: Definition,
	options: ContractOptionsType = {},
): ContractType<Output<Definition>, Input<Definition>> {
	if (typeof id !== 'string' || !ID.test(id)) {
		throw new ContractError(String(id), 'the id must be dot-separated lower-case words.');
	}
	if (!Number.isSafeInteger(version) || version < 1) throw new ContractError(id, 'the version must be 1 or more.');
	if (typeof definition?.parse !== 'function') throw new ContractError(id, 'the schema must be a reader.');
	const area = options.area ?? id.split('.')[0]!;
	if (!AREA.test(area)) throw new ContractError(id, 'the area must be slash-separated lower-case words.');
	const profile = options.profile ?? 'portable';
	if (profile !== 'portable' && profile !== 'typescript') throw new ContractError(id, 'unknown profile.');
	const read = options.read ?? 'preserve';
	if (read !== 'preserve' && read !== 'exact') throw new ContractError(id, 'read must be preserve or exact.');
	if ((options.write ?? 'exact') !== 'exact') throw new ContractError(id, 'writers always write exact.');
	const limits: LimitsType = Object.freeze({ ...options.limits });
	for (const name of ['bytes', 'depth', 'nodes'] as const) limit(id, limits[name], name);
	const accept = Object.freeze([...(options.fixtures?.accept ?? [])]);
	const reject = Object.freeze([...(options.fixtures?.reject ?? [])]);
	const names = new Set<string>();
	cases(id, accept, names);
	cases(id, reject, names);

	let scanned: ReturnType<typeof scan> | undefined;
	const result = () => scanned ??= scan(definition);

	function issues(): readonly ProfileIssueType[] {
		return profile === 'portable' ? result().issues : result().issues.filter((issue) => issue.kind === 'unsupported');
	}

	/** Run every case through the TypeScript reader, so a fixture never disagrees with the reader it describes. */
	function verify(): void {
		for (const entry of accept) {
			let output: unknown;
			try {
				output = definition.parse(entry.input);
			} catch (error) {
				throw new ContractError(id, `case ${entry.name} must be accepted: ${(error as Error).message}`);
			}
			const expected = entry.output === undefined ? entry.input : entry.output;
			if (canonical(output) !== canonical(expected)) {
				throw new ContractError(id, `case ${entry.name} returned ${canonical(output)}, not ${canonical(expected)}.`);
			}
		}
		for (const entry of reject) {
			try {
				definition.parse(entry.input);
			} catch (error) {
				if (error instanceof SchemaValidationError || error instanceof TypeError) continue;
				throw error;
			}
			throw new ContractError(id, `case ${entry.name} must be rejected.`);
		}
	}

	function document(): ContractDocumentType {
		const found = issues();
		if (found.length > 0) {
			throw new ContractError(
				id,
				`the ${profile} profile does not allow ${
					found.map((issue) => `${issue.kind} at ${issue.direction}${issue.path}`).join(', ')
				}.`,
				found,
			);
		}
		verify();
		const { directions, rules } = result();
		return Object.freeze({
			id,
			version,
			area,
			...(options.description === undefined ? {} : { description: options.description }),
			profile,
			read,
			write: 'exact' as const,
			directions: Object.freeze({ input: directions.input ?? {}, output: directions.output ?? {} }),
			rules,
			limits,
			fixtures: Object.freeze({ accept, reject }),
			opaque: profile === 'portable' ? Object.freeze([]) : result().issues,
		});
	}

	return Object.freeze({ id, version, area, profile, schema: definition, issues, document });
}
