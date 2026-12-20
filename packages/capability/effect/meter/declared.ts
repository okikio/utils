/** Checked observation metadata stays separate from the measured value and group allocation. @module */
import * as schema from '@okikio/schema';
import * as codec from '@okikio/schema/codec';
import * as instrument from '@okikio/telemetry/instrument';
import { bounded } from '../../attribute/prepare.ts';
import type { AttributeIssue, AttributeUses } from '../../attribute/types.ts';
import type { EffectContext } from '../mod.ts';

const IssueSchema = schema.object({
	code: schema.oneOf(['missing-attribute', 'invalid-attribute', 'unknown-attribute', 'conflicting-attribute']),
	path: schema.tuple([schema.literal('attributes'), schema.string({ maxLength: 65_536 })]),
	message: schema.string({ minLength: 1, maxLength: 128 }),
});

// The effect and archive apply the same structural limits when receiving a reading.
export const attributesSchema = schema.optional(schema.define(bounded));

/** Diagnostics retained at the point of recording. Reading an archive never reruns the checks. */
export const attributeIssuesSchema = schema.optional(schema.array(IssueSchema, { maxLength: 512 }));

/** Add a bounded observation representation for meters that use reusable attribute definitions. */
export function shape(base: schema.Reader<unknown>): codec.Contract {
	// Both meter schema constructors create owned object readers. Extend preserves their value rules and wire policy.
	return codec.identity(schema.extend(base as schema.ObjectReader<schema.Shape, 'reject' | 'preserve'>, {
		attributes: attributesSchema,
		attributeIssues: attributeIssuesSchema,
	}));
}

/** Lists are explicit reusable declarations. Object maps continue to use the older scalar declaration contract. */
export function uses(value: unknown): value is AttributeUses {
	return Array.isArray(value);
}

/** Report issues after acceptance. Losing a warning must not make a committed reading appear rejected. */
export function warn(ctx: EffectContext, id: string, key: string, issues: readonly AttributeIssue[] = []): void {
	const observer = instrument.get(ctx as { readonly instrument?: instrument.Instrument });
	for (const issue of issues) {
		try {
			observer.notice(
				'meter.attribute.issue',
				{ meter: id, key, attribute: issue.path[1], code: issue.code },
				'warning',
			);
		} catch {
			// The recipient has already accepted the reading and the issue is part of that reading.
		}
	}
}
