# `@okikio/format/css`

Read what a stylesheet references and uses without a browser. The module parses CSS with
[CSSTree](https://github.com/csstree/csstree) and walks the result.

From a prepared checkout, save the example as `example.ts` in the repository root and run
`mise exec -- deno run example.ts`. See the [checkout prerequisites](../../../README.md#work-on-the-repository).

```ts runnable=example.ts
import * as css from '@okikio/format/css';

const parsed = css.parse(`
@import "theme.css";
@font-face { font-family: Brand; src: url(brand.woff2); }
.hero { background-image: url(hero.webp); --accent: red; }
@media (prefers-reduced-motion: reduce) { a:focus-visible { outline: 2px solid; } }
`);
console.log(
  css.resources(parsed).map((reference) =>
    `${reference.kind} ${reference.url}`
  ),
);
console.log(
  css.customProperties(parsed),
  css.mediaFeatures(parsed),
  css.pseudoClasses(parsed),
);
```

```text output
[ "import theme.css", "font brand.woff2", "image hero.webp" ]
[ "--accent" ] [ "prefers-reduced-motion" ] [ "focus-visible" ]
```

`resources()` classifies each URL as `import`, `font` (inside `@font-face`), `image` (image-bearing properties such
as `background-image` or `cursor`) or `other`. References are listed in source order. When the same URL and context
appear again, the first reference supplies the location. For example, if `@import "theme.css"` comes before
`@import url(theme.css)`, the location points to the quoted target. Import conditions such as `supports()`
only qualify the stylesheet target. The module never fetches a URL.

`parse()` keeps recoverable syntax errors in `problems` and returns the rest of the stylesheet, because real CSS often
contains vendor syntax or a broken declaration. Pass `context` to parse a fragment, such as `'declarationList'` for a
`style` attribute. `parseResources(source, options)` is `resources(parse(source, options))`.
