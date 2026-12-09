-- Up Migration
-- Issue #37 (docs/decisions/drafts/brief-served-hash.md). Forward only. A brief's `sha256` names its
-- served body: `briefSha256` leaves out triage's classification (AU-16 `kind`, `risk`), which is
-- stored on the body but never served. The autonomy release hashed the body with the
-- classification, so `factory accept`, which hashes the brief it was shown, refused every
-- classified brief. This rehashes those rows in place.
--
-- A row is rehashed only when its stored hash is provably the old hash of its body as it stands:
-- `briefs_canonical_json` rebuilds the api's `canonicalJson` (keys sorted at every level, no
-- spaces), and the row's `sha256` must equal its SHA-256. So no row whose body and hash disagree is
-- ever made acceptable, and a row this rebuild does not reproduce is left exactly as it was. The
-- new hash is the same rebuild without `kind` and `risk`. Bodies are unchanged; a redacted row
-- (body '{}') has no classification and is not touched. Every status is rehashed, so a draft, an
-- accepted brief and a superseded one all keep one rule (replay compares a brief's stored hash
-- with its body's). The `brief.accepted` log rows keep the hash that was named at the time. No log
-- row is written per rehash: a new log event would change the served `status` schema (X-1); the
-- draft decision says how the rehash stays auditable (both hashes follow from the unchanged body).
CREATE FUNCTION briefs_canonical_json(v jsonb) RETURNS text
LANGUAGE plpgsql IMMUTABLE STRICT AS $$
BEGIN
  CASE jsonb_typeof(v)
    WHEN 'object' THEN
      RETURN '{' || coalesce((
        SELECT string_agg(to_jsonb(e.key)::text || ':' || briefs_canonical_json(e.value), ',' ORDER BY e.key COLLATE "C")
        FROM jsonb_each(v) AS e
      ), '') || '}';
    WHEN 'array' THEN
      RETURN '[' || coalesce((
        SELECT string_agg(briefs_canonical_json(a.value), ',' ORDER BY a.n)
        FROM jsonb_array_elements(v) WITH ORDINALITY AS a(value, n)
      ), '') || ']';
    ELSE
      -- A string, number, boolean or null: jsonb's own text, escaped as JSON.stringify escapes it.
      RETURN v::text;
  END CASE;
END
$$;

UPDATE briefs
SET sha256 = encode(pg_catalog.sha256(convert_to(briefs_canonical_json(body - 'kind' - 'risk'), 'UTF8')), 'hex')
WHERE redacted_at IS NULL
  AND (body ? 'kind' OR body ? 'risk')
  AND sha256 = encode(pg_catalog.sha256(convert_to(briefs_canonical_json(body), 'UTF8')), 'hex');

DROP FUNCTION briefs_canonical_json(jsonb);
