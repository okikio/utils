import type { StandardSchemaV1 } from '@standard-schema/spec';

/** Validate an item before encoding it in a fixture response. */
const ItemSchema: StandardSchemaV1<unknown, { readonly id: string }> = {
	'~standard': {
		version: 1,
		vendor: 'test',
		validate(value) {
			const hasStringId = typeof value === 'object' && value !== null &&
				typeof (value as { id?: unknown }).id === 'string';
			return hasStringId
				? { value: Object.freeze({ id: (value as { id: string }).id }) }
				: { issues: [{ message: 'Expected an item.' }] };
		},
	},
};

/** Validate binary payloads for response encoding tests. */
const BytesSchema: StandardSchemaV1<unknown, Uint8Array> = {
	'~standard': {
		version: 1,
		vendor: 'test',
		validate: (value) => value instanceof Uint8Array ? { value } : { issues: [{ message: 'Expected bytes.' }] },
	},
};
export { BytesSchema, ItemSchema };
