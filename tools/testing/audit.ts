/** Inspect test registrations without executing test bodies. @module */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import ts from 'typescript';
import type { TestFile } from '#tools/testing/discover.ts';

/** Reject missing registrations and behavior hidden in compiler fixtures. */
export async function audit(root: string, files: readonly TestFile[]): Promise<void> {
	const problems: string[] = [];
	const counts: Record<string, number> = {};
	for (const file of files) {
		counts[file.family] = (counts[file.family] ?? 0) + 1;
		const source = ts.createSourceFile(
			file.path,
			await readFile(join(root, file.path), 'utf8'),
			ts.ScriptTarget.Latest,
			true,
		);
		const functions = new Set<string>();
		const namespaces = new Set<string>();
		const registrations = new Set(['test', 'it', 'describe', 'suite']);
		for (const statement of source.statements) {
			if (
				!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) ||
				statement.moduleSpecifier.text !== 'node:test' || statement.importClause?.isTypeOnly
			) continue;
			const clause = statement.importClause;
			if (clause?.name) functions.add(clause.name.text);
			const bindings = clause?.namedBindings;
			if (bindings && ts.isNamespaceImport(bindings)) {
				namespaces.add(bindings.name.text);
			} else if (bindings && ts.isNamedImports(bindings)) {
				for (const binding of bindings.elements) {
					if (!binding.isTypeOnly && registrations.has(binding.propertyName?.text ?? binding.name.text)) {
						functions.add(binding.name.text);
					}
				}
			}
		}
		const registration = (node: ts.Expression): boolean => {
			if (ts.isIdentifier(node)) return functions.has(node.text);
			if (!ts.isPropertyAccessExpression(node)) return false;
			if (ts.isIdentifier(node.expression)) {
				if (node.expression.text === 'Deno' && node.name.text === 'test') return true;
				if (namespaces.has(node.expression.text) && registrations.has(node.name.text)) return true;
			}
			return ['only', 'skip', 'todo'].includes(node.name.text) && registration(node.expression);
		};
		let runner = false;
		const inspect = (node: ts.Node): void => {
			if (ts.isCallExpression(node) && registration(node.expression)) runner = true;
			if (!ts.isTypeNode(node)) ts.forEachChild(node, inspect);
		};
		inspect(source);
		if (file.family === 'types' && runner) {
			problems.push(`${file.path}: runtime tests must not hide in a type-only fixture.`);
		}
		if (file.family !== 'types' && !runner) problems.push(`${file.path}: no native test registration call found.`);
	}
	if (problems.length) {
		throw new AggregateError(problems.map((problem) => new Error(problem)), 'Test ownership is incomplete.');
	}
	console.log(JSON.stringify({ files: files.length, families: counts, status: 'pass' }, null, 2));
}
