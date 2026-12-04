-- Private, lazily provisioned profile API credentials. One row per user and global uniqueness
-- for each app key and token hash, across companies. Existing users receive a pair when they
-- first open their profile; the API command encrypts it with RR_SECRETS_KEY and records issuance.
CREATE TABLE IF NOT EXISTS `user_api_credentials` (
  `user_id` char(26) NOT NULL,
  `company_id` char(26) NOT NULL,
  `app_key` char(32) NOT NULL,
  `user_token_hash` char(64) NOT NULL,
  `user_token_encrypted` varchar(512) NOT NULL,
  `created_at` datetime(3) NOT NULL,
  CONSTRAINT `user_api_credentials_user_id` PRIMARY KEY (`user_id`),
  CONSTRAINT `user_api_credentials_app_key_unique` UNIQUE (`app_key`),
  CONSTRAINT `user_api_credentials_user_token_hash_unique` UNIQUE (`user_token_hash`),
  CONSTRAINT `user_api_credentials_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`),
  CONSTRAINT `user_api_credentials_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies` (`id`)
);
--> statement-breakpoint
-- Reports expose issuance status only, never keys, token hashes or encrypted values.
CREATE OR REPLACE SQL SECURITY DEFINER VIEW `report_user_api_credentials` AS
SELECT c.name AS company_name, u.name AS user_name, u.username AS username,
       IF(u.is_active, 'Sim', 'Não') AS user_is_active,
       IF(a.user_id IS NULL, 'Não', 'Sim') AS has_api_credentials
FROM users u
JOIN companies c ON c.id = u.company_id
LEFT JOIN user_api_credentials a ON a.user_id = u.id AND a.company_id = u.company_id;
