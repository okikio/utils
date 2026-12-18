/** Keep portable test source independent of Deno host APIs. @module */
import { classify, isTestPath } from '../tools/testing/family.ts';

const root = decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/(?=[a-z]:\/)/iu, '');

/** Use the same host classification as the runner in both lint engines. */
export const portable = {
	create(context) {
		const filename = context.filename.replaceAll('\\', '/');
		const path = filename.startsWith(root) ? filename.slice(root.length) : filename;
		if (!isTestPath(path) || classify(path).family !== 'portable') return {};
		// The compatibility test deliberately invokes Deno only in its guarded child-host branch.
		if (path === 'tests/compatibility.test.ts') return {};
		return {
			MemberExpression(node) {
				if (node.object.type !== 'Identifier' || node.object.name !== 'Deno') return;
				context.report({
					node,
					message: 'Use a portable API or move the case to a test owned by the Deno host.',
				});
			},
		};
	},
};
