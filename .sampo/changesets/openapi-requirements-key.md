---
'npm/@okikio/server': major
'npm/@okikio/utils': major
---

`service.openapi()` now writes an operation's requirements under the `x-okikio-requirements` extension key. The old
key named another project. Read the new key in tools that consume the generated document:

```ts
const document = await service.openapi(compiled, { title: 'Widgets', version: '1.0.0' });
const requirements = document.paths['/widgets/{widgetId}']?.get?.['x-okikio-requirements'];
```
