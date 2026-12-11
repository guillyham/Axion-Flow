// Bots are separate from people; access is granted through the existing board-member commands.
// Perfil de permissão is a searchable select (SelectField.tsx, owner rule 2026-12-08), captioned
// by a span in a div: a <label> around it would click the field again when an option is clicked.
import type { BotResponse, CreatedBotResponse } from '@rr/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api.js';
import { SelectField, type SelectChoice } from '../../components/SelectField.js';
import { boardsQuery, keys, permissionProfilesQuery } from '../../queries.js';
import { bindLimitOf, profileChoice, useProfileBinder } from '../../perfis/bindCeiling.js';
import { useCan } from '../../permissions/can.js';
import { TabState } from '../TabState.js';
import { SecretNotice } from './SecretNotice.js';

export const botQuery = { queryKey: [...keys.integrations, 'bots'], queryFn: api.integrationBots };
export function BotSettings() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const bots = useQuery(botQuery);
  const binder = useProfileBinder();
  const mayChooseProfile = useCan('people.bind_profiles');
  const profiles = useQuery({ ...permissionProfilesQuery, enabled: mayChooseProfile });
  const [name, setName] = useState('');
  const [profileId, setProfileId] = useState('');
  const [created, setCreated] = useState<CreatedBotResponse | null>(null);
  // Somente leitura first (no profile); a locked profile that is no role's cannot be a bot's, and
  // one beyond one's own shows disabled.
  const profileChoices: SelectChoice[] = [
    { value: '', label: t('integrations.readOnly') },
    ...(profiles.data ?? [])
      .filter((profile) => !(profile.isLocked && profile.builtInRole === null))
      .map((profile) => profileChoice(t, profile, bindLimitOf(binder, profile))),
  ];
  const create = useMutation({
    mutationFn: () => api.createIntegrationBot({ name, ...(profileId ? { profileId } : {}) }),
    onSuccess: (result) => {
      setCreated(result);
      setName('');
      void client.invalidateQueries({ queryKey: keys.integrations });
      void client.invalidateQueries({ queryKey: keys.permissionProfiles });
    },
  });
  return (
    <section className="integrations-section">
      <h3>{t('integrations.bots')}</h3>
      <p className="muted">{t('integrations.botsHint')}</p>
      <form
        className="integrations-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim() && !create.isPending) create.mutate();
        }}
      >
        <label>
          {t('integrations.botName')}
          <input
            className="input"
            value={name}
            maxLength={160}
            onChange={(event) => setName(event.target.value)}
            required
          />
        </label>
        <div className="integrations-form__field">
          <span>{t('integrations.profile')}</span>
          <SelectField
            label={t('integrations.profile')}
            value={profileId}
            choices={profileChoices}
            onChange={setProfileId}
            disabled={!mayChooseProfile}
          />
        </div>
        <button className="button" disabled={!name.trim() || create.isPending}>
          {t('integrations.createBot')}
        </button>
      </form>
      {create.error && <TabState error={create.error} />}
      {created && (
        <SecretNotice
          values={{
            [t('integrations.appKey')]: created.credentials.appKey,
            [t('integrations.userToken')]: created.credentials.userToken,
          }}
          onDismiss={() => setCreated(null)}
        />
      )}
      {!bots.data ? (
        <TabState error={bots.error} />
      ) : bots.data.items.length === 0 ? (
        <p>{t('integrations.noBots')}</p>
      ) : (
        bots.data.items.map((bot) => <BotRow key={bot.id} bot={bot} />)
      )}
    </section>
  );
}
function BotRow({ bot }: { bot: BotResponse }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [accessOpen, setAccessOpen] = useState(false);
  const [boardOverrides, setBoardOverrides] = useState<Record<string, boolean>>({});
  const boards = useQuery({ ...boardsQuery, enabled: accessOpen });
  const remove = useMutation({
    mutationFn: () => api.removeIntegrationBot(bot.id),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.integrations }),
  });
  const access = useMutation({
    mutationFn: ({ id, selected }: { id: string; selected: boolean }) =>
      selected ? api.addBoardMember(id, bot.id) : api.removeBoardMember(id, bot.id),
    onMutate: async ({ id, selected }) => {
      await client.cancelQueries({ queryKey: botQuery.queryKey });
      const previous = client.getQueryData<{ items: BotResponse[] }>(botQuery.queryKey);
      if (previous)
        client.setQueryData(botQuery.queryKey, {
          items: previous.items.map((item) =>
            item.id === bot.id
              ? {
                  ...item,
                  boardIds: selected
                    ? [...new Set([...item.boardIds, id])]
                    : item.boardIds.filter((value) => value !== id),
                }
              : item,
          ),
        });
      return { previous };
    },
    onError: (_error, _input, context) => {
      if (context?.previous) client.setQueryData(botQuery.queryKey, context.previous);
    },
    onSettled: async () => {
      await client.invalidateQueries({ queryKey: keys.integrations });
      setBoardOverrides({});
    },
  });
  return (
    <article className="integrations-card">
      <div className="integrations-row">
        <div>
          <strong>{bot.name}</strong>
          <p className="muted">
            {bot.profileName} · {t(bot.isActive ? 'integrations.active' : 'integrations.inactive')}
          </p>
        </div>
        {bot.isActive && (
          <div className="integrations-actions">
            <button
              type="button"
              className="button button--ghost"
              aria-expanded={accessOpen}
              onClick={() => setAccessOpen(!accessOpen)}
            >
              {t('integrations.boardAccess')}
            </button>
            <button
              type="button"
              className="button button--ghost"
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
            >
              {t('integrations.removeBot')}
            </button>
          </div>
        )}
      </div>
      {accessOpen && bot.isActive && (
        <fieldset className="integrations-checks">
          <legend>{t('integrations.boardAccess')}</legend>
          {!boards.data ? (
            <TabState error={boards.error} />
          ) : (
            boards.data.map((board) => (
              <label className="check" key={board.id}>
                <input
                  type="checkbox"
                  checked={boardOverrides[board.id] ?? bot.boardIds.includes(board.id)}
                  disabled={access.isPending}
                  onChange={(event) => {
                    const selected = event.target.checked;
                    setBoardOverrides((current) => ({ ...current, [board.id]: selected }));
                    access.mutate({ id: board.id, selected });
                  }}
                />
                {board.name}
              </label>
            ))
          )}
        </fieldset>
      )}
      {(remove.error || access.error) && <TabState error={remove.error ?? access.error} />}
    </article>
  );
}
