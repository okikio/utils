/**
 * Read the settings of several parts of an application at once, where some parts can be switched off.
 *
 * @module
 */
import { compose, define } from './definition.ts';
import { EnvironmentError } from './error.ts';
import { isSource, record } from './source.ts';
import type {
	EnvironmentDefinition,
	EnvironmentFields,
	EnvironmentIssue,
	EnvironmentParseResult,
	EnvironmentSource,
	EnvironmentSourceInput,
	InferEnvironmentFields,
} from './types.ts';
import { blank } from './value.ts';

/**
 * Settings that can be read together with others in {@link group}.
 *
 * The result of `define()`, `compose()`, `optional()` and `group()` all have this shape.
 */
export interface EnvironmentSection<Value = unknown> {
	/** Every variable that this section can read, by its external name. */
	readonly fields: EnvironmentFields;
	/** The names of those variables, in the order in which they were declared. */
	readonly keys: readonly string[];
	/** Read and check the settings. Rejects with `EnvironmentError`, which lists every problem. */
	parse(source: EnvironmentSourceInput): Promise<Value>;
	/** The same as `parse`, without waiting. A validator that needs to wait becomes a problem in the list. */
	parseSync(source: EnvironmentSourceInput): Value;
	/** Read and check the settings, and return the problems instead of rejecting. */
	safeParse(source: EnvironmentSourceInput): Promise<EnvironmentParseResult<Value>>;
	/** The same as `safeParse`, without waiting. */
	safeParseSync(source: EnvironmentSourceInput): EnvironmentParseResult<Value>;
}

/** Named sections accepted by {@link group}. */
export type EnvironmentSections = Readonly<Record<string, EnvironmentSection>>;

/** The checked settings of each named section. */
export type InferEnvironmentSections<Sections extends EnvironmentSections> = {
	readonly [Name in keyof Sections]: Sections[Name] extends EnvironmentSection<infer Value> ? Value : never;
};

/** How {@link optional} decides whether its settings are in use. */
export interface OptionalEnvironmentOptions<Key extends string = string> {
	/**
	 * The variable that switches the settings on. The others are read only when this one has a value.
	 *
	 * Name one when a deployment always supplies some of the others, such as a default user name.
	 * Without it, a value in any of the variables switches the settings on.
	 */
	readonly when?: Key;
}

/** A variable that is absent, or that contains only spaces, has no value. @internal */
function hasValue(source: EnvironmentSource, key: string): boolean {
	return blank(source.get(key)) !== undefined;
}

/** Read a record once, so that every check of one parse sees the same values. @internal */
function sourceOf(input: EnvironmentSourceInput): EnvironmentSource {
	if (isSource(input)) return input;
	return record(input);
}

/** Return the checked value, or throw every problem in one error. @internal */
function unwrap<Value>(result: EnvironmentParseResult<Value>): Value {
	if (!result.success) throw new EnvironmentError('Environment validation failed.', result.issues);
	return result.value;
}

/** Say which variable made a missing one necessary. @internal */
function explain(
	result: EnvironmentParseResult<unknown>,
	source: EnvironmentSource,
	trigger: string,
): readonly EnvironmentIssue[] {
	if (result.success) return [];
	return result.issues.map((issue) => {
		if (hasValue(source, issue.key)) return issue;
		return {
			...issue,
			message: `${issue.message} It is needed because ${trigger} has a value.`,
			neededBy: trigger,
		};
	});
}

/**
 * Read a set of settings completely, or not at all.
 *
 * Use this for a part of an application that an operator can leave out, such as email. When none of the variables has
 * a value, the result is `undefined`, and the application can run without that part. When the operator started to fill
 * them in, every variable is checked. An address without its key is then reported at startup, and not when the first
 * message fails.
 *
 *     MAIL_URL   MAIL_KEY     result
 *     --------   --------     ------
 *     -          -            undefined
 *     set        set          { MAIL_URL, MAIL_KEY }
 *     set        -            error: MAIL_KEY is needed because MAIL_URL has a value
 *
 * A value that contains only spaces counts as no value, because deployment tools often pass an empty text for a
 * variable that nobody filled in.
 *
 * @example
 * ```ts
 * import * as env from '@okikio/env';
 * import * as schema from '@okikio/schema';
 *
 * const Mail = env.optional(env.define({
 * 	MAIL_URL: env.variable(schema.string({ minLength: 1 }), { description: 'Address of the mail service.' }),
 * 	MAIL_KEY: env.secret(schema.string({ minLength: 1 }), { description: 'Key that the mail service gave you.' }),
 * }));
 *
 * console.log(Mail.parseSync({})); // undefined
 * console.log(Mail.parseSync({ MAIL_URL: 'https://mail.test', MAIL_KEY: 'k' })?.MAIL_URL); // https://mail.test
 * ```
 */
export function optional<const Fields extends EnvironmentFields>(
	definition: EnvironmentDefinition<Fields>,
	options: OptionalEnvironmentOptions<Extract<keyof Fields, string>> = {},
): EnvironmentSection<InferEnvironmentFields<Fields> | undefined> {
	const { fields, keys } = definition;
	const { when } = options;
	if (when !== undefined && !Object.hasOwn(fields, when)) {
		throw new TypeError(`Optional environment settings cannot depend on ${when}, because they do not declare it.`);
	}
	const switches = when === undefined ? keys : [when];

	type Value = InferEnvironmentFields<Fields> | undefined;
	const off: EnvironmentParseResult<Value> = { success: true, value: undefined };

	const section: EnvironmentSection<Value> = {
		fields,
		keys,
		async parse(input) {
			return unwrap(await section.safeParse(input));
		},
		parseSync(input) {
			return unwrap(section.safeParseSync(input));
		},
		async safeParse(input) {
			const source = sourceOf(input);
			const trigger = switches.find((key) => hasValue(source, key));
			if (trigger === undefined) return off;
			const result = await definition.safeParse(source);
			if (result.success) return result;
			return { success: false, issues: explain(result, source, trigger) };
		},
		safeParseSync(input) {
			const source = sourceOf(input);
			const trigger = switches.find((key) => hasValue(source, key));
			if (trigger === undefined) return off;
			const result = definition.safeParseSync(source);
			if (result.success) return result;
			return { success: false, issues: explain(result, source, trigger) };
		},
	};
	return Object.freeze(section);
}

/** Put the results of all sections under their names, or collect all of their problems. @internal */
function collect<Sections extends EnvironmentSections>(
	results: readonly (readonly [name: string, result: EnvironmentParseResult<unknown>])[],
): EnvironmentParseResult<InferEnvironmentSections<Sections>> {
	// Two sections can share one variable. Its problem is the same in both, so report it once.
	const issues = new Map<string, EnvironmentIssue>();
	const values: [string, unknown][] = [];
	for (const [name, result] of results) {
		if (result.success) values.push([name, result.value]);
		else {
			for (const issue of result.issues) issues.set(JSON.stringify([issue.key, issue.message]), issue);
		}
	}
	if (issues.size > 0) return { success: false, issues: [...issues.values()] };
	return { success: true, value: Object.fromEntries(values) as InferEnvironmentSections<Sections> };
}

/**
 * Read the settings of every part of an application in one step, and keep each part under its own name.
 *
 * `compose()` puts all variables into one flat object. That is right for a small service. Use `group()` when each part
 * should receive only its own settings, or when a part is {@link optional}. All problems of all parts arrive in one
 * error, so an operator can repair them in one go.
 *
 * Two parts can use the same variable when they import the same field. Two different fields with one name are refused
 * here, because one of the two rules would be ignored.
 *
 * @example
 * ```ts
 * import * as env from '@okikio/env';
 * import * as schema from '@okikio/schema';
 *
 * const text = schema.string({ minLength: 1 });
 * const Database = env.define({
 * 	DATABASE_URL: env.secret(text, { description: 'Address of the PostgreSQL database, with its user.' }),
 * });
 * const Mail = env.define({
 * 	MAIL_URL: env.variable(text, { description: 'Address of the mail service.' }),
 * 	MAIL_KEY: env.secret(text, { description: 'Key that the mail service gave you.' }),
 * });
 *
 * const Settings = env.group({ database: Database, mail: env.optional(Mail) });
 *
 * const { database, mail } = Settings.parseSync({ DATABASE_URL: 'postgres://localhost/app' });
 * console.log(database.DATABASE_URL); // postgres://localhost/app
 * console.log(mail); // undefined
 * ```
 */
export function group<const Sections extends EnvironmentSections>(
	sections: Sections,
): EnvironmentSection<InferEnvironmentSections<Sections>> {
	const entries = Object.entries(sections);
	// This refuses two different fields with one name. Each section still reads its values with its own rules.
	const { fields, keys } = compose(...entries.map(([, section]) => define(section.fields)));

	const all: EnvironmentSection<InferEnvironmentSections<Sections>> = {
		fields,
		keys,
		async parse(input) {
			return unwrap(await all.safeParse(input));
		},
		parseSync(input) {
			return unwrap(all.safeParseSync(input));
		},
		async safeParse(input) {
			const source = sourceOf(input);
			const results: [string, EnvironmentParseResult<unknown>][] = [];
			for (const [name, section] of entries) results.push([name, await section.safeParse(source)]);
			return collect<Sections>(results);
		},
		safeParseSync(input) {
			const source = sourceOf(input);
			return collect<Sections>(entries.map(([name, section]) => [name, section.safeParseSync(source)]));
		},
	};
	return Object.freeze(all);
}
