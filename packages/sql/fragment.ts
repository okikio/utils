/**
 * The low-level form every statement compiles to: trusted text pieces, checked names, column references and
 * parameters.
 *
 * Only this package creates text pieces, from fixed keywords. Every name passes an identifier check, and every value a
 * caller supplies becomes a parameter, so no caller value is ever pasted into SQL. A {@link Dialect} decides how names
 * are quoted and how parameters are written. A {@link CompiledType} carries the result in two shapes: numbered text with
 * values for drivers, and template strings with values for clients whose `sql` tag takes a template, such as
 * Postgres.js, Drizzle and Kysely.
 *
 * @module
 */
import type { Dialect } from './dialect.ts';

/** One trusted SQL text piece, created only by this package. */
export interface TextPart {
	/** Discriminant: always `'text'`. */
	readonly kind: 'text';
	/** The text of this text part. */
	readonly text: string;
}

/** A checked name: a schema, table, column, index, function or result name. The dialect quotes it. */
export interface NamePart {
	/** Discriminant: always `'name'`. */
	readonly kind: 'name';
	/** The name of this name part. */
	readonly name: string;
}

/** One parameter value; `type` is the SQL type it is sent as. */
export interface ParamPart {
	/** Discriminant: always `'param'`. */
	readonly kind: 'param';
	/** The value of this param part. */
	readonly value: unknown;
	/** The SQL type of this param part. */
	readonly type: string;
}

/** A column reference. A statement writes it with its owner; DDL writes the bare column name. */
export interface ColumnPart {
	/** Discriminant: always `'column'`. */
	readonly kind: 'column';
	/** Schema and table, or a single alias. */
	readonly owner: readonly string[];
	/** The name of this column part. */
	readonly name: string;
}

/** One part of a SQL fragment: text, a quoted name, a parameter or a column reference. */
export type Part = TextPart | NamePart | ParamPart | ColumnPart;

/** A piece of SQL. Fragments nest by concatenation and never hold caller text. */
export type Fragment = readonly Part[];

/** A compiled statement in both forms a client may need. */
export interface CompiledType {
	/** SQL with numbered placeholders. */
	readonly text: string;
	/** Parameter values, in placeholder order. */
	readonly values: readonly unknown[];
	/** The same statement as template pieces: there is one more piece than there are values. */
	readonly strings: TemplateStringsArray;
}

/** A fixed piece of SQL. Only call this with constant keywords from this package, never with caller input. */
export function keyword(text: string): Fragment {
	return [{ kind: 'text', text }];
}

/** A parameter sent as `type`, for example `text` or `double precision`. */
export function param(value: unknown, type: string): Fragment {
	return [{ kind: 'param', value, type }];
}

/** Concatenate fragments, with an optional fixed separator between them. */
export function join(parts: readonly Fragment[], separator = ''): Fragment {
	const out: Part[] = [];
	parts.forEach((part, index) => {
		if (index > 0 && separator) out.push({ kind: 'text', text: separator });
		// A loop, not `push(...part)`: spreading a large fragment, such as a 5,000-row insert, overflows the stack.
		for (const item of part) out.push(item);
	});
	return out;
}

/** A fragment in parentheses. */
export function group(inner: Fragment): Fragment {
	return join([keyword('('), inner, keyword(')')]);
}

/**
 * Build an expression that names `inner` more than once, evaluating `inner` once. A column reference is repeated as
 * it is. Anything else, such as a parameter, a function call or an aggregate, is computed once in a scalar subquery
 * and named there, so a value is not sent twice and a volatile call does not run twice.
 */
export function once(inner: Fragment, build: (value: Fragment) => Fragment): Fragment {
	const only = inner.length === 1 ? inner[0]! : undefined;
	// A column, or a fixed reference such as `"_okikio_item".v`, costs nothing to repeat.
	if (only?.kind === 'column' || (only?.kind === 'text' && /^[\w".]+$/u.test(only.text))) return build(inner);
	return join([
		keyword('(select '),
		build(keyword('"_okikio_once"."v"')),
		keyword(' from (select '),
		inner,
		keyword(' as "v") as "_okikio_once")'),
	]);
}

const encoder = new TextEncoder();

/**
 * Whether a name can be written quoted, exactly as given. Every name is quoted, so mixed case, spaces and reserved
 * words keep their meaning, as schemas made by Prisma (`"User"."createdAt"`) or plain SQL need. A name may not be
 * empty, hold NUL or a lone surrogate, or pass 63 bytes, the limit past which PostgreSQL silently truncates it.
 * Lowercase `snake_case` stays the advice for new schemas, because it needs no quotes in hand-written SQL.
 */
function nameable(name: string): boolean {
	// Most statements repeat short ASCII column names. Count these directly
	// and only allocate UTF-8 bytes when a code unit can occupy multiple bytes.
	if (name.length === 0 || name.length > 63 || name.includes('\0')) return false;
	if (/^\p{ASCII}+$/u.test(name)) return true;
	return name.isWellFormed() && encoder.encode(name).length <= 63;
}

/** Check a schema, table, column, index or function name. */
export function identifier(name: string): Fragment {
	if (typeof name !== 'string' || !nameable(name)) {
		throw new TypeError(`Invalid SQL identifier: ${JSON.stringify(name)}.`);
	}
	return [{ kind: 'name', name }];
}

/** Check a result column name. The same rules apply; a result name is quoted like any other. */
export function alias(name: string): Fragment {
	if (typeof name !== 'string' || !nameable(name)) {
		throw new TypeError(`Invalid SQL result name: ${JSON.stringify(name)}.`);
	}
	return [{ kind: 'name', name }];
}

/** A reference to a column of a table or alias. */
export function column(owner: readonly string[], name: string): Fragment {
	for (const part of [...owner, name]) identifier(part);
	return [{ kind: 'column', owner: Object.freeze([...owner]), name }];
}

/** Dotted identifiers, such as a schema and table. */
export function qualified(...names: readonly string[]): Fragment {
	return join(names.map(identifier), '.');
}

/** How {@link compile} writes a fragment. */
export interface CompileOptions {
	/** Write values as literals and columns without their table, for DDL. */
	readonly ddl?: boolean;
	/**
	 * Write values as literals but keep each column's owner, for a function body or trigger condition, where `new` and
	 * `old` name the changed row.
	 */
	readonly routine?: boolean;
}

/** Turn a fragment into text, values and template pieces with a dialect's rules. */
export function compile(fragment: Fragment, dialect: Dialect, options: CompileOptions = {}): CompiledType {
	const strings: string[] = [''];
	const values: unknown[] = [];
	let mode: 'routine' | 'ddl' | undefined;
	if (options.routine) mode = 'routine';
	else if (options.ddl) mode = 'ddl';
	let text = '';
	for (const part of fragment) {
		if (part.kind === 'param' && mode === undefined) {
			values.push(part.value);
			const placeholder = dialect.placeholder(values.length, part.type);
			text += placeholder.text;
			strings.push(placeholder.suffix);
			continue;
		}
		if (mode === 'routine' && (part.kind === 'name' || part.kind === 'column')) {
			// A `$` in a name could close the dollar quote around a function body.
			const names = part.kind === 'name' ? [part.name] : [...part.owner, part.name];
			if (names.some((name) => name.includes('$'))) {
				throw new TypeError(`A name in a function body may not hold "$": ${JSON.stringify(names.join('.'))}.`);
			}
		}
		let piece: string;
		if (part.kind === 'text') piece = part.text;
		else if (part.kind === 'name') piece = dialect.quote(part.name);
		else if (part.kind === 'column') {
			// A worker poll can reference the same owner dozens of times.
			// Append its parts directly without building two arrays per column.
			piece = '';
			if (mode !== 'ddl') {
				for (const owner of part.owner) piece += dialect.quote(owner) + '.';
			}
			piece += dialect.quote(part.name);
		} else piece = dialect.literal(part.value, part.type, mode!);
		strings[strings.length - 1] += piece;
		text += piece;
	}
	// Shape it like a real template object, with a non-enumerable `raw`: Bun's SQL rejects an enumerable one.
	if (values.length > dialect.parameters) {
		throw new RangeError(
			`A ${dialect.name} statement may send at most ${dialect.parameters} parameters; this one sends ${values.length}. ` +
				'Split it, such as an insert into several smaller inserts.',
		);
	}
	const template = Object.freeze(Object.defineProperty(strings, 'raw', { value: Object.freeze([...strings]) }));
	return Object.freeze({ text, values: Object.freeze(values), strings: template as TemplateStringsArray });
}
