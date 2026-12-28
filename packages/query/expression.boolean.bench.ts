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

const widths = [1, 8, 64];
const policies = new Map(widths.map((width) => {
	const every = facts(width, 'and');
	const some = facts(width, 'or');
	const conjunction = and(...every);
	const disjunction = or(...some);
	return [width, { every, some, conjunction, disjunction }] as const;
}));

group('Boolean construction, leaf allocation excluded', () => {
	bench('all: copy child list, $width borrowed facts', function* (state) {
		const { every } = policies.get(state.get('width'))!;
		yield () => do_not_optimize(all(...every));
	}).args('width', widths);
	bench('and: exact all alias, $width borrowed facts', function* (state) {
		const { every } = policies.get(state.get('width'))!;
		yield () => do_not_optimize(and(...every));
	}).args('width', widths);
	bench('any: copy child list, $width borrowed facts', function* (state) {
		const { some } = policies.get(state.get('width'))!;
		yield () => do_not_optimize(any(...some));
	}).args('width', widths);
	bench('or: exact any alias, $width borrowed facts', function* (state) {
		const { some } = policies.get(state.get('width'))!;
		yield () => do_not_optimize(or(...some));
	}).args('width', widths);
	bench('nor: NOT around OR, $width borrowed facts', function* (state) {
		const { some } = policies.get(state.get('width'))!;
		yield () => do_not_optimize(nor(...some));
	}).args('width', widths);
	bench('nand: NOT around AND, $width borrowed facts', function* (state) {
		const { every } = policies.get(state.get('width'))!;
		yield () => do_not_optimize(nand(...every));
	}).args('width', widths);
});

group('Boolean inspection only, authored trees reused', () => {
	bench('AND shape, cycles and budgets, $width facts', function* (state) {
		const { conjunction } = policies.get(state.get('width'))!;
		yield () => do_not_optimize(inspect(conjunction, isFact));
	}).args('width', widths);
	bench('OR shape, cycles and budgets, $width facts', function* (state) {
		const { disjunction } = policies.get(state.get('width'))!;
		yield () => do_not_optimize(inspect(disjunction, isFact));
	}).args('width', widths);
});

group('Boolean evaluation, trees reused with preflight', () => {
	bench('AND inspected evaluation, $width comparisons', function* (state) {
		const { conjunction } = policies.get(state.get('width'))!;
		yield () => do_not_optimize(evaluate(conjunction, isFact, matches));
	}).args('width', widths);
	bench('OR inspected evaluation, $width comparisons', function* (state) {
		const { disjunction } = policies.get(state.get('width'))!;
		yield () => do_not_optimize(evaluate(disjunction, isFact, matches));
	}).args('width', widths);
	bench('native every: no tree or structural preflight, $width comparisons', function* (state) {
		const { every } = policies.get(state.get('width'))!;
		yield () => do_not_optimize(every.every(matches));
	}).args('width', widths);
	bench('native some: no tree or structural preflight, $width comparisons', function* (state) {
		const { some } = policies.get(state.get('width'))!;
		yield () => do_not_optimize(some.some(matches));
	}).args('width', widths);
});

const chains = new Map([1, 3, 6].flatMap((depth) => {
	const values = Array.from({ length: depth + 1 }, (_, id) => ({
		kind: 'fact' as const,
		id,
		matched: id % 3 === 1,
	})) as [Fact, ...Fact[]];
	const occurrences = 3 * 2 ** depth - 2;
	return (['xor', 'xnor'] as const).map((exclusive) => {
		const value = chain(values, exclusive);
		const label = `${exclusive.toUpperCase()} depth ${depth}: ${values.length} facts, ${occurrences} expanded visits`;
		return [label, { value, values, exclusive }] as const;
	});
}));
const sizes = [...chains.keys()];

group('left-nested Boolean expressions', () => {
	bench('construction only: borrowed facts, $size', function* (state) {
		const { values, exclusive } = chains.get(state.get('size'))!;
		yield () => do_not_optimize(chain(values, exclusive));
	}).args('size', sizes);
	bench('inspection only: reused expanded tree, $size', function* (state) {
		const { value } = chains.get(state.get('size'))!;
		yield () => do_not_optimize(inspect(value, isFact));
	}).args('size', sizes);
	bench('evaluation and full structural preflight, $size', function* (state) {
		const { value } = chains.get(state.get('size'))!;
		yield () => do_not_optimize(evaluate(value, isFact, matches));
	}).args('size', sizes);
	bench('native fold: no tree or structural preflight, $size', function* (state) {
		const { values, exclusive } = chains.get(state.get('size'))!;
		yield () => do_not_optimize(nativeChain(values, exclusive));
	}).args('size', sizes);
});

await run();
