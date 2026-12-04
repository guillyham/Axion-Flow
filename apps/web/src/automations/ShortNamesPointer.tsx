// In the "?" of Tarefas seguintes: a follow-up's title starts with its type's short name ([REVISÃO] …), and
// short names belong to the whole company's task types, so they are set in Configurações › Tipos,
// not per board (user request 2026-11-28). People who may change task types (`lists.task_types`)
// open the panel from here, on top of Automações; everyone else only reads where it lives.
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { meQuery } from '../queries.js';
import { useOpenCompanySettings } from '../settings/CompanySettingsDialog.js';
import { can } from '../permissions/can.js';

export function ShortNamesPointer() {
  const { t } = useTranslation();
  const me = useQuery(meQuery);
  const openCompanySettings = useOpenCompanySettings();
  return (
    <p className="automations__hint automations__short-names">
      {t('automations.rules.shortNamesWhere')}{' '}
      {me.data && can(me.data, 'lists.task_types') && (
        <button type="button" className="link-button" onClick={() => openCompanySettings('types')}>
          {t('automations.rules.openTypes')}
        </button>
      )}
    </p>
  );
}
