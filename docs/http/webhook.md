# Verify signed webhook bytes before reading the event

A webhook is an event notification another service sends as an HTTP request. For a payment event, you must establish
who sent the message before changing an invoice. The sender signs the original bytes with a secret; the receiver checks
those bytes, the signature and the message time. If you parse the body and convert it back to JSON text first, even a
change in whitespace can break a valid signature.

This guide supplies both sender and receiver locally. It shows authentication, not a payment system. Delivery may repeat;
the application still needs to record the event ID and make sure a repeated delivery cannot apply the payment twice.
The [package README](../../packages/http/webhook/README.md) also shows how to accept a delivery only once within a
limited period.

## Verify a local payment event

Sign and verify a local payment event before interpreting its payload. After the [checkout setup](../../README.md#work-on-the-repository),
save the block as `verify-payment-event.ts` at the checkout root and run `mise exec -- deno run verify-payment-event.ts`.

```ts runnable=verify-payment-event.ts
import * as webhook from '@okikio/http/webhook';
import * as standard from '@okikio/http/webhook/standard';
// Public demonstration key only. A deployed receiver supplies its own securely
// stored secret.
const demoSecret = 'whsec_' +
  btoa(String.fromCharCode(...new Uint8Array(32).fill(1)));
const verifier = standard.create({ secret: demoSecret });

// Sign the exact text that will be sent. Reformatting equivalent JSON would
// change its signature.

const body = '{"kind":"payment.received","invoiceId":"invoice-42"}';
const headers = await verifier.sign({ id: 'event-1', timestamp: 1000, body });
const request = new Request('https://service.invalid/webhook', {
  method: 'POST',
  headers,
  body,
});

// Authenticate the exact bytes before decoding the application event.
const verified = await webhook.verifyRequest(request, verifier, {
  now: new Date(1000_000),
});
if (!verified.ok) throw new Error(`Payment event rejected: ${verified.code}`);

// Verification reads a bounded clone, leaving the original request available
// for parsing.
const event = await request.json();
console.log(verified.id, event.kind, event.invoiceId);
```

Expected output:

```text output
event-1 payment.received invoice-42
```

The output connects three different identifiers: the event ID `event-1`, the event name `payment.received`,
and the invoice ID `invoice-42`. Use the event identity for repeat delivery checks, not the invoice ID.

The receiver crosses two separate boundaries. Authentication decides whether these bytes came from an accepted key;
a replay claim decides whether this event identity has already been admitted. Neither decision commits an invoice:

```mermaid
flowchart TD
  Request["Headers and original body bytes"] --> Verify{"Signature and timestamp valid?"}
  Verify -->|No| Reject["Reject before application work"]
  Verify -->|Yes| Claim{"Atomically claim event identity"}
  Claim -->|Already claimed| Duplicate["Reject duplicate admission"]
  Claim -->|New| Gap["Claim accepted; business write not committed"]
  Gap --> Effect["Application validates and commits invoice update"]
```

Read downward from receipt to the application write. A crash after the claim but before the write can leave an admitted
event with no business effect. For reliable processing, the application needs a transactional inbox or another recovery
procedure that records the event and business update together. The diagram omits outbound delivery retries and does
not promise an atomic transaction between this replay store and an unrelated database.

## The contract beneath verification

| Call or value                                 | Contract                                                                     | Why it exists                                                            |
| --------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `standard.create(options)`                    | Reusable signer/verifier; application supplies one secret or a rotation list | Keeps protocol and key policy together without owning an HTTP route      |
| `sign({ id, body, timestamp? })`              | `Promise` of `webhook-id`, `webhook-timestamp`, `webhook-signature` headers  | Signs exactly the bytes the sender will transmit                         |
| `WebhookVerifier.verify(input)`               | Receives `{ body: Uint8Array, headers: Headers, now: Date }`                 | Allows a protocol adapter to operate on the same raw-input contract      |
| `verifyRequest(incoming, verifier, options?)` | `Promise<WebhookVerificationResult>`                                         | Reads a bounded clone and invokes that verifier                          |
| Successful result                             | `{ ok: true, id, timestamp, version, keyIndex }`                             | Identifies the authenticated message and accepted key                    |
| Rejected result                               | `{ ok: false, code }`                                                        | Gives a stable reason such as `invalid-signature` or `timestamp-too-old` |

For Standard Webhooks v1 the signed input is `id + "." + timestamp + "." + exact body bytes`. Verification checks the
header syntax and timestamp window, bounds the number of signatures and keys, then verifies HMAC-SHA256 through Web
Crypto. That is why parsing JSON first is unsafe: changing whitespace changes the signed bytes.

`verifyRequest()` returns a rejection code when it refuses a body, such as one that is too large. If the reader
or verifier fails unexpectedly, its Promise rejects instead. Use `ok: false` to refuse the request. Handle a thrown
error separately as a problem with reading or checking the request.

The helper reads a clone so the endpoint can read the original after verification. The two bodies share a source,
which can keep bytes in memory for the reader that has not caught up. The byte limit applies to the verification
read. It does not limit all memory used by the HTTP connection. See the
[full contracts](../../packages/http/README.md) for the available codes and options.

## Build on the example

For a provider callback, place verification before JSON validation in
[service middleware](../../packages/server/middleware/README.md), then let an
[endpoint](../../packages/server/endpoint/README.md) validate the verified event shape. Reject verification failures
before changing domain state. The [request package](../../packages/http/request/README.md) explains body admission; set
a budget appropriate to your provider's events.

For an event that starts background work, record its ID together with the application's accepted work, then use your
chosen [workflow](../../packages/workflow/README.md) to run it. Choose where to save the ID so you can detect a
duplicate after a restart. A valid signature and timestamp do not tell you whether you already accepted that ID.
Your application also keeps the subscriptions, schedules retries, and records deliveries.

## Inbound webhooks

An inbound webhook is normally an HTTP endpoint. Verify the exact request bytes before the endpoint parses JSON or form
content.

`verifyRequest()` reads a bounded clone, so the endpoint can still parse the original request after authentication.
The runnable payment example above is this inbound path: `verifyRequest()` first, then `request.json()` only after
`verified.ok` succeeds. Return an authentication failure response when `ok` is false. A thrown reader or verifier fault
is a separate operational failure; do not silently treat it as a valid delivery.

A server integration should run this work before normal body parsing. The verification result contains stable failure
codes. It does not expose the secret, raw payload, or received signature.

## Outbound webhooks

An outbound sender should serialize a payload once, sign those exact bytes, and send the same bytes.

The following complete sender builds a POST request and checks it locally through the receiver. It opens no network
connection. Sending that same request with `fetch(outgoing)` is the later transport step; the destination, credentials,
timeout and retry policy belong to the application.

```ts runnable=outbound-webhook.ts
import * as webhook from '@okikio/http/webhook';
import * as standard from '@okikio/http/webhook/standard';

// Public demonstration key only. A deployed receiver supplies its own securely
// stored secret.
const demoSecret = 'whsec_' +
  btoa(String.fromCharCode(...new Uint8Array(32).fill(1)));
const verifier = standard.create({ secret: demoSecret });

const body = JSON.stringify({
  kind: 'payment.received',
  invoiceId: 'invoice-42',
});
const signed = await verifier.sign({ id: 'event-1', timestamp: 1000, body });
const outgoing = new Request('https://receiver.invalid/webhook', {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...signed },
  body,
});
// The receiver reads exactly the bytes the sender placed in its request.
const accepted = await webhook.verifyRequest(outgoing, verifier, {
  now: new Date(1000_000),
});
if (!accepted.ok) throw new Error(`Local message rejected: ${accepted.code}`);
console.log(outgoing.method, accepted.id);
```

```text output
POST event-1
```

The signer returns the webhook ID, timestamp, and signatures together. This prevents a caller from combining headers
from different signing attempts.

## Bidirectional integrations

A bidirectional integration uses both roles independently:

```text
provider  -> service endpoint -> verify -> application behavior
provider  <- HTTP sender      <- sign   <- application event
```

There is no separate bidirectional wire protocol. Each direction has its own credentials, replay window, delivery
policy, and failure handling.

## Standard Webhooks v1

`@okikio/http/webhook/standard` implements the symmetric Standard Webhooks v1 format with Web Crypto HMAC-SHA256.

The implementation supports secret rotation and places explicit limits on work:

- 24 to 64 decoded secret bytes per key
- at most 10 configured keys
- at most 10 accepted signatures
- a bounded signature header
- a bounded webhook ID
- a strict past and future timestamp window
- a bounded request body when `verifyRequest()` reads the request

`maximumKeys`, `maximumSignatures`, `maximumSignatureHeaderBytes`, `maximumIdBytes`, and `toleranceSeconds` can tighten
the defaults. The configured key and signature counts cannot raise the protocol work cap above 10.

The package does not implement asymmetric `v1a` signing. The current code does not have enough stable upstream protocol
evidence to make that a compatibility promise.

## Delivery orchestration

HTTP signing and verification are complete without a top-level webhook package. A separate `@okikio/webhook` becomes
useful when Okikio owns durable delivery semantics such as subscriptions, delivery attempts, retries, replay,
dead-letter records, endpoint health, and secret rotation workflows.

Until those concepts exist, services own inbound endpoints and outbound delivery policy. `@okikio/http/webhook` owns
only the reusable HTTP authentication mechanics.
