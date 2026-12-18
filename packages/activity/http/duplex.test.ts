/** Reverse-call authority and joined cancellation are exercised through real sockets. */
import { describe } from 'node:test';
import { registerCases as heartbeatCases } from './fixtures/duplex-heartbeat.ts';
import { registerCases as terminalCases } from './fixtures/duplex-terminal.ts';
describe('duplex HTTP activity authority', () => {
	heartbeatCases();
	terminalCases();
});
