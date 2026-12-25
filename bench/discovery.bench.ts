// @benchmark register-only
import { bench, do_not_optimize, group } from 'mitata';

import * as csv from '@okikio/format/csv';
import * as sitemap from '@okikio/format/sitemap';

const crm = [
	'Company,Domain,Homepage',
	...Array.from(
		{ length: 1_000 },
		(_, index) => `Company ${index},company-${index}.example,https://company-${index}.example`,
	),
].join('\n');
const sitemapText = `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${
	Array.from({ length: 250 }, (_, index) => `<url><loc>https://example.com/page-${index}</loc></url>`).join('')
}</urlset>`;
/** Return counts of what was read, so V8 cannot skip the work. */
function discover(): readonly [number, number] {
	const document = csv.parse(crm);
	const locations = sitemap.locations({
		url: 'https://example.com/sitemap.xml',
		contentType: 'application/xml',
		text: sitemapText,
	});
	return [document.rows.length, locations.length];
}

group('discovery composition', () => {
	bench('1k CRM rows + 250 sitemap URLs', () => {
		do_not_optimize(discover());
	}).gc('once');
});
