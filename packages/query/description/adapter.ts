/** Compare a definition's complete query semantics with an adapter's declared capabilities. @module */
import type { QueryFields, QueryOperatorName, QueryPolicy } from '../types.ts';
import { structuredValues } from './semantics.ts';
import { enabledPaginationModes } from '../pagination/definition.ts';

import type { QueryExpressionKind } from '../expression.ts';

/** Query semantics required by a provider adapter. */
export interface QueryRequirements {
	/** Whether admitted operands can contain arrays or records. */
	readonly structuredValues: boolean;
	/** Whether fields declare explicit own-property paths. */
	readonly paths: boolean;
	/** Filter operations that this definition requires or the provider can honor. */
	readonly operators: readonly QueryOperatorName[];
	/** Enabled Boolean composition; omission at a provider boundary means conjunction only. */
	readonly expressions: readonly QueryExpressionKind[];
	/** Enabled static modes or one validated request window; mixed client modes are rejected. */
	readonly pagination: readonly ('cursor' | 'offset')[];
	/** Supported simple and resource-keyed sparse projection forms. */
	readonly fieldSelection: readonly ('simple' | 'resource')[];
	/** Maximum complete order length, including an appended stable cursor tiebreaker. */
	readonly maximumSorts: number;
	/** Public field that makes cursor traversal deterministic for equal earlier sorts. */
	readonly stableTiebreaker?: string;
}

/** Capabilities truthfully supported by one provider adapter. */
export interface QueryAdapterCapabilities {
	/** Omission means scalar operands only. */
	readonly structuredValues?: boolean;
	/** Omission means no implicit execution of explicit field paths. */
	readonly paths?: boolean;
	/** Filter operations that this definition requires or the provider can honor. */
	readonly operators: 'all' | readonly QueryOperatorName[];
	/** Omission means conjunction only for existing flat-filter adapters. */
	readonly expressions?: readonly QueryExpressionKind[];
	/** Enabled static modes or one validated request window; mixed client modes are rejected. */
	readonly pagination: readonly ('cursor' | 'offset')[];
	/** Supported simple and resource-keyed sparse projection forms. */
	readonly fieldSelection: readonly ('simple' | 'resource')[];
	/** Maximum complete order length the adapter can execute, including a stable cursor tiebreaker. */
	readonly maximumSorts?: number;
}

/** One provider capability mismatch. */
export interface QueryAdapterIssue {
	/** Stable machine-readable reason for a rejected query or provider capability. */
	readonly code:
		| 'unsupported-operator'
		| 'unsupported-path'
		| 'unsupported-structured-values'
		| 'unsupported-collection'
		| 'unsupported-unknown'
		| 'unsupported-expression'
		| 'unsupported-pagination'
		| 'unsupported-field-selection'
		| 'sort-limit';
	/** Explanation for a capability mismatch; callers should branch on the stable code. */
	readonly message: string;
}

/** Provider capability validation result. */
export type QueryAdapterValidationResult =
	| Readonly<{ readonly valid: true; readonly requirements: QueryRequirements }>
	| Readonly<
		{ readonly valid: false; readonly requirements: QueryRequirements; readonly issues: readonly QueryAdapterIssue[] }
	>;

/** Describe provider capabilities required to execute a query definition faithfully. */
export function requirements<Fields extends QueryFields>(definition: QueryPolicy<Fields>): QueryRequirements {
	const operators = new Set<QueryOperatorName>();
	for (const values of Object.values(definition.filters)) {
		for (const operator of values ?? []) operators.add(operator.name);
	}
	const stable = definition.order.find((entry) => entry.tiebreaker)?.field;
	// The adapter executes the complete order, including an appended stable field.
	// Count distinct eligible fields so a one-field query does not require capacity
	// for a second sort that no valid request could produce.
	const sortable = new Set([
		...Object.entries(definition.fields).filter(([, field]) => field.sortable).map(([name]) => name),
		...definition.order.map((entry) => entry.field),
	]);
	if (stable !== undefined) sortable.delete(stable);
	return Object.freeze({
		structuredValues: structuredValues(definition.fields, definition.filters),
		paths: Object.values(definition.fields).some((field) => field.path !== undefined),
		operators: Object.freeze([...operators]),
		expressions: definition.expressions,
		pagination: Object.freeze(enabledPaginationModes(definition.pagination)),
		fieldSelection: Object.freeze([
			'simple' as const,
			...(Object.keys(definition.fieldsets).length > 0 ? ['resource' as const] : []),
		]),
		maximumSorts: Math.max(
			definition.order.length,
			Math.min(definition.maximumSorts, sortable.size) + (stable === undefined ? 0 : 1),
		),
		...(stable !== undefined ? { stableTiebreaker: stable } : {}),
	});
}

/** Fail clearly when a provider adapter cannot honor a query definition. */
export function validateAdapter<Fields extends QueryFields>(
	definition: QueryPolicy<Fields>,
	capabilities: QueryAdapterCapabilities,
): QueryAdapterValidationResult {
	const required = requirements(definition);
	const issues: QueryAdapterIssue[] = [];
	if (required.structuredValues && !capabilities.structuredValues) {
		issues.push({
			code: 'unsupported-structured-values',
			message: 'Adapter does not support structured query operands.',
		});
	}
	if (required.paths && !capabilities.paths) {
		issues.push({ code: 'unsupported-path', message: 'Adapter does not support explicit field paths.' });
	}
	const supportedExpressions = new Set(capabilities.expressions ?? ['all']);
	for (const kind of required.expressions) {
		if (!supportedExpressions.has(kind)) {
			issues.push(
				Object.freeze({ code: 'unsupported-expression', message: `Adapter does not support ${kind} expressions.` }),
			);
		}
	}
	if (capabilities.operators !== 'all') {
		const supported = new Set(capabilities.operators);
		for (const operator of required.operators) {
			if (!supported.has(operator)) {
				issues.push(Object.freeze({
					code: 'unsupported-operator',
					message: `Adapter does not support query operator ${operator}.`,
				}));
			}
		}
	}
	const paginationModes = new Set(capabilities.pagination);
	for (const mode of required.pagination) {
		if (!paginationModes.has(mode)) {
			issues.push(Object.freeze({
				code: 'unsupported-pagination',
				message: `Adapter does not support ${mode} pagination.`,
			}));
		}
	}
	const selections = new Set(capabilities.fieldSelection);
	for (const mode of required.fieldSelection) {
		if (!selections.has(mode)) {
			issues.push(Object.freeze({
				code: 'unsupported-field-selection',
				message: `Adapter does not support ${mode} field selection.`,
			}));
		}
	}
	if (capabilities.maximumSorts !== undefined && capabilities.maximumSorts < required.maximumSorts) {
		issues.push(Object.freeze({
			code: 'sort-limit',
			message:
				`Adapter supports at most ${capabilities.maximumSorts} sorts but the query permits ${required.maximumSorts}.`,
		}));
	}
	return issues.length === 0
		? Object.freeze({ valid: true, requirements: required })
		: Object.freeze({ valid: false, requirements: required, issues: Object.freeze(issues) });
}
