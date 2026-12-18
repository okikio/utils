// Keep package entrypoint checks identical in Deno and Oxlint.
const sourceImport = /^@okikio\/(?:context|duration|format|storage|utils|workflow)\/.+\.[cm]?[jt]sx?$/;

/** Reject literal imports of implementation files from the supported Utils packages. */
export const rules = {
	'public-imports': {
		meta: { fixable: 'code' },
		create(context) {
			function check({ source }) {
				if (typeof source?.value === 'string' && sourceImport.test(source.value)) {
					context.report({
						node: source,
						// Both release manifests expose this exact module. Never guess from a suffix.
						...(source.value === '@okikio/format/csv/mod.ts'
							? {
								fix: (fixer) => fixer.replaceText(source, "'@okikio/format/csv'"),
							}
							: {}),
						message: 'Use a public Utils package entrypoint from the installed release instead of a source filename.',
					});
				}
			}

			return {
				ImportDeclaration: check,
				ExportNamedDeclaration: check,
				ExportAllDeclaration: check,
				ImportExpression: check,
			};
		},
	},
};
