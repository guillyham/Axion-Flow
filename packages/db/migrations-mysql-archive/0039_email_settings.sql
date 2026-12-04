-- The company's e-mail gateway (Configurações › E-mail, user request 2026-11-29):
-- `company_email_settings`, one row per company with the SMTP server the app sends e-mail through
-- (Servidor, Porta, Segurança, Usuário, the encrypted Senha, Remetente, Responder para, Ativado).
-- No row: nothing saved yet.
--
-- `smtp_password_encrypted` is a secret (AES-256-GCM with RR_SECRETS_KEY). Deliberately no
-- `report_*` view reads this table, so the report reader never reaches it (docs/database.md).
-- No existing table changes here.
--
-- Safe to run again, like 0030 to 0038: the table is created only if missing and its foreign key
-- only while information_schema says it is not there yet.
CREATE TABLE IF NOT EXISTS `company_email_settings` (
	`company_id` char(26) NOT NULL,
	`is_enabled` boolean NOT NULL,
	`smtp_host` varchar(255) NOT NULL,
	`smtp_port` int NOT NULL,
	`smtp_security` enum('none','starttls','ssl_tls') NOT NULL,
	`smtp_username` varchar(255),
	`smtp_password_encrypted` varchar(1024),
	`sender_name` varchar(100) NOT NULL,
	`sender_address` varchar(255) NOT NULL,
	`reply_to_address` varchar(255),
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `company_email_settings_company_id` PRIMARY KEY(`company_id`)
);
--> statement-breakpoint
SET @rr_step = IF(NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'company_email_settings' AND CONSTRAINT_NAME = 'company_email_settings_company_id_companies_id_fk'), 'ALTER TABLE `company_email_settings` ADD CONSTRAINT `company_email_settings_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action', 'DO 0');--> statement-breakpoint
PREPARE rr_step FROM @rr_step;--> statement-breakpoint
EXECUTE rr_step;--> statement-breakpoint
DEALLOCATE PREPARE rr_step;
