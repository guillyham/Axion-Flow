-- The description check of the board's column rules ("a descrição precisa conter…"), faster, with
-- the same answers (owner request 2026-12-09: big boards opened too slowly). The board's ⚠ counts
-- the open tasks a rule would refuse, and each count read every open task's description through
-- three regular expressions over the whole HTML: 1.2 s on a 5,000-task sprint, the slowest
-- request the board sent (docs/reports/2026-12-09-board-load.md). It now skips the work that
-- cannot change the answer:
-- - the tag passes only when the description has a tag at all, the entity replacements only when
--   it has an `&`;
-- - the whitespace runs are only made single spaces when the required text has a space: a text
--   without one is found or not inside a run of other characters, which that does not change;
--   and then with `translate` and `replace`, not a regular expression, which was the slowest pass;
-- - the description is not trimmed: the required text is, so its ends never touch the spaces
--   trimming would remove.
-- column-description-check.regression.test.ts compares it with the old function on many inputs.
CREATE OR REPLACE FUNCTION column_description_contains(description_html text, required_text text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
DECLARE plain_text text COLLATE "C"; needle text COLLATE "C";
BEGIN
  IF required_text IS NULL OR btrim(required_text) = '' THEN RETURN false; END IF;
  needle := lower(btrim(regexp_replace(required_text COLLATE "C", '[[:space:]]+', ' ', 'g')));
  plain_text := coalesce(description_html, '') COLLATE "C";
  IF strpos(plain_text, '<') > 0 THEN
    plain_text := regexp_replace(plain_text, '<br[[:space:]]*/?>|</(p|div|li|ul|ol|h[1-6]|blockquote|pre|tr)>', ' ', 'gi');
    plain_text := regexp_replace(plain_text, '<("[^"]*"|''[^'']*''|[^''">])*>', '', 'g');
  END IF;
  IF strpos(plain_text, '&') > 0 THEN
    plain_text := replace(replace(replace(replace(replace(replace(replace(replace(plain_text, '&nbsp;', ' '), '&lt;', '<'), '&gt;', '>'), '&quot;', '"'), '&#39;', ''''), '&#x27;', ''''), '&apos;', ''''), '&amp;', '&');
  END IF;
  plain_text := lower(plain_text);
  IF strpos(needle, ' ') > 0 THEN
    -- [[:space:]] under the C collation: space, tab, line feed, vertical tab, form feed, return.
    plain_text := translate(plain_text, E'\t\n\x0b\f\r', '     ');
    WHILE strpos(plain_text, '  ') > 0 LOOP
      plain_text := replace(plain_text, '  ', ' ');
    END LOOP;
  END IF;
  RETURN strpos(plain_text, needle) > 0;
END $$;
