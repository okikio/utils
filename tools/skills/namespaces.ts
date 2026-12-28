/** Check authored examples against the namespaces exported by workspace packages. @module */
import ts from 'typescript';

/** Resolve local names inside a single fence. Never follow or load imports from documentation. */
function bindings(source: ts.SourceFile): ts.TypeChecker {
	const options = { noLib: true, noResolve: true, types: [] };
	const host = ts.createCompilerHost(options);
	host.getSourceFile = (path) => path === source.fileName ? source : undefined;
	return ts.createProgram([source.fileName], options, host).getTypeChecker();
}

/** Flag package.module.member when module is an exported namespace. Leave
 * ordinary data, instance methods and locally shadowed names alone. */
export function checkNamespaces(
	path: string,
	markdown: string,
	modules: ReadonlyMap<string, ReadonlySet<string>>,
): void {
	const fences = /^```(?:ts|typescript|js|javascript)\b[^\n]*\n([\s\S]*?)^```/gmu;
	// Strip the TSDoc margin without removing lines so diagnostics point to the source.
	const text = path.endsWith('.ts') ? markdown.replace(/^[ \t]*\* ?/gmu, '') : markdown;
	for (const match of text.matchAll(fences)) {
		const body = match[1]!;
		if (!body.includes('@okikio/') || !body.includes('import')) continue;
		const source = ts.createSourceFile('example.ts', body, ts.ScriptTarget.Latest, true);
		let checker: ts.TypeChecker | undefined;
		const imports = new Map<string, ts.NamespaceImport | ts.ImportSpecifier>();
		for (const statement of source.statements) {
			if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
			const binding = statement.importClause?.namedBindings;
			if (!binding) continue;
			const specifier = statement.moduleSpecifier.text.replace(/^(?:jsr|npm):/u, '')
				.replace(/^(@okikio\/[^/@]+)@[^/]+/u, '$1')
				.replace(/^@okikio\/utils\//u, '@okikio/');
			const namespaces = modules.get(specifier);
			if (!namespaces) continue;
			if (ts.isNamespaceImport(binding)) {
				for (const name of namespaces) imports.set(binding.name.text + '.' + name, binding);
				continue;
			}
			for (const item of binding.elements) {
				const original = (item.propertyName ?? item.name).text;
				if (!namespaces.has(original)) continue;
				const target = specifier === '@okikio/all' ? '@okikio/' + original : specifier + '/' + original;
				for (const name of modules.get(target) ?? []) imports.set(item.name.text + '.' + name, item);
			}
		}
		if (!imports.size) continue;
		const visit = (node: ts.Node): void => {
			if (ts.isPropertyAccessExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
				const member = node.expression;
				const binding = imports.get(member.expression.getText(source) + '.' + member.name.text);
				if (binding) {
					checker ??= bindings(source);
					if (checker.getSymbolAtLocation(member.expression)?.declarations?.includes(binding)) {
						const start = text.slice(0, match.index).split('\n').length + 1;
						const line = start + source.getLineAndCharacterOfPosition(node.getStart(source)).line;
						const name = member.name.text;
						throw new Error(
							path + ':' + line + ' Import ' + name + ' directly and use ' + name + '.' + node.name.text +
								' instead of ' + node.getText(source),
						);
					}
				}
			}
			ts.forEachChild(node, visit);
		};
		visit(source);
	}
}
