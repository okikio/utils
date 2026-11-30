import type { ResourceCollection } from './types.ts';

/** Bounded lifetime report; IDs describe declarations and never include resource values or environment data. */
export interface ResourceInspectionType {
	/** Disposed means all collection cleanup attempts settled, even if disposal rejected. */
	readonly state: 'active' | 'disposing' | 'disposed';
	/** Number of configured definitions, independent of the returned page. */
	readonly configured: number;
	/** True when maximumResources omitted later entries in authored implementation order. */
	readonly capped: boolean;
	/** Lifetime categories only. Failed acquisitions return to configured and remain eligible for explicit retry. */
	readonly resources: readonly Readonly<
		{ readonly id: string; readonly state: 'configured' | 'acquiring' | 'ready' | 'releasing' | 'closed' }
	>[];
}

/** Keep diagnostic authority with the actual owning collection, without extending borrowed resolver facades. */
export const inspectors = new WeakMap<ResourceCollection, (maximum: number) => ResourceInspectionType>();

/**
 * Observe the owning collection without acquiring resources, checking permissions or revealing values.
 * document() describes static contracts; this report describes current lifetime state. Only collections
 * created by this module carry this diagnostic capability. A scoped borrowed resolver does not grant it.
 */
export function inspect(
	collection: ResourceCollection,
	options: Readonly<{ readonly maximumResources: number }>,
): ResourceInspectionType {
	if (!Number.isSafeInteger(options.maximumResources) || options.maximumResources < 0) {
		throw new RangeError('Resource report maximumResources must be a non-negative safe integer.');
	}
	const read = inspectors.get(collection);
	if (read === undefined) {
		throw new TypeError('Resource inspection requires an owning collection created by this module.');
	}
	return read(options.maximumResources);
}
