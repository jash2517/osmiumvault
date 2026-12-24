import type { PoolClient } from "pg";

export async function scanHealth(db: PoolClient, owner: string, collectionId: string | null, staleDays: number, limit: number) {
  const scope = `owner_id=$1 AND ($2::uuid IS NULL OR collection_id=$2)
    AND archived_at IS NULL AND (expires_at IS NULL OR expires_at>now())`;
  const params = [owner,collectionId];
  const count = await db.query<{ count: number }>(`SELECT count(*)::int AS count FROM osmiumvault.memories WHERE ${scope}`,params);
  const stale = await db.query(`SELECT id AS "memoryId",updated_at AS "updatedAt"
    FROM osmiumvault.memories WHERE ${scope} AND updated_at<now()-make_interval(days => $3::int)
    ORDER BY updated_at,id LIMIT $4`,[...params,staleDays,limit+1]);
  const duplicates = await db.query(`SELECT (array_agg(id ORDER BY id))[:101] AS "memoryIds"
    FROM osmiumvault.memories WHERE ${scope}
    GROUP BY collection_id,lower(regexp_replace(trim(content),'\\s+',' ','g'))
    HAVING count(*)>1 ORDER BY min(id::text) LIMIT $3`,[...params,limit+1]);
  return {
    scanned: count.rows[0].count,
    stale: stale.rows.slice(0, limit),
    duplicates: duplicates.rows.slice(0, limit).map(group => ({ memoryIds: group.memoryIds.slice(0, 100) })),
    truncated: [stale, duplicates].some(result => result.rows.length > limit ||
      result.rows.some(row => row.memoryIds?.length > 100))
  };
}
