-- Configurações › Usuários › Redefinir senha: an administrator gives a person a temporary password,
-- and the person must choose their own before doing anything else (users.is_password_change_required,
-- cleared when they change it). Every existing person keeps their password and is not asked.
ALTER TABLE "users" ADD COLUMN "is_password_change_required" boolean DEFAULT false NOT NULL;
