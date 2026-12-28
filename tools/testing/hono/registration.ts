/**
 * Lexical indexing of Hono test registrations: suites, tests, `each` tables, assertions and shared hooks, read from
 * the TypeScript AST without running any callback.
 *
 * @module
 */
import ts from 'typescript';
import type { RegistrationType, SpanType } from './types.ts';

/** Lexical indexing deliberately avoids executing test registration expressions. */
export function indexSource(path: string, text: string): readonly RegistrationType[] {
	const source = ts.createSourceFile(
		path,
		text,
		ts.ScriptTarget.Latest,
		true,
		path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
	);
	const registrations: RegistrationType[] = [];
	const span = (node: ts.Node, includeText = true): SpanType => ({
		start: node.getStart(source),
		end: node.getEnd(),
		line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
		endLine: source.getLineAndCharacterOfPosition(node.getEnd()).line + 1,
		text: includeText ? node.getText(source) : '',
	});
	const visit = (node: ts.Node, ancestors: readonly string[], dynamic: readonly SpanType[]): void => {
		const registration = ts.isCallExpression(node) ? registrationCall(node) : undefined;
		if (ts.isCallExpression(node) && registration !== undefined) {
			const id = `${path}:${span(node).line}:${
				source.getLineAndCharacterOfPosition(node.getStart(source)).character + 1
			}`;
			const title = node.arguments[0];
			const callback = node.arguments.find((argument) =>
				ts.isArrowFunction(argument) || ts.isFunctionExpression(argument)
			);
			const body = callback?.body;
			const assertions: SpanType[] = [];
			const inputs: SpanType[] = [];
			const inspect = (child: ts.Node): void => {
				if (ts.isCallExpression(child) && registrationCall(child) !== undefined) return;
				if (ts.isCallExpression(child)) {
					const name = callName(child.expression);
					if (assertion(child)) assertions.push(span(child));
					if (
						/\.(request|fetch|match|add|parseBody|json|text|formData|arrayBuffer|query|queries|param|header|cookie)$/
							.test(name)
					) {
						inputs.push(span(child));
					}
				}
				if (
					ts.isNewExpression(child) &&
					['Request', 'Response', 'Headers', 'FormData', 'URL', 'ReadableStream'].includes(callName(child.expression))
				) {
					inputs.push(span(child));
				}
				ts.forEachChild(child, inspect);
			};
			if (body) inspect(body);
			let titleKind: RegistrationType['titleKind'] = 'computed';
			if (title === undefined) titleKind = 'missing';
			else if (ts.isStringLiteral(title) || ts.isNoSubstitutionTemplateLiteral(title)) titleKind = 'literal';
			const entry: RegistrationType = {
				id,
				kind: registration.root === 'describe' ? 'suite' : 'test',
				callee: node.expression.getText(source),
				title: title ? span(title) : null,
				titleKind,
				site: span(node, false),
				body: body ? span(body, registration.root !== 'describe') : null,
				ancestors,
				dynamicContexts: dynamic,
				each: registration.each.map((node) => span(node)),
				assertions,
				inputs,
			};
			registrations.push(entry);
			const nested = entry.kind === 'suite' ? [...ancestors, id] : ancestors;
			// Do not count each(...) factories as additional registrations.
			for (const argument of node.arguments) visit(argument, nested, dynamic);
			return;
		}
		const looping = ts.isForStatement(node) || ts.isForOfStatement(node) || ts.isForInStatement(node) ||
			ts.isWhileStatement(node) || ts.isDoStatement(node) ||
			(ts.isCallExpression(node) && /\.(forEach|map)$/.test(callName(node.expression)));
		const conditional = ts.isIfStatement(node) || ts.isConditionalExpression(node);
		const dynamicScope = looping || conditional;
		const contexts = dynamicScope ? [...dynamic, span(node, false)] : dynamic;
		ts.forEachChild(node, (child) => visit(child, ancestors, contexts));
	};
	visit(source, [], []);
	return registrations;
}

/** Unwrap each factories and tagged tables without evaluating or expanding them. */
export function registrationCall(
	call: ts.CallExpression,
): Readonly<{ root: string; each: readonly ts.Node[] }> | undefined {
	let expression: ts.Expression = call.expression;
	const each: ts.Node[] = [];
	while (ts.isCallExpression(expression) || ts.isTaggedTemplateExpression(expression)) {
		if (ts.isCallExpression(expression)) {
			if (/\.each$/.test(callName(expression.expression))) each.push(...expression.arguments);
			expression = expression.expression;
		} else {
			if (/\.each$/.test(callName(expression.tag))) each.push(expression.template);
			expression = expression.tag;
		}
	}
	const name = callName(expression);
	const root = /^(describe|it|test)(?:\.|$)/.exec(name)?.[1] ?? (name === 'Deno.test' ? 'test' : undefined);
	if (root === undefined || /\.(each|extend)$/.test(name) && each.length === 0) return undefined;
	// Root test calls need a title or callback. Generic type-oriented helpers are not registrations.
	return { root, each };
}

/** Name chains are syntax labels, never a claim that the referenced binding was executed. */
export function callName(expression: ts.Expression): string {
	if (ts.isIdentifier(expression)) return expression.text;
	if (ts.isPropertyAccessExpression(expression)) return `${callName(expression.expression)}.${expression.name.text}`;
	if (ts.isCallExpression(expression)) return callName(expression.expression);
	if (ts.isElementAccessExpression(expression)) return `${callName(expression.expression)}.[computed]`;
	return '';
}

/** Match terminal expect matchers and explicit assertions, not the expect factory itself. */
export function assertion(call: ts.CallExpression): boolean {
	const name = callName(call.expression);
	return /^(expect|expectTypeOf)\./.test(name) && !/\.(extend|assertions|hasAssertions)$/.test(name) ||
		/^(assert|assert[A-Z]\w*)$/.test(name);
}

/** Shared hooks and router factories affect many tests; retain their bodies without attributing one execution per call site. */
export function sharedSource(
	path: string,
	text: string,
): Readonly<{ hooks: readonly SpanType[]; factories: readonly SpanType[] }> {
	const source = ts.createSourceFile(
		path,
		text,
		ts.ScriptTarget.Latest,
		true,
		path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
	);
	const hooks: SpanType[] = [];
	const factories: SpanType[] = [];
	const visit = (node: ts.Node): void => {
		if (ts.isCallExpression(node)) {
			const name = callName(node.expression);
			let destination;
			if (/^(beforeEach|afterEach|beforeAll|afterAll)$/.test(name)) destination = hooks;
			else if (name === 'runTest') destination = factories;
			if (destination) {
				destination.push({
					start: node.getStart(source),
					end: node.getEnd(),
					line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
					endLine: source.getLineAndCharacterOfPosition(node.getEnd()).line + 1,
					text: node.getText(source),
				});
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(source);
	return { hooks, factories };
}
