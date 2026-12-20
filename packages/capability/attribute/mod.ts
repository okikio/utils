/**
 * Define descriptive values once, then declare how each consumer uses them.
 *
 * `define()` keeps a schema and its meaning together. `use()` selects whether a
 * meter needs that value for complete interpretation. Recording retains missing or
 * unmatched values with diagnostics and performs checks internally; producers
 * do not call a separate preparation operation. Definitions own no timers,
 * distinct-value sets or aggregation groups.
 *
 * @example
 * ```ts
 * import * as attribute from '@okikio/capability/attribute';
 * import * as schema from '@okikio/schema';
 * const Browser = attribute.define({ id: 'browser', value: schema.oneOf(['http', 'chromium']) });
 * const browser = attribute.use(Browser, { required: true });
 * ```
 * @module
 */
import * as catalog from '@okikio/collection/catalog';
import * as record from '@okikio/collection/record';
import * as codec from '@okikio/schema/codec';
import type { AttributeDefinition, AttributeUse } from './types.ts';
import { assertDefinition, assertName, deprecation } from './definition.ts';

/**
 * Define one reusable attribute without choosing grouping or delivery policy.
 * Native schemas retain their identity conversion. A transforming or foreign
 * validator needs an explicit codec so the wire representation is not guessed.
 */
export function define<const Id extends string, Value extends codec.Contract>(
	input: Readonly<{ id: Id; value: Value; description?: string }>,
): AttributeDefinition<Id, Value> {
	record.assert(input, 'attribute definition');
	assertName(input.id);
	codec.output(input.value);
	if (input.description !== undefined && typeof input.description !== 'string') {
		throw new TypeError('Attribute description must be text.');
	}
	return Object.freeze({
		kind: 'attribute',
		id: input.id,
		value: input.value,
		...(input.description === undefined ? {} : { description: input.description }),
	});
}

/** Select this consumer's completeness requirement and optional historical name projection. */
export function use<Definition extends AttributeDefinition, const Required extends boolean = false>(
	definition: Definition,
	options: Readonly<{ required?: Required; deprecated?: AttributeUse['deprecated'] }> = {},
): AttributeUse<Definition, Required> {
	assertDefinition(definition);
	record.assert(options, 'attribute use');
	if (options.required !== undefined && typeof options.required !== 'boolean') {
		throw new TypeError('Attribute required must be a boolean.');
	}
	const deprecated = options.deprecated === undefined ? undefined : deprecation(options.deprecated);
	return Object.freeze({
		definition,
		required: (options.required ?? false) as Required,
		...(deprecated === undefined ? {} : { deprecated }),
	});
}

/** Compose attribute definitions, existing catalogs and nested arrays with the shared catalog rules. */
export function compose<Entry extends AttributeDefinition>(
	...input: readonly catalog.DefinitionInput<Entry>[]
): readonly Entry[] {
	return catalog.compose(...input);
}

export type {
	AttributeDefinition,
	AttributeInput,
	AttributeOutput,
	AttributeUse,
	AttributeUses,
	AttributeValues,
} from './types.ts';

export { prepare } from './prepare.ts';
export type { AttributeIssue, PreparedAttributes } from './types.ts';
