import * as schema from '@okikio/schema';
import { choice, object, text } from './validation.ts';
import { type DefinitionType } from './execution.ts';

/** Name and version of the code that can run this work. A saved workflow version must keep the same program. */
export const IdentitySchema: schema.Reader<{ kind: 'activity' | 'workflow'; id: string; version: string }, unknown> =
	schema.define((input) => {
		const data = object(input, ['kind', 'id', 'version']);
		return {
			kind: choice(data.kind, ['activity', 'workflow']),
			id: text(data.id, 1, 256),
			version: text(data.version, 1, 128),
		};
	});
/** Serializable identity of one exact definition. */
export type IdentityType = schema.Output<typeof IdentitySchema>;

/** Copy identity fields without serializing a definition's schemas or live values. */
export function identity(definition: Pick<DefinitionType, 'kind' | 'id' | 'version'>): IdentityType {
	return IdentitySchema.parse({ kind: definition.kind, id: definition.id, version: definition.version });
}
/** Stable composite used only for exact catalog matching. */
export function address(definition: IdentityType): string {
	return JSON.stringify([definition.kind, definition.id, definition.version]);
}
