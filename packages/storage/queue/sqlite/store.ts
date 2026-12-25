/**
 * Every SQL statement of the SQLite queue.
 *
 * One statement makes one complete change. SQLite runs a statement as a whole or not at all, and holds the write lock
 * for all of it. So the queue needs no transaction, and other work on the same connection cannot get in between.
 *
 * @module
 */
import { StaleClaimError } from '@okikio/scheduler/queue';
import type { QueuePruneResult, QueueStateType } from '@okikio/scheduler/queue';
import { type Database, type Parameter, settle } from './database.ts';

/** One saved item. Times are milliseconds since 1970, and payloads are JSON text. */
export interface Row {
	readonly sequence: number;
	readonly id: string;
	readonly input: string;
	readonly redriven_from: string | null;
	readonly priority: number;
	readonly state: QueueStateType;
	readonly available: number;
	readonly attempt: number;
	readonly claim: string | null;
	readonly owner: string | null;
	readonly claimed: number | null;
	readonly expires: number | null;
	readonly output: string | null;
	readonly failure: string | null;
	readonly cancellation: string | null;
}

/** The fields that identify a claim. */
export interface ClaimReference {
	readonly id: string;
	readonly itemId: string;
	readonly owner: string;
}

/** Limits that every view of a namespace must share. */
export interface Policy {
	readonly contract: string;
	readonly capacity: number;
	readonly retained: number;
	readonly ttl: number;
}

/** How a live claim ends. */
export type Ending =
	| { readonly state: 'completed'; readonly output: string }
	| { readonly state: 'failed'; readonly failure: string };

/** Stops the wait for a lock. A statement that already started is not stopped. */
type Signal = AbortSignal | undefined;

/**
 * SQLite's clock, in milliseconds. SQLite reads it once for each statement, after it has the write lock. So the wait
 * for the lock also counts against a lease.
 */
const now = "(CAST(strftime('%s', 'now') AS INTEGER) * 1000 + CAST(substr(strftime('%f', 'now'), 4, 3) AS INTEGER))";

/** Clears the claim fields when an item leaves `claimed`. */
const released = 'claim = NULL, owner = NULL, claimed = NULL, expires = NULL';

/** An item that still counts against the capacity. This text must match the index `utils_queue_active`. */
const active = "state IN ('queued', 'claimed')";

/** An item that a worker can claim now: it is queued and due, or its claim expired. */
const claimable = `((state = 'queued' AND available <= ${now}) OR (state = 'claimed' AND expires <= ${now}))`;

/** The exact live claim. Bind {@link liveValues}. */
const live = `namespace = ? AND id = ? AND claim = ? AND owner = ? AND state = 'claimed' AND expires > ${now}`;

/** Room for one more item. Bind the namespace and the capacity. */
const room = `(SELECT count(*) FROM utils_queue_items WHERE namespace = ? AND ${active}) < ?`;

/** The statements of one namespace, on one borrowed connection. */
export type Store = ReturnType<typeof open>;

/** Return the statements for `namespace`. It prepares and reads nothing. */
export function open(database: Database, namespace: string) {
	/** Send one statement and return its rows. */
	const all = async <Value>(signal: Signal, sql: string, ...values: Parameter[]) =>
		await settle(signal, () => database.prepare(sql).all(...values)) as Value[];
	/** Send one statement and return its first row. */
	const one = async <Value>(signal: Signal, sql: string, ...values: Parameter[]) =>
		(await all<Value>(signal, sql, ...values))[0];

	/** Values for {@link live}. */
	const liveValues = (claim: ClaimReference) => [namespace, claim.itemId, claim.id, claim.owner] as const;

	/** Change the live claim. No row means that the caller no longer holds it. */
	const fenced = async <Value>(
		signal: Signal,
		claim: ClaimReference,
		change: string,
		...values: Parameter[]
	): Promise<Value> => {
		const row = await one<Value>(
			signal,
			`UPDATE utils_queue_items SET ${change} WHERE ${live} RETURNING *`,
			...values,
			...liveValues(claim),
		);
		if (row === undefined) throw new StaleClaimError(claim.itemId, claim.id);
		return row;
	};

	/** One item. */
	const item = (signal: Signal, id: string) =>
		one<Row>(signal, 'SELECT * FROM utils_queue_items WHERE namespace = ? AND id = ?', namespace, id);

	/** The item with a key, and how many items hold capacity. They explain why an item was not added. */
	const admission = async (signal: Signal, key: string | null) =>
		(await one<{ occupied: number; id: string | null; origin: string | null }>(
			signal,
			`
			SELECT (SELECT count(*) FROM utils_queue_items WHERE namespace = ? AND ${active}) AS occupied,
			       (SELECT id FROM utils_queue_items WHERE namespace = ? AND key = ?) AS id,
			       (SELECT redriven_from FROM utils_queue_items WHERE namespace = ? AND key = ?) AS origin
		`,
			namespace,
			namespace,
			key,
			namespace,
			key,
		))!;

	return {
		item,
		admission,

		/** Save the policy when the namespace is new, and return the saved policy. */
		async policy(signal: Signal, value: Policy): Promise<Policy> {
			await settle(signal, () =>
				database.prepare(`
					INSERT INTO utils_queue_policies (namespace, contract, capacity, retained, ttl) VALUES (?, ?, ?, ?, ?)
					ON CONFLICT (namespace) DO NOTHING
				`).run(namespace, value.contract, value.capacity, value.retained, value.ttl));
			return (await one<Policy>(
				signal,
				'SELECT contract, capacity, retained, ttl FROM utils_queue_policies WHERE namespace = ?',
				namespace,
			))!;
		},

		/** Add a queued item. Without `available`, it is due now. Return false when the key exists or there is no room. */
		add: async (
			signal: Signal,
			item: { id: string; key: string | null; input: string; priority: number; available: number | null },
			capacity: number,
		): Promise<boolean> =>
			await one(
				signal,
				`
				INSERT INTO utils_queue_items (namespace, id, key, input, priority, state, available)
				SELECT ?, ?, ?, ?, ?, 'queued', coalesce(?, ${now}) WHERE ${room}
				ON CONFLICT (namespace, key) DO NOTHING RETURNING id
			`,
				namespace,
				item.id,
				item.key,
				item.input,
				item.priority,
				item.available,
				namespace,
				capacity,
			) !== undefined,

		/** Add a copy of a failed or cancelled item. Return false when it is not ended so, or as {@link add} does. */
		redrive: async (
			signal: Signal,
			copy: { id: string; key: string; from: string },
			capacity: number,
		): Promise<boolean> =>
			await one(
				signal,
				`
				INSERT INTO utils_queue_items (namespace, id, key, input, priority, state, available, redriven_from)
				SELECT namespace, ?, ?, input, priority, 'queued', ${now}, id FROM utils_queue_items
				WHERE namespace = ? AND id = ? AND state IN ('failed', 'cancelled') AND ${room}
				ON CONFLICT (namespace, key) DO NOTHING RETURNING id
			`,
				copy.id,
				copy.key,
				namespace,
				copy.from,
				namespace,
				capacity,
			) !== undefined,

		/** Claim up to `limit` items, by priority and then by admission order. Return the claimed rows in that order. */
		async claim(
			signal: Signal,
			options: { ref: string | null; limit: number; owner: string; lease: number },
		): Promise<Row[]> {
			const rows = await all<Row>(
				signal,
				`
				UPDATE utils_queue_items
				SET state = 'claimed', claim = lower(hex(randomblob(16))), owner = ?, claimed = ${now}, expires = ${now} + ?,
				    attempt = attempt + 1
				WHERE sequence IN (
					SELECT sequence FROM utils_queue_items
					WHERE namespace = ? AND ${active} AND ${claimable} ${options.ref === null ? '' : 'AND id = ?'}
					ORDER BY priority DESC, sequence LIMIT ?
				) RETURNING *
			`,
				options.owner,
				options.lease,
				namespace,
				...(options.ref === null ? [] : [options.ref]),
				options.limit,
			);
			// SQLite does not promise an order for returned rows.
			return rows.sort((a, b) => b.priority - a.priority || a.sequence - b.sequence);
		},

		/** Give a claim back as if it never happened. It does nothing when another worker took the item since then. */
		async unclaim(claim: ClaimReference): Promise<void> {
			await settle(undefined, () =>
				database.prepare(`
					UPDATE utils_queue_items SET ${released}, state = 'queued', attempt = attempt - 1
					WHERE namespace = ? AND id = ? AND claim = ?
				`).run(namespace, claim.itemId, claim.id));
		},

		/** Put a live claim back in the queue. */
		retry: (
			signal: Signal,
			claim: ClaimReference,
			options: { available: number | null; delay: number; priority: number | null },
		) =>
			fenced<Row>(
				signal,
				claim,
				`${released}, state = 'queued', available = coalesce(?, ${now} + ?), priority = coalesce(?, priority)`,
				options.available,
				options.delay,
				options.priority,
			),

		/** Extend a live claim from now. */
		renew: (signal: Signal, claim: ClaimReference, lease: number) =>
			fenced<Row>(signal, claim, `expires = ${now} + ?`, lease),

		/** End a live claim as completed or failed. */
		async finish(signal: Signal, claim: ClaimReference, ending: Ending): Promise<void> {
			await fenced(
				signal,
				claim,
				`${released}, state = ?, output = ?, failure = ?, finished = ${now}`,
				ending.state,
				ending.state === 'completed' ? ending.output : null,
				ending.state === 'failed' ? ending.failure : null,
			);
		},

		/** Cancel an active item. With `claim`, only that live claim can cancel it. Return whether it changed. */
		async cancel(signal: Signal, id: string, reason: string | null, claim?: ClaimReference): Promise<boolean> {
			const change = `${released}, state = 'cancelled', cancellation = ?, finished = ${now}`;
			if (claim) {
				await fenced(signal, claim, change, reason);
				return true;
			}
			return await one(
				signal,
				`UPDATE utils_queue_items SET ${change} WHERE namespace = ? AND id = ? AND ${active} RETURNING id`,
				reason,
				namespace,
				id,
			) !== undefined;
		},

		/** Whether a worker can claim an item now. An unknown item gives `undefined`. */
		status: (signal: Signal, id: string) =>
			one<{ state: QueueStateType; claimable: number }>(
				signal,
				`SELECT state, ${claimable} AS claimable FROM utils_queue_items WHERE namespace = ? AND id = ?`,
				namespace,
				id,
			),

		/** Count items by state. An expired claim counts as queued, because a worker can claim it again. */
		stats: async (signal: Signal) =>
			(await one<Record<QueueStateType, number>>(
				signal,
				`
				SELECT count(*) FILTER (WHERE state = 'queued' OR ${claimable}) AS queued,
				       count(*) FILTER (WHERE state = 'claimed' AND expires > ${now}) AS claimed,
				       count(*) FILTER (WHERE state = 'completed') AS completed,
				       count(*) FILTER (WHERE state = 'failed') AS failed,
				       count(*) FILTER (WHERE state = 'cancelled') AS cancelled
				FROM utils_queue_items WHERE namespace = ?
			`,
				namespace,
			))!,

		/** The newest admission number, or 0 when the namespace is empty. */
		last: async (signal: Signal) =>
			(await one<{ last: number }>(
				signal,
				'SELECT coalesce(max(sequence), 0) AS last FROM utils_queue_items WHERE namespace = ?',
				namespace,
			))!.last,

		/** Items after `after` and up to `through`, in admission order. */
		page: (signal: Signal, after: number, through: number, limit: number) =>
			all<Pick<Row, 'id' | 'state' | 'priority' | 'attempt' | 'sequence' | 'redriven_from'>>(
				signal,
				`
				SELECT id, state, priority, attempt, sequence, redriven_from FROM utils_queue_items
				WHERE namespace = ? AND sequence > ? AND sequence <= ? ORDER BY sequence LIMIT ?
			`,
				namespace,
				after,
				through,
				limit,
			),

		/**
		 * Delete up to `limit` ended items, oldest first. An item goes when it is older than the retention time, or when
		 * more than the retained number are newer. Both groups are at the old end of one order, so the larger group holds
		 * the other.
		 */
		async prune(signal: Signal, policy: Pick<Policy, 'retained' | 'ttl'>, limit: number): Promise<QueuePruneResult> {
			const due = `
				(SELECT max(count(*) - ?, count(*) FILTER (WHERE finished <= ${now} - ?), 0)
				 FROM utils_queue_items WHERE namespace = ? AND finished IS NOT NULL)
			`;
			const values = [policy.retained, policy.ttl, namespace];
			const { deletable } = (await one<{ deletable: number }>(signal, `SELECT ${due} AS deletable`, ...values))!;
			if (deletable === 0) return Object.freeze({ deleted: 0, more: false });
			// Count again inside the change: another worker can delete between the two statements.
			const rows = await all(
				signal,
				`
				DELETE FROM utils_queue_items WHERE sequence IN (
					SELECT sequence FROM utils_queue_items WHERE namespace = ? AND finished IS NOT NULL
					ORDER BY finished, sequence LIMIT min(?, ${due})
				) RETURNING sequence
			`,
				namespace,
				limit,
				...values,
			);
			return Object.freeze({ deleted: rows.length, more: deletable > limit });
		},
	};
}
