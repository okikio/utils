/** Gates expose a real pending load/encode/save without depending on elapsed wall time. */
function gate() {
	return Promise.withResolvers<void>();
}
export { gate };
