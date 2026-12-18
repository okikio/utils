/** Exercise Deno host behavior through the installed npm Runtime and umbrella paths. */
import assert from 'node:assert/strict';
import { reserve } from '@okikio/runtime/deno/port';
import * as umbrella from '@okikio/utils/runtime/deno/port';

assert.equal(umbrella.reserve, reserve);
const reservation = reserve();
try {
	const address: Deno.NetAddr = reservation.address;
	assert.equal(address.transport, 'tcp');
	assert.ok(address.port > 0);
	assert.equal(reservation.closed, false);
} finally {
	reservation[Symbol.dispose]();
}
assert.equal(reservation.closed, true);
console.log('Deno opened and disposed a TCP listener through the npm archive.');
