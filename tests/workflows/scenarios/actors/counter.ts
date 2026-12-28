/** The same typed counter runs in the service fixture and its child workers. @module */
import * as schema from '@okikio/schema';
import * as actors from '@okikio/workflow/actors';

/** Actor contract for serialized counter updates. */
export const Counter = actors.define({
	kind: 'counter',
	version: '1',
	state: schema.number({ integer: true }),
	message: schema.object({ by: schema.number({ integer: true }) }),
	reply: schema.number({ integer: true }),
	initial: 0,
	receive(state, message) {
		const total = state + message.by;
		return { state: total, reply: total };
	},
});

/** Count ordinary increments and apply a visible delta when an alarm reaches the head. */
export const AlarmCounter = actors.define({
	...Counter,
	kind: 'alarm-counter',
	message: schema.object({
		by: schema.number({ integer: true }),
		at: schema.optional(schema.number({ integer: true })),
		cancel: schema.optional(schema.boolean()),
	}),
	receive(state, { by, at, cancel }) {
		const total = state + by;
		const update = { state: total, reply: total };
		if (at !== undefined) return { ...update, alarm: { at, message: { by: 1000 } } };
		if (cancel) return { ...update, alarm: null };
		return update;
	},
});
