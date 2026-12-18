import * as readers from '@okikio/streams/reader';
import type { CleanupOutcome, Reader } from '@okikio/streams/reader';
import { XML_PARSER_CHUNK_BYTES, XML_PREFIX_BYTES } from './namespaces.ts';

/** Incremental byte source that enforces the uncompressed sitemap byte limit. */
class SitemapByteSource {
	readonly #reader: Reader<Uint8Array<ArrayBufferLike>>;
	/** Completion of the original source cleanup, separate from local reader release. */
	readonly cleanup: Promise<CleanupOutcome>;
	readonly #maxBytes: number | undefined;
	readonly #signal: AbortSignal | undefined;
	/** Accepted chunks retained for format detection; iteration replays them without reading them again. */
	readonly #prefixChunks: Uint8Array<ArrayBufferLike>[] = [];
	/** Prefix discovery runs at most once, even if the caller inspects its text again. */
	#prepared = false;
	/** No more reads after EOF or a byte-limit stop. */
	#done = false;
	/** Count accepted uncompressed bytes once, including the replayed prefix. */
	byteLength = 0;
	/** True when the allowance stops input; a zero allowance stops before checking for EOF. */
	capped = false;

	constructor(
		stream: ReadableStream<Uint8Array<ArrayBufferLike>>,
		maxBytes?: number,
		signal?: AbortSignal,
		onCleanup?: (completion: Promise<CleanupOutcome>) => void,
	) {
		if (maxBytes !== undefined && (!Number.isSafeInteger(maxBytes) || maxBytes < 0)) {
			throw new RangeError('Sitemap maxBytes must be a non-negative safe integer.');
		}
		this.#reader = readers.open(stream, { signal, onCleanup });
		this.cleanup = this.#reader.cleanup;
		this.#maxBytes = maxBytes;
		this.#signal = signal;
	}

	/** Retain initial chunks until format/XML-version evidence is available; replay them once in iterate. */
	async prepare(): Promise<void> {
		if (this.#prepared) return;
		this.#prepared = true;
		let prefixBytes = 0;
		while (!this.#done && prefixBytes < XML_PREFIX_BYTES) {
			const chunk = await this.#readAccepted();
			if (!chunk) break;
			this.#prefixChunks.push(chunk);
			prefixBytes += chunk.byteLength;
			const text = this.prefixText();
			const trimmed = text.trimStart();
			if (!trimmed) continue;
			if (!trimmed.startsWith('<?xml')) break;
			if (trimmed.includes('?>')) break;
		}
	}

	/** Decode discovery evidence only; the XML parser later receives the original bytes and owns validity. */
	prefixText(): string {
		const decoder = new TextDecoder();
		let output = '';
		for (const chunk of this.#prefixChunks) output += decoder.decode(chunk, { stream: true });
		return output + decoder.decode();
	}

	/** Replay discovery before new reads and surface deliberate byte truncation after accepted bytes. */
	async *iterate(): AsyncGenerator<Uint8Array<ArrayBufferLike>> {
		for (const chunk of this.#prefixChunks) yield* splitChunk(chunk, XML_PARSER_CHUNK_BYTES);
		this.#prefixChunks.length = 0;
		while (!this.#done) {
			const chunk = await this.#readAccepted();
			if (!chunk) break;
			yield* splitChunk(chunk, XML_PARSER_CHUNK_BYTES);
		}
		if (this.capped) throw new SitemapByteLimitReached();
	}

	/** Request local reader release; eventual source cancellation remains available through cleanup. */
	close(): void {
		void this.#reader.close('Sitemap parsing ended.');
	}

	/** Charge accepted bytes once, retaining only a crossing prefix and cancelling further acquisition. */
	async #readAccepted(): Promise<Uint8Array<ArrayBufferLike> | undefined> {
		this.#signal?.throwIfAborted();
		if (this.#maxBytes === 0) {
			this.capped = true;
			this.#done = true;
			this.close();
			return undefined;
		}
		const next = await this.#reader.read();
		if (next.done) {
			this.#done = true;
			return undefined;
		}
		const remaining = this.#maxBytes === undefined ? next.value.byteLength : this.#maxBytes - this.byteLength;
		if (remaining <= 0) {
			this.capped = true;
			this.#done = true;
			void this.#reader.close('Sitemap byte limit reached.');
			return undefined;
		}
		if (next.value.byteLength > remaining) {
			this.capped = true;
			this.#done = true;
			this.byteLength += remaining;
			void this.#reader.close('Sitemap byte limit reached.');
			return next.value.slice(0, remaining);
		}
		this.byteLength += next.value.byteLength;
		return next.value;
	}
}

/** Stop reading when the sitemap byte budget is exhausted. */
class SitemapByteLimitReached extends Error {
	constructor() {
		super('Sitemap byte limit reached.');
		this.name = 'SitemapByteLimitReached';
	}
}

/** Read the declared XML revision from discovery evidence; absent declarations use XML 1.0. */
function detectXmlVersion(text: string): '1.0' | '1.1' {
	const declaration = /^\s*<\?xml\s+[^?]*\bversion\s*=\s*(['"])(1\.[01])\1/iu.exec(text);
	return declaration?.[2] === '1.1' ? '1.1' : '1.0';
}

/** Give the XML parser owned bounded slices; this limits parser-call size, not the upstream chunk allocation. */
function* splitChunk(
	chunk: Uint8Array<ArrayBufferLike>,
	maximumBytes: number,
): Generator<Uint8Array<ArrayBufferLike>> {
	for (let offset = 0; offset < chunk.byteLength; offset += maximumBytes) {
		yield chunk.slice(offset, offset + maximumBytes);
	}
}
export { detectXmlVersion, SitemapByteLimitReached, SitemapByteSource };
