/** `prisma generate` needs a configuration; the suite passes the real URL to each client it opens. */
import { defineConfig } from 'prisma/config';

/** Resolve the Prisma schema for the interoperability tests. */
export default defineConfig({
	schema: 'prisma/schema.prisma',
	datasource: { url: 'postgres://localhost/unused' },
});
