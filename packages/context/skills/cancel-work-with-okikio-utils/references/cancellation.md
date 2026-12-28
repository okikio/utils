# Cancel work and release its resources

```ts runnable
import * as context from '@okikio/context';

await using job = context.create({ id: 'invoice-import' });
const controller = new AbortController();
const reason = new Error('caller left');
const observed = context.observe(
  controller.signal,
  new Promise<string>(() => {}),
);
controller.abort(reason);
try {
  await observed;
} catch (error) {
  console.log(error === reason, job.signal.aborted);
}
```

```text output
true false
```

The observer received the exact reason and the job's owner remained active. Cancel or dispose work through the
owner that started it.
