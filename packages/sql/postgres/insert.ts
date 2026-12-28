/**
 * `insert`, with `on conflict` and `insert … select`. Its scope is its table and, inside an upsert, `excluded`.
 *
 * @module
 */
import { same } from '../dialect.ts';
import { type FreeOf, type Input, lift, reads } from '../expression.ts';
import { type Fragment, group, identifier, join, keyword, qualified } from '../fragment.ts';
import { brand, type CteType, free, type OwnersOfShape, prefix, type Shape } from '../statement.ts';
import { columnName, type Columns, type Table } from '../table.ts';
import { dialect } from './dialect.ts';
import {
	assignments,
	type ConflictType,
	type InsertRow,
	type InsertSelect,
	onInsert,
	onUpdate,
	type OwnersOfConflict,
	type OwnersOfRow,
	returning,
	type Strict,
	type UpdateRow,
	values,
	where,
	writable,
	Write,
	type WriteState,
} from './write.ts';

interface InsertState<C extends Columns> extends WriteState<C> {
	readonly rows: readonly InsertRow<C>[] | InsertSelect<C>;
	readonly conflict?: ConflictType<C>;
}

/** An `insert` being built. `Used` is what its values read; its scope is its table and `excluded`. */
export class Insert<
	C extends Columns,
	K extends string = string,
	S extends Shape = Record<never, never>,
	Used extends string = never,
> extends Write<S> {
	/** Type-level marker that records what this insert reads. */
	declare readonly [reads]?: Exclude<Used, K | 'excluded'>;
	readonly #state: InsertState<C>;
	/** Create a insert. */
	constructor(state: InsertState<C>) {
		super();
		this.#state = state;
	}
	/** Define named subqueries first, to read them in an `insert … select`. */
	with(...ctes: readonly CteType<unknown>[]): Insert<C, K, S, Used> {
		for (const item of ctes) same(dialect, item.dialect);
		return new Insert({ ...this.#state, with: [...this.#state.with, ...ctes] });
	}
	/** What to do when a row with the same key exists. */
	onConflict<const X extends ConflictType<C>>(conflict: X): Insert<C, K, S, Used | OwnersOfConflict<X>> {
		const filled = conflict.action === 'update'
			? { ...conflict, set: onUpdate(this.#state.table, conflict.set) }
			: conflict;
		return new Insert({ ...this.#state, conflict: filled });
	}
	/** Return values from the inserted rows. */
	returning<const R extends Shape>(shape: R): Insert<C, K, R, Used | OwnersOfShape<R>> {
		return new Insert<C, K, R, Used | OwnersOfShape<R>>({ ...this.#state, returning: shape });
	}
	/** Returned for this insert. */
	protected returned(): Shape | undefined {
		return this.#state.returning;
	}
	/** Names that this statement reads but does not bind. */
	get free(): ReadonlySet<string> {
		const { rows, table, conflict } = this.#state;
		const used: { readonly owners: ReadonlySet<string> }[] = [];
		if (Array.isArray(rows)) {
			for (const row of rows as readonly UpdateRow<C>[]) used.push(...values(table, row).map(([, value]) => value));
		} else used.push({ owners: (rows as InsertSelect<C>).free });
		if (conflict?.action === 'update') {
			used.push(...values(table, conflict.set).map(([, value]) => value), ...(conflict.where ? [conflict.where] : []));
		}
		used.push(...Object.values(this.#state.returning ?? {}));
		return free(used, [table.key, 'excluded']);
	}
	/** The SQL fragment that renders this value. */
	get fragment(): Fragment {
		const { table, rows } = this.#state;
		return join([
			prefix(this.#state.with),
			keyword('insert into '),
			qualified(table.schema, table.name),
			keyword(' '),
			Array.isArray(rows) ? this.#values(rows) : this.#select(rows as InsertSelect<C>),
			this.#conflict(),
			returning(this.#state.returning),
		]);
	}

	#select(rows: InsertSelect<C>): Fragment {
		same(dialect, rows.dialect);
		const names = Object.keys(rows.shape);
		for (const name of names) writable(this.#state.table, name);
		const table = this.#state.table;
		return join([
			group(join(names.map((name) => identifier(columnName(table, name))), ', ')),
			keyword(' '),
			rows.fragment,
		]);
	}

	#values(rows: readonly InsertRow<C>[]): Fragment {
		const table = this.#state.table;
		if (rows.length === 0) throw new TypeError(`An insert into ${table.schema}.${table.name} needs at least one row.`);
		const records = rows as readonly Record<string, unknown>[];
		const names = [...new Set(records.flatMap((row) => Object.keys(row).filter((key) => row[key] !== undefined)))];
		if (names.length === 0) {
			if (records.length === 1) return keyword('default values');
			const name = Object.keys(table.columns)[0];
			// DEFAULT is legal even for an identity/generated column; no caller value bypasses writable().
			// A zero-column table needs one empty selected row per requested insert instead.
			if (name === undefined) return keyword(`select from generate_series(1, ${records.length})`);
			return join([
				group(identifier(columnName(table, name))),
				keyword(' values '),
				join(records.map(() => group(keyword('default'))), ', '),
			]);
		}
		const defs = names.map((name) => writable(table, name));
		const lists = records.map((row) =>
			group(join(
				names.map((name, index) =>
					row[name] === undefined ? keyword('default') : lift(row[name] as Input<unknown>, defs[index]!.type).fragment
				),
				', ',
			))
		);
		return join([
			group(join(names.map((name) => identifier(columnName(table, name))), ', ')),
			keyword(' values '),
			join(lists, ', '),
		]);
	}

	#conflict(): Fragment {
		const conflict = this.#state.conflict;
		if (!conflict) return [];
		const target = conflict.target?.length
			? join([keyword(' '), group(join(conflict.target.map((item) => identifier(item.name)), ', '))])
			: [];
		if (conflict.action === 'nothing') return join([keyword(' on conflict'), target, keyword(' do nothing')]);
		return join([
			keyword(' on conflict'),
			target,
			keyword(' do update set '),
			assignments(values(this.#state.table, conflict.set), this.#state.table),
			where(conflict.where ? [conflict.where] : []),
		]);
	}
}

/**
 * Start an insert of one or more rows, or of the rows a select returns.
 *
 * For `insert … select`, name each selected value after the column it fills.
 */
export function insert<C extends Columns, K extends string, const V extends InsertRow<C> | readonly InsertRow<C>[]>(
	table: Table<C, K>,
	rows: V & Strict<V, C>,
): Insert<C, K, Record<never, never>, OwnersOfRow<V>>;
/** Start an insert of the rows that a select returns. Name each selected value after the column it fills. */
export function insert<C extends Columns, K extends string, Q extends InsertSelect<C>>(
	table: Table<C, K>,
	rows: Q,
): Insert<C, K, Record<never, never>, FreeOf<Q>>;
/** Construct an INSERT statement for the target table and input rows. */
export function insert<C extends Columns>(
	table: Table<C>,
	rows: InsertRow<C> | readonly InsertRow<C>[] | InsertSelect<C>,
): Insert<C> {
	same(dialect, table.dialect);
	let list: readonly InsertRow<C>[] | InsertSelect<C>;
	if (Array.isArray(rows)) list = rows.map((row) => onInsert(table, row));
	else if (brand in (rows as object)) list = rows as InsertSelect<C>;
	else list = [onInsert(table, rows as InsertRow<C>)];
	return new Insert({ table, rows: list, with: [], where: [] });
}
