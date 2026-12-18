# Give cancellation and cleanup an owner

For a download the user can cancel, the caller owns the operation's lifetime. Pass the cancellation signal
to the download and related work. On cancellation, stop admitting new work, wait for in-flight work to settle,
and release the resources the operation owns.

Use [Context](https://github.com/okikio/utils/blob/main/packages/context/README.md) to compose lifetimes.
Use [Duration](https://github.com/okikio/utils/blob/main/packages/duration/README.md) for the time budget and
[Dispose](https://github.com/okikio/utils/blob/main/packages/dispose/README.md) to give cleanup an explicit owner.
Check the installed versions for cancellation and cleanup contracts.

Test normal completion, cancellation while work is in flight, and a failure after acquiring a resource. Verify
that the resource is released and that canceled work stops producing results for the caller.
