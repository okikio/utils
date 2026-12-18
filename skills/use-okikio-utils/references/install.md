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

For Node or Bun, add the dependency with your project's package manager. For Deno with JSR, use
`deno add jsr:@okikio/duration` when the intended release is available, then import `@okikio/duration` in source.
Check the registry, version, and runtime requirements of each package.

Use the exported package name or subpath. Repository file names such as `/mod.ts` may be absent from built packages.
Run your project's lint and type checks after changing imports. Resolve missing exports against the installed package.
