/**
 * Measure Boolean authoring, structural inspection and evaluation separately.
 *
 * Fixed leaves model repeated evaluation of an already authored policy. Native
 * JavaScript baselines return the same Boolean answer but omit expression shape,
 * cycle and budget preflight. These measurements do not establish a speedup,
 * retained-memory bound, SQL behavior or a performance threshold.
 * @module
 */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import { all, and, any, evaluate, inspect, nand, nor, or, xnor, xor } from './expression.ts';
import type { QueryExpression } from './expression.ts';

/** A policy-owned fact; its stored answer isolates traversal from external I/O and comparison costs. */
type Fact = Readonly<{ kind: 'fact'; id: number; matched: boolean }>;

/** Recognize the complete fixture leaf so malformed nodes cannot be accepted as domain data. */
function isFact(value: unknown): value is Fact {
	return typeof value === 'object' && value !== null && 'kind' in value && value.kind === 'fact' &&
		'id' in value && typeof value.id === 'number' && 'matched' in value && typeof value.matched === 'boolean';
}

/** Read only the fixture answer; no time, mutation or I/O can change a repeated comparison. */
const matches = (fact: Fact): boolean => fact.matched;

/** Require full flat traversal: AND fails last and OR succeeds last, using the same number of facts. */
function facts(width: number, operation: 'and' | 'or'): [Fact, ...Fact[]] {
	return Array.from({ length: width }, (_, id) => ({
		kind: 'fact' as const,
		id,
		matched: operation === 'and' ? id < width - 1 : id === width - 1,
	})) as [Fact, ...Fact[]];
}

/**
 * Build a left-nested binary policy from already allocated leaves.
 * Each exclusive level references its previous subtree twice, so inspection
 * counts 3 * 2^depth - 2 leaf occurrences even though only depth + 1 facts exist.
 */
function chain(values: readonly [Fact, ...Fact[]], exclusive: 'xor' | 'xnor'): QueryExpression<Fact> {
	let result: QueryExpression<Fact> = values[0];
	for (let index = 1; index < values.length; index++) {
		const next = values[index]!;
		result = exclusive === 'xor' ? xor(result, next) : xnor(result, next);
	}
	return result;
}

/** Compare the same left-nested answers without allocating or checking an expression tree. */
function nativeChain(values: readonly [Fact, ...Fact[]], exclusive: 'xor' | 'xnor'): boolean {
	let result = values[0].matched;
	for (let index = 1; index < values.length; index++) {
		const next = values[index]!.matched;
		result = exclusive === 'xor' ? result !== next : result === next;
	}
	return result;
}

for (const width of [1, 8, 64]) {
	const every = facts(width, 'and');
	const some = facts(width, 'or');
	const conjunction = and(...every);
	const disjunction = or(...some);
	group(`Boolean construction: ${width} borrowed facts; leaf allocation excluded`, () => {
		bench('all: copy child list', () => do_not_optimize(all(...every)));
		bench('and: exact all alias', () => do_not_optimize(and(...every)));
		bench('any: copy child list', () => do_not_optimize(any(...some)));
		bench('or: exact any alias', () => do_not_optimize(or(...some)));
		bench('nor: NOT around OR', () => do_not_optimize(nor(...some)));
		bench('nand: NOT around AND', () => do_not_optimize(nand(...every)));
	});

	group(`Boolean inspection only: ${width} facts; authored trees reused`, () => {
		bench('AND shape, cycles and budgets', () => do_not_optimize(inspect(conjunction, isFact)));
		bench('OR shape, cycles and budgets', () => do_not_optimize(inspect(disjunction, isFact)));
	});

	group(`Boolean evaluation: ${width} comparisons; trees reused; preflight included`, () => {
		bench('AND inspected evaluation', () => do_not_optimize(evaluate(conjunction, isFact, matches)));
		bench('OR inspected evaluation', () => do_not_optimize(evaluate(disjunction, isFact, matches)));
		bench('native every: no tree or structural preflight', () => do_not_optimize(every.every(matches)));
		bench('native some: no tree or structural preflight', () => do_not_optimize(some.some(matches)));
	});
}

for (const depth of [1, 3, 6]) {
	const values = Array.from({ length: depth + 1 }, (_, id) => ({
		kind: 'fact' as const,
		id,
		matched: id % 3 === 1,
	})) as [Fact, ...Fact[]];
	for (const exclusive of ['xor', 'xnor'] as const) {
		const value = chain(values, exclusive);
		const occurrences = 3 * 2 ** depth - 2;

		group(`${exclusive.toUpperCase()} depth ${depth}: ${values.length} facts, ${occurrences} expanded visits`, () => {
			bench('construction only: borrowed facts', () => do_not_optimize(chain(values, exclusive)));
			bench('inspection only: reused expanded tree', () => do_not_optimize(inspect(value, isFact)));
			bench('evaluation and full structural preflight', () => do_not_optimize(evaluate(value, isFact, matches)));
			bench('native fold: no tree or structural preflight', () => do_not_optimize(nativeChain(values, exclusive)));
		});
	}
}

await run();
