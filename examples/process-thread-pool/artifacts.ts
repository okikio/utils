/** An optional store for immutable quote bytes. Callers own retention and availability. */
export interface Artifacts {
	put(bytes: Uint8Array, signal?: AbortSignal): Promise<string>;
	get(key: string, signal?: AbortSignal): Promise<Uint8Array>;
}

/** Use a private Kubo HTTP RPC endpoint to pin quote bytes and retrieve them by content ID. */
export function ipfs(endpoint: URL, request: typeof fetch = fetch): Artifacts {
	const api = new URL('/api/v0/', endpoint);
	async function rpc(operation: string, query: URLSearchParams, signal?: AbortSignal, body?: FormData) {
		const url = new URL(operation, api);
		url.search = query.toString();
		const response = await request(url, { method: 'POST', signal, body });
		if (!response.ok) {
			await response.body?.cancel();
			throw new Error(`Kubo ${operation} failed with HTTP ${response.status}.`);
		}
		return response;
	}
	return {
		async put(bytes, signal) {
			const form = new FormData();
			form.append('file', new Blob([new Uint8Array(bytes)]), 'quote.json');
			const response = await rpc('add', new URLSearchParams({ pin: 'true', 'cid-version': '1' }), signal, form);
			const result: unknown = await response.json();
			if (typeof result !== 'object' || result === null || !('Hash' in result) || typeof result.Hash !== 'string') {
				throw new Error('Kubo add did not return a content ID.');
			}
			return result.Hash;
		},
		async get(key, signal) {
			const response = await rpc('cat', new URLSearchParams({ arg: key }), signal);
			return new Uint8Array(await response.arrayBuffer());
		},
	};
}
