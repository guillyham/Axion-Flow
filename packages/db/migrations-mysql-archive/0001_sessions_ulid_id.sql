-- Sessions get a ULID id; the SHA-256 of the cookie token moves to `token_hash`.
-- Old rows used the hash as id and cannot be converted in place, so they are removed:
-- everyone who was logged in logs in again.
DELETE FROM `sessions`;--> statement-breakpoint
ALTER TABLE `sessions` MODIFY COLUMN `id` char(26) NOT NULL;--> statement-breakpoint
ALTER TABLE `sessions` ADD `token_hash` char(64) NOT NULL;--> statement-breakpoint
ALTER TABLE `sessions` ADD CONSTRAINT `sessions_token_hash_unique` UNIQUE(`token_hash`);
