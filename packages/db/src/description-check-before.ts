// For the tests of migration 0008 only: `column_description_contains` as 0000_baseline.sql
// created it, under another name, so the tests can compare the faster one with it
// (column-description-check.regression.test.ts, column-description-check.load.regression.test.ts).
/** The function as 0000_baseline.sql created it, under another name. */
export const DESCRIPTION_CHECK_BEFORE = `CREATE FUNCTION description_contains_before(description_html text, required_text text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
DECLARE plain_text text COLLATE "C"; needle text COLLATE "C";
BEGIN
  IF required_text IS NULL OR btrim(required_text) = '' THEN RETURN false; END IF;
  plain_text := regexp_replace(coalesce(description_html, '') COLLATE "C", '<br[[:space:]]*/?>|</(p|div|li|ul|ol|h[1-6]|blockquote|pre|tr)>', ' ', 'gi');
  plain_text := regexp_replace(plain_text COLLATE "C", '<("[^"]*"|''[^'']*''|[^''">])*>', '', 'g');
  plain_text := replace(replace(replace(replace(replace(replace(replace(replace(plain_text, '&nbsp;', ' '), '&lt;', '<'), '&gt;', '>'), '&quot;', '"'), '&#39;', ''''), '&#x27;', ''''), '&apos;', ''''), '&amp;', '&');
  plain_text := lower(btrim(regexp_replace(plain_text COLLATE "C", '[[:space:]]+', ' ', 'g')));
  needle := lower(btrim(regexp_replace(required_text COLLATE "C", '[[:space:]]+', ' ', 'g')));
  RETURN strpos(plain_text COLLATE "C", needle COLLATE "C") > 0;
END $$`;
