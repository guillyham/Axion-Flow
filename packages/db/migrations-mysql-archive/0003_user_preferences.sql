-- Each person's settings (theme, board tab, open task tabs) as one JSON value, so they follow
-- the person across browsers. Every existing user starts with NULL, which the app reads as the
-- defaults (dark theme, no board, no task tabs).
ALTER TABLE `users` ADD `preferences` json;
