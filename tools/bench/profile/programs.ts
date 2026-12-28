import { createHash } from 'node:crypto';
import { parseSync } from 'oxc-parser';
import type { Node } from 'oxc-parser';

/** Literal benchmark program and its source range; hashes cover the actual eval bytes. */
type ProgramType = {
	arguments: string[];
	program: string;
	sourceStart: number;
	sourceEnd: number;
	programHash?: string;
};
/** Hash the exact child program bytes for the profile receipt. */
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

/** Read actual literal command inputs; comments, spacing and source quote styles are immaterial. */
function evalPrograms(source: string): Record<string, ProgramType> {
	const parsed = parseSync('hosts.bench.ts', source);
	if (parsed.errors.length > 0) throw new SyntaxError(parsed.errors.map((error) => error.message).join('\n'));
	const namespace = new Set(), direct = new Set();
	for (const statement of parsed.program.body) {
		if (statement.type !== 'ImportDeclaration' || statement.source.value !== '@okikio/worker/process') continue;
		for (const specifier of statement.specifiers) {
			if (specifier.type === 'ImportNamespaceSpecifier') namespace.add(specifier.local.name);
			if (
				specifier.type === 'ImportSpecifier' && specifier.imported.type === 'Identifier' &&
				specifier.imported.name === 'exec'
			) direct.add(specifier.local.name);
		}
	}
	const found: Record<'utils' | 'raw', ProgramType[]> = { utils: [], raw: [] };
	const propertyName = (node: Node | undefined) => {
		if (node?.type === 'Identifier') return node.name;
		if (node?.type === 'Literal') return node.value;
		return undefined;
	};
	function visit(input: unknown): void {
		if (typeof input !== 'object' || input === null || !('type' in input)) return;
		const node = input as Node;
		const callee = 'callee' in node ? node.callee : undefined;
		const owned = node.type === 'CallExpression' && (
			(callee?.type === 'Identifier' && direct.has(callee.name)) ||
			(callee?.type === 'MemberExpression' && callee.object.type === 'Identifier' &&
				namespace.has(callee.object.name) &&
				propertyName(callee.property) === 'exec')
		);
		const raw = node.type === 'NewExpression' && callee?.type === 'MemberExpression' &&
			callee.object?.type === 'Identifier' && callee.object.name === 'Deno' &&
			propertyName(callee.property) === 'Command';
		if ((node.type === 'CallExpression' || node.type === 'NewExpression') && (owned || raw)) {
			const options = node.arguments[owned ? 2 : 1];
			const field = options?.type === 'ObjectExpression'
				? options.properties.find((property) =>
					property.type === 'Property' && propertyName(property.key) === (owned ? 'arguments' : 'args')
				)
				: undefined;
			const expression = field?.type === 'Property' ? field.value : undefined;
			if (
				expression?.type !== 'ArrayExpression' ||
				expression.elements.some((element) => element?.type !== 'Literal' || typeof element.value !== 'string')
			) {
				throw new Error('Host child arguments must be discoverable string array literals.');
			}
			const values = expression.elements.map((element) => {
				if (element?.type !== 'Literal' || typeof element.value !== 'string') {
					throw new Error('Nonliteral child argument.');
				}
				return element.value;
			});
			if (values.length !== 2 || values[0] !== 'eval' || values[1]!.trim().length === 0) {
				throw new Error(
					'Host child must provide one literal eval program; other invocation forms need an explicit diagnostic adapter.',
				);
			}
			found[owned ? 'utils' : 'raw'].push({
				arguments: values,
				program: values[1]!,
				sourceStart: node.start,
				sourceEnd: node.end,
			});
		}
		for (const value of Object.values(node)) {
			if (Array.isArray(value)) { for (const child of value) visit(child); }
			else if (value !== null && typeof value === 'object') visit(value);
		}
	}
	visit(parsed.program);
	if (found.utils.length !== 1 || found.raw.length !== 1) {
		throw new Error('Expected exactly one process.exec and one Deno.Command eval child.');
	}
	return Object.fromEntries(
		Object.entries(found).map(([variant, [entry]]) => [variant, { ...entry!, programHash: hash(entry!.program) }]),
	);
}
export { evalPrograms, hash };
