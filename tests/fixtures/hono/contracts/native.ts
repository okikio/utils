/** Literal native-host observations, independently checked in http-native.test.ts. @module */

// Bun 1.5.0 does not implement these Fetch metadata details like Node/Deno/browser hosts.
// Keep the differences visible instead of normalizing candidate results into standards compliance.
const bun = 'Bun' in globalThis;

/** Read request metadata using the native Request API. */
export const nativeRequestMetadata = {
	textHeader: bun ? '' : 'text/plain;charset=utf-8',
	bytesBlobType: bun ? 'text/plain;charset=utf-8' : '',
	// A Blob passed directly to Request keeps its media type. Hono's JSON body views can add a charset.
	jsonBlobType: 'application/json',
	jsonBodyType: bun ? 'application/json;charset=utf-8' : 'application/json',
	textFileType: bun ? 'text/plain;charset=utf-8' : 'text/plain',
	integrity: bun ? '' : 'sha256-test',
	referrer: bun ? '' : 'http://example.com/',
	postReferrerPolicy: bun ? '' : 'origin',
	getReferrerPolicy: bun ? '' : 'no-referrer',
} as const;
