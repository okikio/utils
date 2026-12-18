import type { Temporal } from '@okikio/duration/temporal';
import type { GatewayArtifactPolicy } from './artifact.ts';
import * as catalog from '@okikio/collection/catalog';
import type { CatalogEntryIdentity } from '@okikio/collection/catalog';
import type { ServiceRoute, ServiceRouteManifestEntry } from '../service/types.ts';
import type {
	GatewayCachePolicy,
	GatewayCredentialPolicy,
	GatewayPolicy,
	GatewayRedirectPolicy,
	GatewayValidationIssue,
	GatewayValidationSubject,
} from './types.ts';

/** Forbid response caching unless a route policy explicitly permits it. */
const defaultCache: GatewayCachePolicy = Object.freeze({ kind: 'gateway-cache', mode: 'no-store' });
/** Strip reusable request credentials and upstream cookies unless a route opts in. */
const defaultCredentials: GatewayCredentialPolicy = Object.freeze({
	kind: 'gateway-credentials',
	requestCookies: 'strip',
	requestAuthorization: 'strip',
	responseCookies: 'strip',
});
/** Rewrite private service origins to the incoming public origin by default. */
const defaultRedirects: GatewayRedirectPolicy = Object.freeze({
	kind: 'gateway-redirects',
	mode: 'rewrite-origin',
	allowedOrigins: Object.freeze([]),
});

/**
 * Append authentication and assertion requirements from every matching policy. Scalar controls must
 * agree; composition does not grant a later policy permission to override an earlier one.
 */
function effectivePolicy(
	policies: readonly (GatewayPolicy | GatewayArtifactPolicy)[],
	issues: GatewayValidationIssue[],
	route: ServiceRoute | ServiceRouteManifestEntry | import('./artifact.ts').GatewayArtifactRoute,
): Readonly<{
	readonly authenticate: readonly CatalogEntryIdentity[];
	readonly assertions: readonly CatalogEntryIdentity[];
	readonly timeout?: Temporal.Duration;
	readonly bodyLimit?: number;
	readonly cache: GatewayCachePolicy;
	readonly credentials: GatewayCredentialPolicy;
	readonly redirects: GatewayRedirectPolicy;
}> {
	const authenticate = Object.freeze(
		policies.flatMap((policy) => 'authenticate' in policy ? definitionValues(policy.authenticate) : []),
	);
	const assertions = Object.freeze(policies.flatMap((policy) => definitionValues(policy.assertion)));
	const timeout = singleValue(
		policies.flatMap((policy) => policy.timeout === undefined ? [] : [policy.timeout]),
		'timeout',
		route,
		issues,
		sameDuration,
	);
	const bodyLimit = singleValue(
		policies.flatMap((policy) => policy.bodyLimit === undefined ? [] : [policy.bodyLimit]),
		'body limit',
		route,
		issues,
	);
	const cache = singleValue(
		policies.flatMap((policy) => policy.cache === undefined ? [] : [policy.cache]),
		'cache policy',
		route,
		issues,
		sameCache,
	) ?? defaultCache;
	const credentials = singleValue(
		policies.flatMap((policy) => policy.credentials === undefined ? [] : [policy.credentials]),
		'credential policy',
		route,
		issues,
		sameCredentials,
	) ?? defaultCredentials;
	const redirects = singleValue(
		policies.flatMap((policy) => policy.redirects === undefined ? [] : [policy.redirects]),
		'redirect policy',
		route,
		issues,
		sameRedirects,
	) ?? defaultRedirects;
	return Object.freeze({
		authenticate,
		assertions,
		...(timeout !== undefined ? { timeout } : {}),
		...(bodyLimit !== undefined ? { bodyLimit } : {}),
		cache,
		credentials,
		redirects,
	});
}

/**
 * Retain the first value and report unequal contributors as a conflict. Returning the first lets
 * validation continue collecting issues; compile still rejects the graph.
 */
function singleValue<Value>(
	values: readonly Value[],
	label: string,
	route: ServiceRoute | ServiceRouteManifestEntry | import('./artifact.ts').GatewayArtifactRoute,
	issues: GatewayValidationIssue[],
	equal: (left: Value, right: Value) => boolean = Object.is,
): Value | undefined {
	const first = values[0];
	if (first === undefined) return undefined;
	for (const value of values.slice(1)) {
		if (!equal(first, value)) {
			issues.push(
				issue('conflicting-policy', `Route ${JSON.stringify(route.id)} receives conflicting ${label} values.`, route),
			);
			break;
		}
	}
	return first;
}

/**
 * Returns the definition values consumed by compiled gateway routing.
 *
 * @internal
 */
function definitionValues<Entry extends import('@okikio/collection/catalog').CatalogEntryIdentity>(
	input: import('@okikio/collection/catalog').DefinitionInput<Entry> | undefined,
): readonly Entry[] {
	return input === undefined ? Object.freeze([]) : catalog.values(input);
}

/**
 * Compare authored duration spelling, not elapsed-time equivalence. Distinct duration representations
 * therefore conflict even when a caller could interpret them as equal.
 */
function sameDuration(left: Temporal.Duration, right: Temporal.Duration): boolean {
	return left.toString() === right.toString();
}

/**
 * Checks whether cache are equivalent for the purposes of compiled gateway routing.
 *
 * @internal
 */
function sameCache(left: GatewayCachePolicy, right: GatewayCachePolicy): boolean {
	return left.mode === right.mode;
}

/**
 * Checks whether credentials are equivalent for the purposes of compiled gateway routing.
 *
 * @internal
 */
function sameCredentials(left: GatewayCredentialPolicy, right: GatewayCredentialPolicy): boolean {
	return left.requestCookies === right.requestCookies &&
		left.requestAuthorization === right.requestAuthorization &&
		left.responseCookies === right.responseCookies;
}

/** Compare redirect mode and the ordered origin list. This is authored policy equality, not set equality. */
function sameRedirects(left: GatewayRedirectPolicy, right: GatewayRedirectPolicy): boolean {
	return left.mode === right.mode && left.allowedOrigins.join('\n') === right.allowedOrigins.join('\n');
}

/**
 * Creates one structured gateway validation issue.
 *
 * @internal
 */
function issue(
	code: GatewayValidationIssue['code'],
	message: string,
	definition?: GatewayValidationSubject,
): GatewayValidationIssue {
	return definition === undefined ? Object.freeze({ code, message }) : Object.freeze({ code, message, definition });
}
export { effectivePolicy, issue };
