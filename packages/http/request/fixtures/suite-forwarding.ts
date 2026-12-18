import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import * as request from '../mod.ts';

/** Register the suite forwarding cases in the parent suite. */
export function registerCases() {
	describe('forwardHeaders', () => {
		it('strips fields nominated by Connection before applying credential policy', () => {
			const input = new Request('https://app.example.test/', {
				headers: {
					connection: 'x-internal-secret, Authorization',
					'x-internal-secret': 'connection-only',
					authorization: 'Bearer secret',
					'content-type': 'application/json',
				},
			});
			const headers = request.forwardHeaders(input, { requestAuthorization: 'preserve' });
			expect(headers.get('x-internal-secret')).toBeNull();
			expect(headers.get('authorization')).toBeNull();
			expect(headers.get('connection')).toBeNull();
			expect(headers.get('content-type')).toBe('application/json');
			expect(input.headers.get('x-internal-secret')).toBe('connection-only');
		});

		it('removes caller-owned trust metadata and reconstructs the public origin', () => {
			const headers = request.forwardHeaders(
				new Request('https://app.example.test/path', {
					headers: {
						authorization: 'Bearer keep-me',
						cookie: 'session=keep-me',
						'x-forwarded-for': '198.51.100.10',
						'x-real-ip': '198.51.100.11',
						'x-request-id': 'caller-id',
						'x-owned-value': 'spoofed',
					},
				}),
				{
					requestCookies: 'preserve',
					requestAuthorization: 'preserve',
					removePrefixes: ['x-owned-'],
				},
			);

			expect(headers.get('authorization')).toBe('Bearer keep-me');
			expect(headers.get('cookie')).toBe('session=keep-me');
			expect(headers.get('x-forwarded-for')).toBeNull();
			expect(headers.get('x-real-ip')).toBeNull();
			expect(headers.get('x-request-id')).toBeNull();
			expect(headers.get('x-owned-value')).toBeNull();
			expect(headers.get('x-forwarded-host')).toBe('app.example.test');
			expect(headers.get('x-forwarded-proto')).toBe('https');
		});

		it('strips credentials unless forwarding is explicitly selected', () => {
			const headers = request.forwardHeaders(
				new Request('http://localhost:8780/', {
					headers: { authorization: 'Bearer secret', cookie: 'session=secret' },
				}),
			);
			expect(headers.get('authorization')).toBeNull();
			expect(headers.get('cookie')).toBeNull();
		});
	});
}
