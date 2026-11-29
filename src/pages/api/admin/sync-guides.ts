// ONE-TIME guide upsert (29 Nov 2026) — DELETE AFTER USE.
// Upserts the 28 Nov + 29 Nov guides into the Neon DB guides table,
// so the /guides LIST (which reads DB first) shows them. The direct
// slug pages already work via the collection fallback, but the list
// only shows DB rows — these two guides exist only as repo files.
// Direct Postgres from the sandbox is BLOCKED, so this runs server-side
// (same pattern as the deleted fix-db.ts / add-jobs.ts). Protected by a
// one-time random key in the POST body. ON CONFLICT (slug) DO UPDATE —
// safe to re-run. Reports the BEFORE state for both slugs first, so a
// pre-existing row (published=false / wrong date) is visible.
// DELETE THIS FILE (and redeploy) immediately after a successful run.
import { getCollection } from 'astro:content';
import { getPool } from '../../../lib/db';
import { slugOf, todayPKT } from '../../../data/guides';

export const prerender = false;

const ONE_TIME_KEY = '7d535825f330a2edea7dab7e81a17b27137b0671c38ef68c';

const TARGET_SLUGS = [
	'how-to-get-a-remote-job-in-pakistan-without-experience',
	'hec-need-based-scholarship-how-to-apply',
];

const GUIDE_COLUMNS = [
	'slug', 'title', 'description', 'category', 'tags', 'body', 'featured',
	'published', 'publish_date', 'seo_title', 'seo_description', 'author',
	'image', 'image_alt', 'created_at', 'updated_at',
];

const GUIDE_UPSERT = `INSERT INTO guides (${GUIDE_COLUMNS.join(', ')})
	VALUES (${GUIDE_COLUMNS.map((_, i) => `$${i + 1}`).join(', ')})
	ON CONFLICT (slug) DO UPDATE SET
		title = EXCLUDED.title,
		description = EXCLUDED.description,
		category = EXCLUDED.category,
		tags = EXCLUDED.tags,
		body = EXCLUDED.body,
		featured = EXCLUDED.featured,
		published = EXCLUDED.published,
		publish_date = EXCLUDED.publish_date,
		seo_title = EXCLUDED.seo_title,
		seo_description = EXCLUDED.seo_description,
		author = EXCLUDED.author,
		image = EXCLUDED.image,
		image_alt = EXCLUDED.image_alt,
		created_at = EXCLUDED.created_at,
		updated_at = EXCLUDED.updated_at`;

function dateStr(d: unknown): string {
	if (d instanceof Date) return d.toISOString().slice(0, 10);
	return String(d).slice(0, 10);
}

export async function POST({ request }: { request: Request }) {
	let body: any = {};
	try {
		body = await request.json();
	} catch {
		return new Response(JSON.stringify({ ok: false, error: 'invalid JSON body' }), { status: 400 });
	}
	if (body?.key !== ONE_TIME_KEY) {
		return new Response(JSON.stringify({ ok: false, error: 'forbidden' }), { status: 403 });
	}

	const today = todayPKT();
	const entries = (await getCollection('guides')).filter((e) => TARGET_SLUGS.includes(slugOf(e)));
	if (entries.length !== 2) {
		return new Response(
			JSON.stringify({ ok: false, error: `expected 2 target guides in collection, found ${entries.length}` }),
			{ status: 500 },
		);
	}

	const pool = getPool();
	const client = await pool.connect();
	try {
		// BEFORE: do rows already exist for these slugs?
		const before = await client.query<{ slug: string; title: string; published: boolean; publish_date: string }>(
			`SELECT slug, title, published, publish_date::text AS publish_date FROM guides WHERE slug = ANY($1) ORDER BY slug`,
			[TARGET_SLUGS],
		);
		await client.query('BEGIN');
		let upserted = 0;
		const upsertedSlugs: string[] = [];
		for (const entry of entries) {
			const date = dateStr(entry.data.date);
			const updated = entry.data.updated ? dateStr(entry.data.updated) : date;
			const rawBody = entry.body ?? '';
			const g = {
				slug: slugOf(entry),
				title: entry.data.title ?? null,
				description: entry.data.description ?? null,
				category: entry.data.category ?? null,
				tags: Array.isArray(entry.data.tags) ? entry.data.tags.map(String) : [],
				body: rawBody.replace(/\s+$/, '') + '\n',
				featured: entry.data.featured === true,
				published: date <= today,
				publish_date: date,
				seo_title: entry.data.title ?? null,
				seo_description: entry.data.description ?? null,
				author: (entry.data as any).author ?? 'Rozgar Raasta Team',
				image: (entry.data as any).image ?? null,
				image_alt: (entry.data as any).imageAlt ?? null,
				created_at: `${date}T00:00:00+05:00`,
				updated_at: `${updated}T00:00:00+05:00`,
			};
			const r = await client.query(GUIDE_UPSERT, GUIDE_COLUMNS.map((c) => (g as any)[c]));
			upserted += r.rowCount;
			if (r.rowCount > 0) upsertedSlugs.push(g.slug);
		}
		const after = await client.query<{ slug: string; title: string; published: boolean; publish_date: string }>(
			`SELECT slug, title, published, publish_date::text AS publish_date FROM guides WHERE slug = ANY($1) ORDER BY slug`,
			[TARGET_SLUGS],
		);
		const counts = await client.query(
			`SELECT (SELECT count(*) FROM guides) AS guides,
				(SELECT count(*) FROM guides WHERE published = true) AS published_guides`,
		);
		await client.query('COMMIT');
		return new Response(
			JSON.stringify({
				ok: true,
				todayPKT: today,
				before: before.rows,
				upserted,
				upsertedSlugs,
				after: after.rows,
				guides: Number(counts.rows[0].guides),
				publishedGuides: Number(counts.rows[0].published_guides),
			}),
			{ status: 200 },
		);
	} catch (err: any) {
		await client.query('ROLLBACK');
		return new Response(JSON.stringify({ ok: false, error: err?.message ?? String(err) }), { status: 500 });
	} finally {
		client.release();
	}
}
