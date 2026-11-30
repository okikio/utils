---
npm/@okikio/http: patch
---

Preserve response cancellation while a source read is pending. Retain the caller's reason, release the reader promptly and keep source cleanup failures on the cancellation Promise.
