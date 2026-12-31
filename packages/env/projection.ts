import type {
	EnvironmentIssue,
	EnvironmentManifest,
	EnvironmentManifestField,
	EnvironmentRequirement,
	EnvironmentRequirementReportField,
	EnvironmentVariables,
} from './types.ts';

/**
 * Project a definition into deterministic variable and secret collections.
 *
 * Projection is explicit so the runtime definition can retain concrete schemas
 * without pretending that schemas themselves are deployment manifests.
 */
export function manifest(definition: EnvironmentVariables): EnvironmentManifest {
	const fields = definition.keys.map<EnvironmentManifestField>((key) => ({
		key,
		kind: definition.fields[key]!.kind,
		...definition.fields[key]!.metadata,
	})).toSorted((left, right) => left.key.localeCompare(right.key));

	return {
		version: 1,
		variables: fields.filter((field) => field.kind === 'variable'),
		secrets: fields.filter((field) => field.kind === 'secret'),
	};
}

/**
 * Render a human-editable `.env.example` template from authored metadata.
 *
 * Keys and ordinary examples are copied as text. Supply keys and one-line
 * values already written for your dotenv reader. This formatter does not quote
 * or validate dotenv syntax. Secrets use the literal `<secret>` placeholder;
 * no resolved configuration is read.
 */
export function example(definition: EnvironmentVariables): string {
	const projection = manifest(definition);
	const fields = [...projection.variables, ...projection.secrets]
		.toSorted((left, right) => left.key.localeCompare(right.key));

	return `${
		fields.map((field) => {
			const comments = [
				field.title,
				field.description,
				field.documentationUrl ? `Documentation: ${field.documentationUrl}` : undefined,
			].filter((value): value is string => Boolean(value))
				.flatMap((value) => value.split('\n'))
				.map((line) => `# ${line}`).join('\n');
			const value = field.kind === 'secret' ? '<secret>' : field.example ?? '';
			return `${comments}\n${field.key}=${value}`;
		}).join('\n\n')
	}\n`;
}

/**
 * Combine field metadata with requirements that reference the same field.
 *
 * Both the key and canonical object identity must match. This prevents a
 * requirement from another service from being attached merely because it uses
 * a common key such as `DATABASE_URL`.
 */
export function requirementReport(
	definition: EnvironmentVariables,
	requirements: readonly EnvironmentRequirement[],
): readonly EnvironmentRequirementReportField[] {
	const projection = manifest(definition);
	return [...projection.variables, ...projection.secrets].map((field) => ({
		...field,
		requiredBy: requirements.flatMap((current) =>
			current.fields.flatMap((selected) => {
				if (selected.key !== field.key || definition.fields[field.key] !== selected.field) return [];
				return [{ requirementId: current.id, reason: selected.reason }];
			})
		),
	})).toSorted((left, right) => left.key.localeCompare(right.key));
}

/**
 * Tell an operator what to change, for each problem of a failed parse.
 *
 * A validator only knows the value. For a missing one it says "Expected a string.", which does not help somebody who
 * installs the application for the first time. The definition knows more: what the setting is, and an example. A
 * requirement adds why this program needs it. This puts them together, one paragraph for each variable.
 *
 *     CLICKHOUSE_PASSWORD has no value. It is needed because CLICKHOUSE_URL has a value.
 *       Password of the ClickHouse user.              <- description of the field
 *       The Event list signs in to ClickHouse.        <- reason of the requirement
 *
 * It never prints a value that somebody supplied.
 *
 * @param definition The settings that were read: the result of `define()`, `compose()`, `optional()` or `group()`.
 * @param issues The problems, from a failed `safeParse()` or from `EnvironmentError.issues`.
 * @param requirements Reasons to add, from `requirement()`. A reason appears only for the same field.
 *
 * @example
 * ```ts
 * import * as env from '@okikio/env';
 * import * as schema from '@okikio/schema';
 *
 * const Settings = env.define({
 * 	DATABASE_URL: env.secret(schema.string({ minLength: 1 }), {
 * 		description: 'Address of the PostgreSQL database, with its user and password.',
 * 	}),
 * });
 *
 * const result = Settings.safeParseSync({});
 * if (!result.success) console.error(env.help(Settings, result.issues));
 * // DATABASE_URL has no value.
 * //   Address of the PostgreSQL database, with its user and password.
 * ```
 */
export function help(
	definition: EnvironmentVariables,
	issues: readonly EnvironmentIssue[],
	requirements: readonly EnvironmentRequirement[] = [],
): string {
	const fields = new Map(requirementReport(definition, requirements).map((field) => [field.key, field]));
	return issues.map((issue) => {
		const { key, message, neededBy } = issue;
		const cause = neededBy === undefined ? '' : ` It is needed because ${neededBy} has a value.`;
		const problem = issue.source === 'missing' ? `${key} has no value.${cause}` : `${key}: ${message}`;

		const field = fields.get(key);
		const lines = [
			field?.description,
			field?.example === undefined ? undefined : `Example: ${field.example}`,
			...(field?.requiredBy.map(({ reason }) => reason) ?? []),
			field?.documentationUrl === undefined ? undefined : `More: ${field.documentationUrl}`,
		].filter((line): line is string => line !== undefined);
		return [problem, ...lines.map((line) => `  ${line}`)].join('\n');
	}).join('\n\n');
}
