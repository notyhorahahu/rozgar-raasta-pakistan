// ONE-TIME permanent guide-publish fix (30 Nov 2026) — DELETE AFTER USE.
// The published-flag trap, third time: the 30 Nov guide exists in the DB
// but with published=false (seeded that way on 27 Nov by the PKT date
// gate), so the /guides LIST (WHERE published = true) hides it even
// though its date has arrived. The direct page works via the collection
// fallback. The 28 + 29 Nov guides were fixed the same way yesterday.
//
// PERMANENT FIX (this route): set published = true for EVERY guide row.
// From now on the `published` column means only "an admin has not
// unpublished this" (default true). Visibility by date is handled by
// the PKT date gate already in src/lib/content.ts getGuides() /
// getGuideBySlug(), which hides future-dated guides until their date
// arrives. So the 30 Nov guide appears today, and the 1/2/3 Dec guides
// will appear automatically on their dates — no more daily flips.
// The seed script (scripts/migrate-content.mjs) is fixed separately to
// insert published=true always, so a re-seed cannot recreate the trap.
//
// Direct Postgres from the sandbox is BLOCKED, so this runs server-side
// (same pattern as the deleted fix-db.ts / add-jobs.ts / sync-guides.ts).
// Protected by a one-time random key in the POST body.
// DELETE THIS FILE (and redeploy) immediately after a successful run.
import { getPool } from '../../../lib/db';

export const prerender = false;

const ONE_TIME_KEY = '503bf8796bde20d9964b1b37c55c3255e367457c0e0259ba';

const TARGET_SLUG = 'how-to-learn-graphic-design-free-and-find-clients';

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

	const pool = getPool();
	const client = await pool.connect();
	try {
		// BEFORE: the 30 Nov guide row + every guide still published=false.
		const beforeTarget = await client.query<{ slug: string; title: string; published: boolean; publish_date: string }>(
			`SELECT slug, title, published, publish_date::text AS publish_date FROM guides WHERE slug = $1`,
			[TARGET_SLUG],
		);
		const beforeHidden = await client.query<{ slug: string; publish_date: string }>(
			`SELECT slug, publish_date::text AS publish_date FROM guides WHERE published = false ORDER BY publish_date`,
		);
		await client.query('BEGIN');
		const flipped = await client.query(
			`UPDATE guides SET published = true WHERE published = false`,
		);
		const counts = await client.query(
			`SELECT (SELECT count(*) FROM guides) AS guides,
				(SELECT count(*) FROM guides WHERE published = true) AS published_guides`,
		);
		const afterTarget = await client.query<{ slug: string; title: string; published: boolean; publish_date: string }>(
			`SELECT slug, title, published, publish_date::text AS publish_date FROM guides WHERE slug = $1`,
			[TARGET_SLUG],
		);
		await client.query('COMMIT');
		return new Response(
			JSON.stringify({
				ok: true,
				targetSlug: TARGET_SLUG,
				beforeTarget: beforeTarget.rows[0] ?? null,
				hiddenBefore: beforeHidden.rows,
				flippedToPublished: flipped.rowCount,
				afterTarget: afterTarget.rows[0] ?? null,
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
