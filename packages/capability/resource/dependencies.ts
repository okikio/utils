import * as recordCore from '@okikio/collection/record';
import * as catalogCore from '@okikio/collection/catalog';
import type { CatalogEntryIdentity, DefinitionInput as CatalogDefinitionInput } from '@okikio/collection/catalog';
import * as requirement from '@okikio/capability/requirement';
import type { ResourceDefinition, ResourceValidationIssue } from './types.ts';

/** Collect every statically reachable requirement from a resource graph. */
export function reachable(
	input: CatalogDefinitionInput<ResourceDefinition>,
): readonly import('@okikio/capability/requirement').RequirementDefinition[] {
	const definitions = collectDefinitions(catalogCore.values(input), []);
	const inputs = definitions.map((definition) => definition.requirements);
	return inputs.length === 0 ? Object.freeze([]) : requirement.compose(inputs);
}

/**
 * Walk dependencies before dependents, retaining one entry per exact object.
 * The active path detects cycles; the ID map separately detects independently
 * authored lookalikes. Record either defect instead of recursing forever or
 * silently choosing one definition.
 *
 * @internal
 */
function collectDefinitions(
	roots: readonly ResourceDefinition[],
	issues: ResourceValidationIssue[],
): ResourceDefinition[] {
	const definitions: ResourceDefinition[] = [];
	const visited = new Set<ResourceDefinition>();
	const visiting: ResourceDefinition[] = [];
	const byId = new Map<string, ResourceDefinition>();

	/**
	 * Walk dependencies before adding their consumer. The active path detects a
	 * cycle; the completed set avoids visiting a shared dependency twice. These
	 * are separate sets because an already completed dependency is safe to reuse,
	 * while waiting on an ancestor would make acquisition wait on itself.
	 */
	const visit = (definition: ResourceDefinition): void => {
		const owner = byId.get(definition.id);
		if (owner !== undefined && owner !== definition) {
			issues.push(Object.freeze({
				code: 'duplicate-definition-id',
				message: `Resource identifier ${JSON.stringify(definition.id)} is owned by different definitions.`,
				id: definition.id,
				first: owner,
				second: definition,
			}));
			return;
		}
		byId.set(definition.id, definition);

		const cycleIndex = visiting.indexOf(definition);
		if (cycleIndex >= 0) {
			const path = Object.freeze([...visiting.slice(cycleIndex), definition]);
			issues.push(Object.freeze({
				code: 'dependency-cycle',
				message: `Resource dependency cycle detected: ${path.map((item) => item.id).join(' -> ')}`,
				path,
			}));
			return;
		}
		if (visited.has(definition)) return;

		visiting.push(definition);
		for (const dependency of Object.values(definition.dependencies)) visit(dependency);
		visiting.pop();
		visited.add(definition);
		definitions.push(definition);
	};

	for (const root of roots) visit(root);
	return definitions;
}

/**
 * Find direct dependents for a missing-implementation diagnostic; no acquisition runs.
 *
 * @internal
 */
function findDependents(target: ResourceDefinition, definitions: readonly ResourceDefinition[]): ResourceDefinition[] {
	return definitions.filter((definition) => Object.values(definition.dependencies).includes(target));
}

/**
 * Visit each reachable dependency once in discovery order for static documentation.
 * The seen set terminates repeated edges; graph validation owns cycle diagnostics.
 *
 * @internal
 */
function collectTransitiveDependencies(definition: ResourceDefinition): ResourceDefinition[] {
	const result: ResourceDefinition[] = [];
	const seen = new Set<ResourceDefinition>();
	const visit = (current: ResourceDefinition): void => {
		for (const dependency of Object.values(current.dependencies)) {
			if (seen.has(dependency)) continue;
			seen.add(dependency);
			result.push(dependency);
			visit(dependency);
		}
	};
	visit(definition);
	return result;
}

/** Collect requirements reachable from one resource and its dependency graph. */
function collectTransitiveRequirements(
	definition: ResourceDefinition,
): readonly import('@okikio/capability/requirement').RequirementDefinition[] {
	return reachable(definition);
}

/**
 * Flatten optional trusted definitions to public IDs without serializing runtime values.
 *
 * @internal
 */
function ids(input: CatalogDefinitionInput<CatalogEntryIdentity> | undefined): readonly string[] {
	return input === undefined ? Object.freeze([]) : Object.freeze(catalogCore.values(input).map((entry) => entry.id));
}

/** Snapshot dependency records without dropping any type-visible entry. @internal */
function freezeRecord<const RecordType extends Readonly<Record<string, Entry>>, Entry>(record: RecordType): RecordType {
	return recordCore.snapshot(record, 'resource dependencies');
}
export {
	collectDefinitions,
	collectTransitiveDependencies,
	collectTransitiveRequirements,
	findDependents,
	freezeRecord,
	ids,
};
