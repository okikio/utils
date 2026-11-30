import type { DefinitionInput } from '@okikio/collection';
import * as catalog from '@okikio/collection/catalog';
import type { ProblemDefinition, ProblemDocument, ProblemExtensionContract, ProblemRetryPolicy } from './types.ts';
import * as record from '@okikio/collection/record';

/** Create JSON-safe documentation from definitions, catalogs, or selections. */
export function document(input: DefinitionInput<ProblemDefinition>): readonly ProblemDocument[] {
	const keys = new Map<ProblemDefinition, string>();
	if (catalog.is(input)) {
		const metadata = catalog.metadata(input);
		for (const entry of metadata.entries) keys.set(entry as ProblemDefinition, metadata.keyByEntry.get(entry)!);
	}

	return Object.freeze(
		catalog.values(input).map((definition): ProblemDocument => {
			const key = keys.get(definition);
			return Object.freeze({
				...(key !== undefined ? { key } : {}),
				id: definition.id,
				type: definition.type,
				status: definition.status,
				title: definition.title,
				description: definition.description,
				...(definition.remediation !== undefined ? { remediation: definition.remediation } : {}),
				...(definition.externalDocumentation !== undefined
					? { externalDocumentation: definition.externalDocumentation }
					: {}),
				retry: definition.retry ?? Object.freeze({ kind: 'never' as const }),
				severity: definition.severity ?? 'error',
				exposure: definition.exposure,
				examples: definition.examples ?? Object.freeze([]),
				...(definition.provider !== undefined ? { provider: definition.provider } : {}),
			});
		}),
	);
}

/** Snapshot concrete examples without invoking array or metadata accessors. */
export function snapshotExamples(
	values: readonly import('./types.ts').ProblemExample[],
): readonly import('./types.ts').ProblemExample[] {
	const descriptors = Object.getOwnPropertyDescriptors(values);
	const result: import('./types.ts').ProblemExample[] = [];
	for (let index = 0; index < values.length; index += 1) {
		const descriptor = descriptors[String(index)];
		if (descriptor === undefined || !('value' in descriptor)) {
			throw new TypeError('Problem examples must be a dense data array without accessors.');
		}
		const example = descriptor.value as import('./types.ts').ProblemExample;
		record.assert(example, `Problem example ${index}`);
		if (typeof example.key !== 'string' || example.key.length === 0) {
			throw new TypeError(`Problem example ${index} key must be a non-empty string.`);
		}
		if (example.summary !== undefined && typeof example.summary !== 'string') {
			throw new TypeError(`Problem example ${index} summary must be a string.`);
		}
		record.assert(example.value, `Problem example ${index} value`);
		result.push(Object.freeze({
			key: example.key,
			...(example.summary === undefined ? {} : { summary: example.summary }),
			value: record.snapshot(example.value, `Problem example ${index} value`),
		}));
	}
	return Object.freeze(result);
}

/** Snapshot retry guidance while preserving its discriminated shape. */
export function snapshotRetry(value: ProblemRetryPolicy): ProblemRetryPolicy {
	record.assert(value, 'Problem retry policy');
	switch (value.kind) {
		case 'never':
			return Object.freeze({ kind: 'never' });
		case 'immediate':
			if (
				value.maximumAttempts !== undefined &&
				(!Number.isSafeInteger(value.maximumAttempts) || value.maximumAttempts < 1)
			) {
				throw new TypeError('Problem retry maximumAttempts must be a positive safe integer.');
			}
			return Object.freeze({
				kind: 'immediate',
				...(value.maximumAttempts === undefined ? {} : { maximumAttempts: value.maximumAttempts }),
			});
		case 'after':
			if (value.header !== undefined && typeof value.header !== 'string') {
				throw new TypeError('Problem retry header must be a string.');
			}
			if (value.defaultSeconds !== undefined && (!Number.isFinite(value.defaultSeconds) || value.defaultSeconds < 0)) {
				throw new TypeError('Problem retry defaultSeconds must be a non-negative finite number.');
			}
			return Object.freeze({
				kind: 'after',
				...(value.header === undefined ? {} : { header: value.header }),
				...(value.defaultSeconds === undefined ? {} : { defaultSeconds: value.defaultSeconds }),
			});
	}
}

/** Snapshot provider metadata without retaining a mutable authoring object. */
export function snapshotProvider(
	value: import('./types.ts').ProblemProviderMetadata,
): import('./types.ts').ProblemProviderMetadata {
	record.assert(value, 'Problem provider metadata');
	if (typeof value.name !== 'string' || value.name.length === 0) {
		throw new TypeError('Problem provider name must be a non-empty string.');
	}
	if (value.code !== undefined && typeof value.code !== 'string') {
		throw new TypeError('Problem provider code must be a string.');
	}
	if (value.documentation !== undefined && typeof value.documentation !== 'string') {
		throw new TypeError('Problem provider documentation must be a string.');
	}
	return Object.freeze({
		name: value.name,
		...(value.code === undefined ? {} : { code: value.code }),
		...(value.documentation === undefined ? {} : { documentation: value.documentation }),
	});
}

/** Snapshot extension schema metadata while borrowing the schema behavior object itself. */
export function snapshotExtensionContract<const Contract extends ProblemExtensionContract>(value: Contract): Contract {
	record.assert(value, 'Problem extension contract');
	if (value.description !== undefined && typeof value.description !== 'string') {
		throw new TypeError('Problem extension description must be a string.');
	}
	return record.snapshot(value, 'Problem extension contract');
}

/** Snapshot occurrence extension members so spreading the body cannot execute getters. */
export function snapshotOccurrenceExtensions<Extensions extends Readonly<Record<string, unknown>>>(
	value: Extensions | undefined,
): Extensions {
	if (value === undefined) return Object.freeze({}) as Extensions;
	record.assert(value, 'Problem occurrence extensions');
	return record.snapshot(value, 'Problem occurrence extensions');
}
