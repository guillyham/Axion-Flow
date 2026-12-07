// What install.sh's `admin` / `admin` sees, and all it sees (owner, 2026-12-07: "access to the user
// CRUD menu and that is all"): the top bar's mark, the "!" and Sair, then Configurações › Usuários
// as a page, with a line on what to do. The API answers this account on the people routes only
// (apps/api/src/auth/setup-account.ts), so nothing else of the app is mounted here: no live
// connection, no boards, no search. Once it has made the company's own administrator it can
// delete itself with Excluir (its own row in the list), which ends its session.
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { LogoMark } from '../brand/Logo.js';
import { UsersTab } from '../settings/UsersTab.js';

export function SetupAccountScreen() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const logout = async () => {
    await api.logout().catch(() => undefined);
    queryClient.clear();
    window.location.assign('/login');
  };
  const alert = t('initialAdmin.alert');
  return (
    <div className="shell setup-account">
      <header className="topbar">
        <div className="topbar__row">
          <span className="topbar__brand setup-account__brand">
            <LogoMark className="topbar__brand-mark" />
          </span>
          <div className="topbar__end">
            <span
              className="initial-admin-alert setup-account__alert"
              role="img"
              aria-label={alert}
              title={alert}
            >
              <span aria-hidden="true">!</span>
            </span>
            <button type="button" className="button button--outline" onClick={() => void logout()}>
              {t('initialAdmin.logout')}
            </button>
          </div>
        </div>
      </header>
      <main className="setup-account__main">
        <h1 className="setup-account__title">{t('initialAdmin.setupTitle')}</h1>
        <p className="setup-account__intro">{t('initialAdmin.setupIntro')}</p>
        <section className="setup-account__panel settings__body">
          <UsersTab />
        </section>
      </main>
    </div>
  );
}
