/** Expose the resources that Mise installed alongside their owning skills. @module */
import { lstat, mkdir, readlink, stat, symlink } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const agents = fileURLToPath(new URL('../../.agents/', import.meta.url));
const shared = 'skills/plan-changes/references/shared';
const resources = [
	{ path: 'guides', target: shared + '/guides', type: 'dir' },
	{ path: 'references', target: shared + '/references', type: 'dir' },
	{ path: 'handbook', target: shared + '/handbook', type: 'dir' },
	{ path: 'lint', target: '../lint', type: 'dir' },
	{ path: 'playbooks/playbook.md', target: '../handbook/playbook.md', type: 'file' },
	{ path: 'playbooks/procedures', target: '../handbook/procedures', type: 'dir' },
] as const;

for (const resource of resources) {
	const path = resolve(agents, resource.path);
	const parent = dirname(path);
	const target = await stat(resolve(parent, resource.target));
	if (resource.type === 'dir' ? !target.isDirectory() : !target.isFile()) {
		throw new TypeError(`Expected ${resource.target} to be a ${resource.type}.`);
	}
	await mkdir(parent, { recursive: true });
	const existing = await lstat(path).catch((error: NodeJS.ErrnoException) => {
		if (error.code !== 'ENOENT') throw error;
	});
	if (!existing) {
		await symlink(resource.target, path, resource.type);
		continue;
	}
	if (!existing.isSymbolicLink() || await readlink(path) !== resource.target) {
		throw new Error(`Preserve the existing resource at ${path} and resolve its ownership before installing guidance.`);
	}
}
