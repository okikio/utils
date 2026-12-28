/** An actor records a note through the outbox, and the sink deduplicates it transactionally. */
import * as effects from '@okikio/capability/effect';
import * as schema from '@okikio/schema';
import * as actors from '@okikio/workflow/actors';
import type { Sql } from 'postgres';
import { Counter } from './counter.ts';

/** Effect observed when the counter records a note. */
export const Note = effects.define({ id: 'actors.note.v1', value: schema.number() });
/** Counter actor whose updates emit note effects. */
export const NotedCounter = actors.define({
	...Counter,
	kind: 'noted-counter',
	effects: [Note],
	receive(state, { by }) {
		const total = state + by;
		return {
			state: total,
			reply: total,
			effects: by < 0 ? [actors.effect(Note, total), actors.effect(Note, total)] : [actors.effect(Note, total)],
		};
	},
});

/** Prepare the actor scenario before sending messages. */
export async function prepare(database: Sql) {
	await database`create table if not exists actor_effect_inbox (namespace text, key text, primary key (namespace, key))`;
	await database`create table if not exists actor_effect_notes (namespace text, value integer)`;
}

/** Destination for effects emitted by the actor. */
export function receiver(database: Sql, namespace: string, accepted?: () => Promise<void>) {
	return effects.implement(Note, async (_context, occurrence) => {
		await database.begin(async (transaction) => {
			const inserted = await transaction`insert into actor_effect_inbox values (${namespace}, ${occurrence.key})
				on conflict do nothing returning key`;
			if (inserted.length) await transaction`insert into actor_effect_notes values (${namespace}, ${occurrence.value})`;
		});
		await accepted?.();
	});
}
