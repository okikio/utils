/** Parameters that change between two local checkpoints of the same claim. @module */
import { type CompiledType, Expr, type SqlType, types } from '@okikio/sql/postgres';

/** One immutable set of inputs per write. Optional columns use SQL NULL. */
export interface Answer {
	readonly path: string;
	readonly fingerprint: string;
	readonly type: string;
	readonly parent?: string;
	readonly branches?: readonly string[];
	readonly outcome: unknown;
	readonly bytes: number;
	readonly remainingBytes: number;
}

/**
 * Remember a column by name, never by position. Adding a parameter to the
 * lease check must not accidentally bind the path to the wrong placeholder.
 */
class Field {
	readonly key: keyof Answer;
	readonly type: SqlType<unknown>;

	constructor(key: keyof Answer, type: SqlType<unknown>) {
		this.key = key;
		this.type = type;
	}
}

/** These columns all travel as text parameters cast to their declared column type. */
export function field<T>(key: keyof Answer, type: SqlType<T>): Expr<T> {
	const slot = new Field(key, type);
	return new Expr([{ kind: 'param', type: 'text', value: slot }], types.text(), true).cast(type);
}

/** Never mutate the compiled plan. A sibling can be writing its own parameters at the same time. */
export function parameters(plan: CompiledType, answer: Answer): readonly unknown[] {
	return plan.values.map((slot) => {
		if (!(slot instanceof Field)) return slot;
		const value = answer[slot.key];
		return value == null ? null : slot.type.encode!(value);
	});
}
