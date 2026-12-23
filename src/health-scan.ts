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
  const possibleConflicts = await db.query(`SELECT (array_agg(id ORDER BY id))[:101] AS "memoryIds"
    FROM osmiumvault.memories CROSS JOIN LATERAL (VALUES
      ('title:' || lower(trim(title))), ('topic:' || osmiumvault.claim_topic(content))
    ) AS topics(topic) WHERE ${scope} AND topic IS NOT NULL
    GROUP BY collection_id,project_id,topic
    HAVING count(DISTINCT lower(regexp_replace(trim(content),'\\s+',' ','g')))>1
    ORDER BY min(id::text) LIMIT $3`,[...params,limit+1]);
  const { rows:[extension] } = await db.query<{ schema: string }>(
    `SELECT quote_ident(n.nspname) AS schema FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace WHERE e.extname='vector'`);
  const nearDuplicates = extension ? await db.query(
    `WITH seeds AS (
      SELECT id,collection_id,content,embedding FROM osmiumvault.memories WHERE ${scope} AND embedding IS NOT NULL
      ORDER BY updated_at DESC,id LIMIT $3
    ) SELECT a.id AS "firstId", b.id AS "secondId",b.distance
      FROM seeds a CROSS JOIN LATERAL (
        SELECT id,embedding OPERATOR(${extension.schema}.<=>) a.embedding AS distance
        FROM osmiumvault.memories WHERE ${scope} AND id<>a.id AND collection_id=a.collection_id
          AND embedding IS NOT NULL AND lower(regexp_replace(trim(content),'\\s+',' ','g'))<>
            lower(regexp_replace(trim(a.content),'\\s+',' ','g'))
        ORDER BY distance,id LIMIT 1
      ) b WHERE b.distance<=0.11 ORDER BY b.distance,a.id`, [...params,limit]) : { rows:[] };
  const seen = new Set<string>();
  const near = nearDuplicates.rows.filter(pair => {
    const key = [pair.firstId,pair.secondId].sort().join(":");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { scanned:count.rows[0].count, semanticSeedLimit:limit, nearDuplicates:near,
    stale:stale.rows.slice(0,limit),
    duplicates:duplicates.rows.slice(0,limit).map(group => ({ memoryIds:group.memoryIds.slice(0,100) })),
    possibleConflicts:possibleConflicts.rows.slice(0,limit).map(group => ({ memoryIds:group.memoryIds.slice(0,100) })),
    truncated:[stale,duplicates,possibleConflicts].some(result => result.rows.length>limit ||
      result.rows.some(row => row.memoryIds?.length>100)) };
}
