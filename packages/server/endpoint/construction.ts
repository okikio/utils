import * as catalog from '@okikio/collection/catalog';
import * as effect from '@okikio/capability/effect';
import type { CatalogEntryIdentity, DefinitionInput } from '@okikio/collection/catalog';
import * as resilience from '@okikio/capability/resilience';
import * as recordCore from '@okikio/collection/record';
import { joinPath } from './path.ts';
import type {
	EndpointCompositionInput,
	EndpointDefinition,
	EndpointEntry,
	EndpointGroup,
	EndpointGroupMembers,
	EndpointInput,
	EndpointInputSlot,
	EndpointInputSlots,
	EndpointInputSource,
	EndpointMethod,
	EndpointOperation,
	EndpointSchema,
	EndpointValidationIssue,
	PickEndpointInputSlots,
} from './types.ts';

/** Supported locations for an endpoint input. */
const inputSources = Object.freeze(
	[
		'param',
		'query',
		'header',
		'cookie',
		'json',
		'form',
		'raw',
	] as const satisfies readonly EndpointInputSource[],
);

/** Return the Standard Schema carried by a bare or documented input slot. */
export function schemaOf<Schema extends EndpointSchema>(slot: EndpointInputSlot<Schema>): Schema {
	return isInput(slot) ? slot.schema : slot;
}

/** Return whether a value is a documented endpoint input. */
export function isInput(value: unknown): value is EndpointInput {
	return recordCore.is(value) && value.kind === 'endpoint-input' && isSchema(value.schema);
}

/**
 * Visit endpoint leaves with the accumulated group path and contributions.
 * A selection visits its chosen members at the current prefix; it does not
 * automatically reapply the source group's prefix or policies.
 *
 * @internal
 */
function walkComposition(
	input: EndpointCompositionInput,
	prefix: string,
	groups: readonly EndpointGroup[],
	accept: (endpoint: EndpointDefinition, fullPath: string, groups: readonly EndpointGroup[]) => void,
): void {
	for (const entry of flattenComposition(input)) {
		if (entry.kind === 'endpoint') {
			accept(entry, joinPath(prefix, entry.path), groups);
			continue;
		}
		if (entry.kind === 'endpoint-group-selection') {
			walkComposition(entry.endpoints, prefix, groups, accept);
			continue;
		}
		walkComposition(entry.endpoints, joinPath(prefix, entry.path), [...groups, entry], accept);
	}
}

/**
 * Flatten nested arrays in authored order while retaining endpoint/group objects.
 *
 * @internal
 */
function flattenComposition(input: EndpointCompositionInput): EndpointEntry[] {
	if (Array.isArray(input)) return input.flatMap((item) => flattenComposition(item));
	return [input as EndpointEntry];
}

/**
 * Retain declared input slots after checking their Standard Schema method.
 * This validates schema availability, not a request value.
 *
 * @internal
 */
function pickInputs<Input extends EndpointInputSlots>(definition: Input): PickEndpointInputSlots<Input> {
	const result: Record<string, EndpointInputSlot> = Object.create(null);
	for (const source of inputSources) {
		const slot = definition[source];
		if (slot === undefined) continue;
		assertSchema(schemaOf(slot));
		result[source] = slot;
	}
	return Object.freeze(result) as PickEndpointInputSlots<Input>;
}

/**
 * Collect reusable policy and capability contributions without acquiring resources.
 * Effects and resilience policies use their own composers; other nested arrays
 * are copied while imported definitions retain exact identity.
 *
 * @internal
 */
function pickContributions(definition: object): EndpointContributionsRecord {
	const source = definition as Readonly<Record<PropertyKey, unknown>>;
	const result: EndpointContributionsRecord = {};
	for (
		const key of [
			'middleware',
			'authentication',
			'requirements',
			'effects',
			'resources',
			'problems',
			'responses',
			'resiliency',
		] as const
	) {
		const value = source[key];
		if (value === undefined) continue;
		if (key === 'resiliency') {
			result[key] = resilience.compose(value as import('@okikio/capability/resilience').ResilienceInput);
			continue;
		}
		if (key === 'effects') {
			result[key] = effect.compose(value as import('@okikio/capability/effect').EffectDefinitions);
			continue;
		}
		result[key] = snapshotInput(value);
	}
	return result;
}

type EndpointContributionsRecord = Record<string, unknown>;

/**
 * Copy and freeze nested composition arrays, retaining non-array definitions.
 * This is not a deep snapshot of arbitrary objects.
 *
 * @internal
 */
function snapshotInput<Value>(value: Value): Value {
	if (!Array.isArray(value)) return value;
	return Object.freeze(value.map((entry) => snapshotInput(entry))) as Value;
}

/**
 * Copy known documentation fields and snapshot tag membership.
 * This does not infer authentication, response behavior or operation uniqueness.
 *
 * @internal
 */
function pickDocumentation(
	definition: object,
	operationId?: string,
): Readonly<Record<string, unknown>> {
	const source = definition as Readonly<Record<PropertyKey, unknown>>;
	return {
		...(operationId !== undefined ? { operationId } : {}),
		...(source.summary !== undefined ? { summary: source.summary } : {}),
		...(source.description !== undefined ? { description: source.description } : {}),
		...(source.tags !== undefined ? { tags: Object.freeze([...(source.tags as readonly string[])]) } : {}),
		...(source.deprecated !== undefined ? { deprecated: source.deprecated } : {}),
		...(source.internal !== undefined ? { internal: source.internal } : {}),
	};
}

/**
 * Append declaration issues for competing body readers and GET/HEAD bodies.
 * A request body can be consumed in only one of json, form or raw modes.
 *
 * @internal
 */
function validateBody(operation: EndpointOperation, issues: EndpointValidationIssue[]): void {
	const inputs = operation.inputs;
	const bodySources = [inputs.json, inputs.form, inputs.raw].filter((value) => value !== undefined).length;
	if (bodySources > 1) {
		issues.push(
			issue(
				'raw-body-conflict',
				`${operation.id} declares more than one body input mode (json, form, or raw).`,
				operation,
			),
		);
	}
	if (
		(operation.method === 'get' || operation.method === 'head') &&
		(inputs.raw !== undefined || inputs.json !== undefined || inputs.form !== undefined)
	) {
		issues.push(
			issue(
				'body-method-conflict',
				`${operation.method.toUpperCase()} operation ${operation.id} cannot declare a body.`,
				operation,
			),
		);
	}
}

/**
 * Reuse body-mode validation during operation construction and throw its first issue.
 *
 * @internal
 */
function assertBodyCompatibility(method: EndpointMethod, inputs: EndpointInputSlots): void {
	const issues: EndpointValidationIssue[] = [];
	validateBody(
		{
			id: 'operation',
			kind: 'endpoint-operation',
			description: '',
			method,
			operationId: '',
			inputs,
			rawResponse: false,
		} as EndpointOperation,
		issues,
	);
	if (issues.length > 0) throw new TypeError(issues[0]!.message);
}

/**
 * Read contribution IDs for descriptive output.
 * Unsupported composition yields an empty list here; it is not proof of a valid
 * runtime contribution and does not replace startup validation.
 *
 * @internal
 */
function contributionIds(value: unknown): readonly string[] {
	if (value === undefined) return Object.freeze([]);
	try {
		return Object.freeze(catalog.values(value as DefinitionInput<CatalogEntryIdentity>).map((entry) => entry.id));
	} catch {
		return Object.freeze([]);
	}
}

/**
 * Derive a camel-case operation ID from the authored ID.
 * No route or HTTP method is added, and collisions are not resolved here.
 *
 * @internal
 */
function camelOperationId(id: string): string {
	return id.split(/[^A-Za-z0-9]+/).filter(Boolean).map((part, index) =>
		index === 0 ? part.toLowerCase() : `${part[0]!.toUpperCase()}${part.slice(1)}`
	).join('');
}

/**
 * Recognize a plain named group-member record rather than an endpoint definition.
 *
 * @internal
 */
function isNamedMembers(value: EndpointGroupMembers): value is Readonly<Record<string, EndpointEntry>> {
	return recordCore.is(value) && !Object.hasOwn(value, 'kind') &&
		Object.values(value).every((entry) => isEntry(entry));
}

/**
 * Snapshots named entries so later compilation cannot observe caller mutation.
 *
 * @internal
 */
function freezeNamedEntries<Entries extends Readonly<Record<string, EndpointEntry>>>(entries: Entries): Entries {
	return recordCore.snapshot(entries, 'endpoint group entries');
}

/**
 * Recognize the three endpoint composition kinds without validating their contents.
 *
 * @internal
 */
function isEntry(value: unknown): value is EndpointEntry {
	return typeof value === 'object' && value !== null &&
		['endpoint', 'endpoint-group', 'endpoint-group-selection'].includes(String((value as { kind?: unknown }).kind));
}

/**
 * Reject inputs without the Standard Schema validation method.
 *
 * @internal
 */
function assertSchema(value: unknown): asserts value is EndpointSchema {
	if (!isSchema(value)) throw new TypeError('Endpoint input must implement Standard Schema.');
}

/**
 * Check for the Standard Schema method without invoking a validator.
 *
 * @internal
 */
function isSchema(value: unknown): value is EndpointSchema {
	return typeof value === 'object' && value !== null &&
		typeof (value as { ['~standard']?: { validate?: unknown } })['~standard']?.validate === 'function';
}

/**
 * Require the stable identifier grammar used by endpoint and operation metadata.
 *
 * @internal
 */
function assertId(id: string, label: string): void {
	if (!/^[a-z0-9][a-z0-9._:-]*$/i.test(id)) throw new TypeError(`Invalid ${label} id ${JSON.stringify(id)}.`);
}

/**
 * Reject relative paths, queries, fragments, empty segments and trailing slashes.
 * The HTTP router performs its own stricter route-grammar validation later.
 *
 * @internal
 */
function assertPath(path: string): void {
	if (!path.startsWith('/')) throw new TypeError(`Endpoint path ${JSON.stringify(path)} must begin with /.`);
	if (path.includes('?') || path.includes('#')) {
		throw new TypeError('Endpoint paths cannot contain query strings or fragments.');
	}
	if (path.includes('//')) {
		throw new TypeError(`Endpoint path ${JSON.stringify(path)} must not contain empty path segments.`);
	}
	if (path.length > 1 && path.endsWith('/')) {
		throw new TypeError(`Endpoint path ${JSON.stringify(path)} must not end with /.`);
	}
}

/**
 * Create one immutable endpoint-validation issue for an invalid definition or request contract.
 *
 * @internal
 */
function issue(
	code: EndpointValidationIssue['code'],
	message: string,
	definition?: EndpointEntry | EndpointOperation,
): EndpointValidationIssue {
	return Object.freeze({ code, message, ...(definition !== undefined ? { definition } : {}) });
}
export {
	assertBodyCompatibility,
	assertId,
	assertPath,
	assertSchema,
	camelOperationId,
	contributionIds,
	flattenComposition,
	freezeNamedEntries,
	inputSources,
	isNamedMembers,
	issue,
	pickContributions,
	pickDocumentation,
	pickInputs,
	validateBody,
	walkComposition,
};
