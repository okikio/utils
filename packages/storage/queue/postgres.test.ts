import { describe } from 'node:test';
import { lifecycle } from './fixtures/postgres-fixture.ts';
import { registerCases as migrationsCases } from './fixtures/postgres-migrations.ts';
import { registerCases as rollbackCases } from './fixtures/postgres-rollback.ts';
import { url } from './fixtures/postgres-fixture.ts';
describe('PostgreSQL queue authority', { skip: url === undefined, concurrency: false }, () => {
	lifecycle();
	migrationsCases();
	rollbackCases();
});
