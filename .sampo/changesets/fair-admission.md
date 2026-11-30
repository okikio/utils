---
'npm/@okikio/scheduler': minor
'npm/@okikio/utils': minor
---

Add `@okikio/scheduler/capacity/fair`, a capacity pool that serves waiting requests by `/` scope with the fair
scheduler instead of in arrival order. A tenant that asks for many leases no longer makes other tenants wait behind
all of them. Requests stay atomic, impossible requests fail before they wait, and cancellation removes a waiter.
Scopes take weights, priority bands, `maxActive` and rate limits, and requests can name shared constraint keys.
