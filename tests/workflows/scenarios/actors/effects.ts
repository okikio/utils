/** An actor records a note through the outbox, and the sink deduplicates it transactionally. */
import * as effects from '@okikio/capability/effect';
import * as schema from '@okikio/schema';
import * as actors from '@okikio/workflow/actors';
import type { Sql } from 'postgres';
import { Counter } from './counter.ts';

export const Note = effects.define({ id: 'actors.note.v1', value: schema.number() });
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

export async function prepare(database: Sql) {
	await database`create table if not exists actor_effect_inbox (namespace text, key text, primary key (namespace, key))`;
	await database`create table if not exists actor_effect_notes (namespace text, value integer)`;
}

export function receiver(database: Sql, namespace: string, accepted?: () => Promise<void>) {
	return effects.implement(Note, async (_context, occurrence) => {
		await database.begin(async (tx) => {
			const inserted = await tx`insert into actor_effect_inbox values (${namespace}, ${occurrence.key})
				on conflict do nothing returning key`;
			if (inserted.length) await tx`insert into actor_effect_notes values (${namespace}, ${occurrence.value})`;
		});
		await accepted?.();
	});
}
