import * as catalogProtocol from '@okikio/collection/catalog';
import type { CatalogEntryIdentity, DefinitionInput } from '@okikio/collection/catalog';
import type {
	MiddlewareContextDefinition,
	MiddlewareDefinition,
	MiddlewareInput,
	MiddlewareLane,
	MiddlewarePlan,
	MiddlewareValidationIssue,
	MiddlewareValidationResult,
} from './types.ts';

const lanes = Object.freeze(
	[
		'wholeRequest',
		'beforeValidation',
		'afterValidation',
		'aroundOperation',
	] as const satisfies readonly MiddlewareLane[],
);

/** Normalize middleware input while preserving authored order within each lane. */
export function plan(input: MiddlewareInput | undefined): MiddlewarePlan {
	const result: Record<MiddlewareLane, MiddlewareDefinition[]> = {
		wholeRequest: [],
		beforeValidation: [],
		afterValidation: [],
		aroundOperation: [],
	};
	if (input !== undefined) visit(input, (definition, lane) => result[lane].push(definition));
	return freezePlan(result);
}

/**
 * Check whether request steps can obtain their required values in execution order.
 * initialContexts lists keys the host promises to supply before those steps.
 * Report missing producers, conflicting producers and reused text IDs without
 * calling any handler. A valid plan does not prove that a credential was checked
 * or that a callback will actually set its promised value.
 */
export function validate(
	input: MiddlewareInput | undefined,
	initialContexts: readonly MiddlewareContextDefinition[] = [],
): MiddlewareValidationResult {
	const normalized = plan(input);
	const issues: MiddlewareValidationIssue[] = [];
	const idOwners = new Map<string, MiddlewareDefinition>();
	const available = new Set(initialContexts);
	const providers = new Map<MiddlewareContextDefinition, MiddlewareDefinition>();

	// Walk in request execution order. A later producer cannot satisfy a value
	// that an earlier consumer needs, even if both appear somewhere in the plan.
	for (const lane of lanes) {
		for (const definition of normalized[lane]) {
			const owner = idOwners.get(definition.id);
			if (owner && owner !== definition) {
				issues.push(issue('duplicate-id', `Middleware ID ${JSON.stringify(definition.id)} is duplicated.`, definition));
			}
			idOwners.set(definition.id, definition);
			for (const required of definition.requires) {
				if (!available.has(required)) {
					issues.push(
						issue(
							'missing-required-context',
							`${definition.id} requires unavailable context ${required.id}.`,
							definition,
							required,
						),
					);
				}
			}
			for (const provided of definition.provides) {
				const existing = providers.get(provided);
				if (existing && existing !== definition) {
					issues.push(
						issue(
							'duplicate-context-provider',
							`${provided.id} is provided by both ${existing.id} and ${definition.id}.`,
							definition,
							provided,
						),
					);
				}
				providers.set(provided, definition);
				available.add(provided);
			}
		}
	}

	return issues.length === 0
		? Object.freeze({ valid: true, plan: normalized })
		: Object.freeze({ valid: false, issues: Object.freeze(issues) });
}

/**
 * Visit nested middleware contributions in authored order.
 * Explicit lane wrappers retain their lane; plain definitions default to
 * afterValidation. This arranges declarations without executing their handlers.
 *
 * @internal
 */
function visit(
	input: MiddlewareInput,
	accept: (definition: MiddlewareDefinition, lane: MiddlewareLane) => void,
): void {
	if (isMiddlewareArray(input)) {
		for (const item of input) visit(item, accept);
		return;
	}
	if (input.kind === 'middleware-use') {
		accept(input.definition, input.lane);
		return;
	}
	// Plain middleware defaults to the normal post-validation operation lane.
	accept(input, 'afterValidation');
}

/**
 * Recognize nested middleware composition arrays.
 *
 * @internal
 */
function isMiddlewareArray(input: MiddlewareInput): input is readonly MiddlewareInput[] {
	return Array.isArray(input);
}

/**
 * Freeze each prepared lane and the plan that contains them.
 *
 * @internal
 */
function freezePlan(input: Record<MiddlewareLane, MiddlewareDefinition[]>): MiddlewarePlan {
	return Object.freeze({
		wholeRequest: Object.freeze(input.wholeRequest),
		beforeValidation: Object.freeze(input.beforeValidation),
		afterValidation: Object.freeze(input.afterValidation),
		aroundOperation: Object.freeze(input.aroundOperation),
	});
}

/**
 * Expand a capability composition into descriptive IDs without acquiring values.
 *
 * @internal
 */
function ids(input: DefinitionInput<CatalogEntryIdentity> | undefined): readonly string[] {
	return input === undefined
		? Object.freeze([])
		: Object.freeze(catalogProtocol.values(input).map((entry) => entry.id));
}

/**
 * Require context-definition entries and reject repeated exact identities.
 *
 * @internal
 */
function assertContextList(values: readonly MiddlewareContextDefinition[], field: string): void {
	const seen = new Set<MiddlewareContextDefinition>();
	for (const value of values) {
		if (value.kind !== 'middleware-context') {
			throw new TypeError(`Middleware ${field} entries must be context definitions.`);
		}
		if (seen.has(value)) throw new TypeError(`Middleware ${field} repeats context ${JSON.stringify(value.id)}.`);
		seen.add(value);
	}
}

/**
 * Require the stable identifier grammar used by middleware metadata.
 *
 * @internal
 */
function assertId(id: string, label: string): void {
	if (!/^[a-z0-9][a-z0-9._:-]*$/i.test(id)) throw new TypeError(`Invalid ${label} id ${JSON.stringify(id)}.`);
}

/**
 * Retain the failing declaration and optional context beside a stable issue code.
 *
 * @internal
 */
function issue(
	code: MiddlewareValidationIssue['code'],
	message: string,
	definition?: MiddlewareDefinition,
	context?: MiddlewareContextDefinition,
): MiddlewareValidationIssue {
	return Object.freeze({
		code,
		message,
		...(definition !== undefined ? { definition } : {}),
		...(context !== undefined ? { context } : {}),
	});
}
export { assertContextList, assertId, ids };
