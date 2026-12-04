-- Task descriptions become HTML (the rich-text editor, task N1). Until now they were plain text with
-- line breaks; each one is converted the way the API converts plain text it receives
-- (apps/api/src/commands/description.ts, plainTextToHtml): &, < and > escaped, one paragraph per
-- line. This changes the format, not what a description says, so it writes no events: the
-- history keeps the text as it was typed.
UPDATE `tasks`
SET `description` = CONCAT(
  '<p>',
  REPLACE(
    REPLACE(
      REPLACE(REPLACE(REPLACE(`description`, '&', '&amp;'), '<', '&lt;'), '>', '&gt;'),
      CHAR(13, 10 USING utf8mb4),
      CHAR(10 USING utf8mb4)
    ),
    CHAR(10 USING utf8mb4),
    '</p><p>'
  ),
  '</p>'
)
WHERE `description` IS NOT NULL;
