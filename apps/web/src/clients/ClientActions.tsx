// A client's ⋯ in Todos os clientes ("Ações"): Ver projetos, and for people with the "clientes e
// projetos" switch, Desativar / Ativar cliente. An inactive client stays with its projects; it
// only leaves the pickers of new work.
import type { ClientSummaryResponse } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { More } from '../components/icons.js';
import { MenuItem, moveFocusWithArrows, useFixedMenu } from '../components/PopoverMenu.js';
import { useCan } from '../permissions/can.js';
import { keys } from '../queries.js';

export function ClientActions({ client }: { client: ClientSummaryResponse }) {
  const { t } = useTranslation();
  const menu = useFixedMenu();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const mayChange = useCan('lists.clients_and_projects');
  const label = t('clients.actions.label', { name: client.name });

  const switchActive = useMutation({
    mutationFn: () => api.updateClient(client.id, { isActive: !client.isActive }),
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.projectPages }),
        queryClient.invalidateQueries({ queryKey: keys.clients }),
      ]),
  });

  return (
    <div className="card-menu" ref={menu.root} onKeyDown={menu.onKeyDown}>
      <button
        type="button"
        ref={menu.button}
        className="card-menu__button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        aria-controls={menu.open ? menu.menuId : undefined}
        onClick={menu.toggle}
      >
        <More />
      </button>
      {menu.open && (
        <div
          className="menu card-menu__list"
          role="menu"
          id={menu.menuId}
          aria-label={label}
          ref={menu.list}
          style={menu.placement}
          onKeyDown={moveFocusWithArrows}
        >
          <MenuItem
            autoFocus
            onSelect={() =>
              menu.choose(
                () => void navigate({ to: '/clientes/$clientId', params: { clientId: client.id } }),
              )
            }
          >
            {t('clients.actions.projects')}
          </MenuItem>
          {mayChange && (
            <MenuItem onSelect={() => menu.choose(() => switchActive.mutate())}>
              {client.isActive ? t('clients.actions.deactivate') : t('clients.actions.activate')}
            </MenuItem>
          )}
        </div>
      )}
    </div>
  );
}
