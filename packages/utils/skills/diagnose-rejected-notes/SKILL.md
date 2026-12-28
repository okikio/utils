---
name: diagnose-rejected-notes
description: Combine Result and Telemetry from @okikio/utils to return a note rejection and trace its reason without logging user content.
---

# Reject an empty note and record the reason

Use `npm install @okikio/utils` or `deno add jsr:@okikio/utils`. See the [package guide](../use-utils-packages/SKILL.md) for other combinations.

Use Result for an expected rejection the caller must display. Attach the
request identifier to the diagnostic scope so operators can find the event
without recording the submitted content.

```ts runnable
import { fail, ok } from '@okikio/utils/result';
import { create, memory } from '@okikio/utils/telemetry';

const output = memory();
const log = create(output, { fields: { request_id: 'note-1' } });

async function acceptNote(text: string) {
  const note = text.trim();
  if (!note) {
    await log.report({ name: 'note.rejected', level: 'info' });
    return fail('empty-note');
  }
  return ok(note);
}

const rejected = await acceptNote(' ');
if (rejected.ok || output.records[0]?.name !== 'note.rejected') {
  throw new Error('Expected an empty-note rejection and a diagnostic event');
}

const accepted = await acceptNote('  buy milk  ');
if (!accepted.ok || accepted.value !== 'buy milk') {
  throw new Error('Expected a normalized note');
}
```

Save the example as `note.ts` and run `deno run note.ts`. A production app
chooses its own reporter and retention policy. The in-memory reporter here
keeps the example inspectable and requires no external collector.
