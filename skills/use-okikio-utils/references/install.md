# Install a package and use its public entrypoints

Start with the [Utils package map](https://github.com/okikio/utils/blob/main/docs/01-packages.md). Use a focused
package for one capability or the umbrella `@okikio/utils` for the suite. Check the installed release's export map
before using an example from the repository.

| Need | Example import |
| --- | --- |
| Fixed durations | `import { sec } from '@okikio/duration'` |
| CSV | `import * as csv from '@okikio/format/csv'` |
| The same CSV API through the umbrella | `import * as csv from '@okikio/utils/format/csv'` |
| Cancellation and cleanup | `import * as context from '@okikio/context'` |

For Node or Bun, check the package's runtime requirements before installing. With npm, add
`@jsr:registry=https://npm.jsr.io` to the project's `.npmrc` so npm can fetch the standard-library dependencies.
Then run `npm install @okikio/duration@0.1.0` or choose another package. See the
[packaging guide](https://github.com/okikio/utils/blob/main/docs/maintenance/02-packaging.md#npm-registry-setup)
for the registry mapping and tested artifacts.

For Deno with JSR, check that the package and version are available there. For example, run
`deno add jsr:@okikio/duration@0.1.0` and use `@okikio/duration` in source. Workflow and the Utils umbrella use npm
for the `0.1.0` release.

Use the exported package name or subpath. Repository file names such as `/mod.ts` may be absent from built packages.
Run your project's lint and type checks after changing imports. Resolve missing exports against the installed package.
