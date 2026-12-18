/** Describe the serialized source of CI lane decisions. @module */
import { z } from 'zod';

/** A plan is data: This schema describes the serialized lane decisions and project owners. */
export const PlanSchema = z.strictObject({
	/** Serialization revision consumed by the workflow admission step. */
	version: z.literal(1),
	/** Paths below packages/, including nested owners; an empty list selects the complete graph. */
	projects: z.array(z.string()),
	/** Resource requirements are policy; pnpm separately owns package dependency reachability. */
	lanes: z.strictObject({
		source: z.boolean(),
		runtimes: z.boolean(),
		browser: z.boolean(),
		packages: z.boolean(),
		postgres: z.boolean(),
		containers: z.boolean(),
		interop: z.boolean(),
		benchmark: z.boolean(),
		docs: z.boolean(),
		examples: z.boolean(),
		/** Rust formatting, lints, tests and a reproducible WebAssembly rebuild. */
		rust: z.boolean(),
	}),
});
/** Validated lane decisions and source owners for one exact candidate. */
export type PlanType = z.infer<typeof PlanSchema>;
