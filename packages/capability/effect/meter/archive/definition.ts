/** Capture the portable interpretation of a reading before a writer accepts records. @module */
import * as contract from '@okikio/schema/contract';
import * as json from '@okikio/collection/record/json';
import * as codec from '@okikio/schema/codec';
import type { Contract } from '@okikio/schema/codec';
import type { MeterDefinition } from '../types.ts';
import { readingSchema } from '../schema.ts';
import { DefinitionSchema } from './schema.ts';
import type { DefinitionType } from './schema.ts';
import { freeze } from './data.ts';

/** The archive saves these admission rules alongside the portable schema directions. */
const attributePolicy = freeze({
	revision: 1,
	raw: 'Retain supplied names and bounded JSON. Metadata problems do not discard the measured value.',
	required: 'An absent required name creates missing-attribute.',
	invalid: 'Validation failure creates invalid-attribute. The value is absent from the checked view.',
	unknown: 'An undeclared name creates unknown-attribute when the meter has declarations.',
	aliases:
		'Use the canonical value if supplied. Agreeing historical keys can supply an absent canonical value in the checked view.',
	conflicts: 'Disagreeing historical keys create conflicting-attribute. Raw keys are retained.',
	bytes: 65_536,
	fields: 256,
	depth: 16,
	nodes: 16_384,
	issues: 512,
});

/** Require portable projection before associating the descriptor with a persisted record. */
function directions(value: Contract) {
	const decode = contract.scan(codec.input(value));
	const encode = codec.is(value) ? contract.scan(value.encode) : undefined;
	const issue = decode.issues[0] ?? encode?.issues[0];
	if (issue !== undefined) {
		throw new TypeError(`Meter archive cannot describe ${issue.kind} at ${issue.direction}${issue.path}.`);
	}
	const { input: decodeInput, output: decoded } = decode.directions;
	if (decodeInput === undefined || decoded === undefined) {
		throw new TypeError('Meter archive requires a portable shape.');
	}
	return {
		decodeInput,
		decoded,
		...(encode === undefined ? {} : { encodeInput: encode.directions.input, encoded: encode.directions.output }),
	};
}

/** Legacy inline maps rely on a process-local policy that this format does not describe. */
export function describe(definition: MeterDefinition): DefinitionType {
	if (definition.attributes !== undefined) {
		throw new TypeError('Meter archive requires reusable attributes or a meter without declarations.');
	}
	const reading = directions(readingSchema(definition.value, definition.scale));
	const attributes: Record<string, json.Value> = Object.create(null);
	for (const use of definition.attributeUses ?? []) {
		const projected = directions(use.definition.value);
		attributes[use.definition.id] = json.copy({
			value: projected.decodeInput,
			directions: projected,
			required: use.required,
			...(use.definition.description === undefined ? {} : { description: use.definition.description }),
			...(use.deprecated === undefined ? {} : { deprecated: use.deprecated }),
		});
	}
	return freeze(DefinitionSchema.parse(json.copy({
		format: 'okikio.meter.definition/2',
		id: definition.id,
		...(definition.description === undefined ? {} : { description: definition.description }),
		...(definition.unit === undefined ? {} : { unit: definition.unit }),
		...(definition.aggregation === undefined ? {} : { aggregation: definition.aggregation }),
		reading,
		measurement: {
			kind: definition.value,
			...(definition.scale === undefined ? {} : { scale: definition.scale }),
		},
		attributes,
		processing: definition.attributeUses === undefined
			? { revision: 1, raw: 'Retain the scalar attributes accepted by the meter reading contract.' }
			: attributePolicy,
	})));
}
