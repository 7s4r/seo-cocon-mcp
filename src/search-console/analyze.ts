import type { Row } from "./client.js";

export interface LowCtr extends Row {
  /** Click rate of the whole site at the same position. */
  expectedCtr: number;
  missedClicks: number;
}

export interface Opportunities {
  /** Average position between 5 and 20, most seen first. */
  nearTop: Row[];
  lowCtr: LowCtr[];
  /** Queries where at least two pages share the impressions. */
  competing: { query: string; impressions: number; pages: Row[] }[];
}

// Enough data at a position to tell what click rate is normal for this site.
const MIN_BUCKET_IMPRESSIONS = 300;
const MIN_BUCKET_ROWS = 5;
const MIN_SHARE = 0.1;
const MAX_COMPETING_POSITION = 30;

export function findOpportunities(
  source: Row[],
  { minImpressions, excludeTerms = [] }: { minImpressions: number; excludeTerms?: string[] }
): Opportunities {
  const excluded = excludeTerms.map((term) => term.toLowerCase());
  const rows = mergeAnchors(source.filter(({ query }) => !excluded.some((term) => query.toLowerCase().includes(term))));
  const seen = rows.filter(({ impressions }) => impressions >= minImpressions);

  const nearTop = seen
    .filter(({ position }) => position >= 5 && position <= 20)
    .sort((a, b) => b.impressions - a.impressions);

  const buckets = new Map<number, { clicks: number; impressions: number; rows: number }>();
  for (const { position, clicks, impressions } of rows) {
    const key = Math.round(position);
    const bucket = buckets.get(key) ?? { clicks: 0, impressions: 0, rows: 0 };
    bucket.clicks += clicks;
    bucket.impressions += impressions;
    bucket.rows++;
    buckets.set(key, bucket);
  }
  const lowCtr: LowCtr[] = [];
  for (const row of seen) {
    const bucket = buckets.get(Math.round(row.position))!;
    if (row.position > 10 || bucket.rows < MIN_BUCKET_ROWS || bucket.impressions < MIN_BUCKET_IMPRESSIONS) continue;
    const expectedCtr = bucket.clicks / bucket.impressions;
    const missedClicks = expectedCtr * row.impressions - row.clicks;
    // Half the usual rate, and at least a few clicks: less is only noise.
    if (row.clicks / row.impressions < expectedCtr / 2 && missedClicks >= 3) lowCtr.push({ ...row, expectedCtr, missedClicks });
  }
  lowCtr.sort((a, b) => b.missedClicks - a.missedClicks);

  const byQuery = new Map<string, Row[]>();
  for (const row of rows) byQuery.set(row.query, [...(byQuery.get(row.query) ?? []), row]);
  const competing: Opportunities["competing"] = [];
  for (const [query, all] of byQuery) {
    const impressions = all.reduce((sum, row) => sum + row.impressions, 0);
    if (impressions < minImpressions) continue;
    const pages = all
      .filter((row) => row.impressions >= impressions * MIN_SHARE && row.position <= MAX_COMPETING_POSITION)
      .sort((a, b) => b.impressions - a.impressions);
    if (pages.length >= 2) competing.push({ query, impressions, pages });
  }
  competing.sort((a, b) => b.impressions - a.impressions);

  return { nearTop, lowCtr, competing };
}

/** Google reports links to a section (page#section) apart. They are the same page. */
function mergeAnchors(rows: Row[]): Row[] {
  const merged = new Map<string, Row>();
  for (const row of rows) {
    const page = row.page.split("#", 1)[0];
    const key = `${row.query}\n${page}`;
    const known = merged.get(key);
    if (!known) {
      merged.set(key, { ...row, page });
      continue;
    }
    const impressions = known.impressions + row.impressions;
    known.position = (known.position * known.impressions + row.position * row.impressions) / (impressions || 1);
    known.impressions = impressions;
    known.clicks += row.clicks;
  }
  return [...merged.values()];
}
