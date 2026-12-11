// Configurações › E-mail (user request 2026-11-29): the company's SMTP gateway, through which the
// app sends its e-mail (password reset, invitations, notifications later). Admins only
// (settings/permissions.ts; the server answers 404 to everyone else).
//
// The saved password never comes back from the server: the form shows "Senha salva" and a box to
// type a new one, left empty to keep it. Enviar e-mail de teste uses what is saved, so it waits
// for Salvar when the boxes have changes, and says what the mail server answered in pt-BR.
import { smtpSecurities, type EmailSettingsResponse, type TestEmailResponse } from '@rr/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../api.js';
import { SelectField } from '../components/SelectField.js';
import { emailSettingsQuery, keys } from '../queries.js';
import {
  bodyFrom,
  draftFrom,
  draftProblems,
  isChanged,
  isEmailAddress,
  USUAL_PORT,
  type EmailSettingsDraft,
} from './emailSettingsForm.js';
import { SectionHeader } from './SectionHeader.js';
import { TabState } from './TabState.js';
import { Toggle } from '../components/Toggle.js';

export function EmailTab() {
  const { t } = useTranslation();
  const saved = useQuery(emailSettingsQuery);

  return (
    <div className="settings-list settings-email">
      <SectionHeader title={t('settings.tabs.email')} help={t('settings.email.hint')} />
      {saved.data ? <EmailSettingsForm saved={saved.data} /> : <TabState error={saved.error} />}
    </div>
  );
}

function EmailSettingsForm({ saved }: { saved: EmailSettingsResponse }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<EmailSettingsDraft>(() => draftFrom(saved));
  const [justSaved, setJustSaved] = useState(false);
  const set = (change: Partial<EmailSettingsDraft>) => {
    setDraft((current) => ({ ...current, ...change }));
    setJustSaved(false);
  };
  const save = useMutation({
    mutationFn: () => api.saveEmailSettings(bodyFrom(draft)),
    // The boxes start again from what is stored, so the typed password is gone once saved.
    onSuccess: (result) => {
      queryClient.setQueryData(keys.emailSettings, result);
      setDraft(draftFrom(result));
      setJustSaved(true);
    },
  });

  const problems = draftProblems(draft, saved);
  const hasChanges = isChanged(draft, saved);
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (problems.length === 0 && hasChanges && !save.isPending) save.mutate();
  };

  return (
    <>
      <form
        className="settings-email__form"
        data-unsaved={hasChanges}
        onSubmit={onSubmit}
        noValidate
      >
        <Toggle checked={draft.isEnabled} onChange={(isEnabled) => set({ isEnabled })}>
          {t('settings.email.enabled')}
        </Toggle>

        <fieldset className="settings-email__group">
          <legend className="settings-email__legend">{t('settings.email.server')}</legend>
          <Field label={t('settings.email.host')} wide>
            <input
              className="input"
              value={draft.host}
              placeholder="smtp.empresa.com"
              autoComplete="off"
              onChange={(event) => set({ host: event.target.value })}
            />
          </Field>
          <Field label={t('settings.email.port')}>
            <input
              className="input"
              inputMode="numeric"
              value={draft.port}
              onChange={(event) => set({ port: event.target.value })}
            />
          </Field>
          <SecurityField
            value={draft.security}
            onChange={(security) => set({ security, port: String(USUAL_PORT[security]) })}
          />
          <Field label={t('settings.email.username')} wide>
            <input
              className="input"
              value={draft.username}
              autoComplete="off"
              onChange={(event) => set({ username: event.target.value })}
            />
          </Field>
          <PasswordField
            hasPassword={saved.hasPassword}
            value={draft.newPassword}
            onChange={(newPassword) => set({ newPassword })}
          />
        </fieldset>

        <fieldset className="settings-email__group">
          <legend className="settings-email__legend">{t('settings.email.sender')}</legend>
          <Field label={t('settings.email.senderName')}>
            <input
              className="input"
              value={draft.senderName}
              placeholder="RR"
              onChange={(event) => set({ senderName: event.target.value })}
            />
          </Field>
          <Field label={t('settings.email.senderAddress')} wide>
            <input
              className="input"
              type="email"
              value={draft.senderAddress}
              placeholder="nao-responda@empresa.com"
              onChange={(event) => set({ senderAddress: event.target.value })}
            />
          </Field>
          <Field label={t('settings.email.replyTo')} wide>
            <input
              className="input"
              type="email"
              value={draft.replyToAddress}
              placeholder={t('settings.email.replyToPlaceholder')}
              onChange={(event) => set({ replyToAddress: event.target.value })}
            />
          </Field>
        </fieldset>

        {hasChanges && problems.length > 0 && (
          <ul className="error-text settings-email__problems" role="alert">
            {problems.map((problem) => (
              <li key={problem}>{t(`settings.email.problems.${problem}`)}</li>
            ))}
          </ul>
        )}
        <div className="settings-email__actions">
          <button
            type="submit"
            className="button"
            disabled={!hasChanges || problems.length > 0 || save.isPending}
          >
            {save.isPending ? t('settings.email.saving') : t('settings.email.save')}
          </button>
          {justSaved && (
            <span className="settings-email__ok" role="status">
              {t('settings.email.saved')}
            </span>
          )}
          {save.error && (
            <span className="error-text" role="alert">
              {saveErrorOf(t, save.error)}
            </span>
          )}
        </div>
      </form>

      <TestSend canSend={saved.isSaved && !hasChanges} />
    </>
  );
}

/** A label above its box; `wide` boxes take a whole row. */
function Field({ label, wide, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return (
    <label
      className={`stacked-field settings-email__field${wide ? ' settings-email__field--wide' : ''}`}
    >
      <span className="stacked-field__label">{label}</span>
      {children}
    </label>
  );
}

/**
 * Segurança, a searchable select (SelectField.tsx) that also offers its usual port. Its caption is
 * a span in a div, not a <label> around the field as in Field: that label would click the field
 * again when an option of its list is clicked, opening the list once more.
 */
function SecurityField({
  value,
  onChange,
}: {
  value: EmailSettingsDraft['security'];
  onChange: (security: EmailSettingsDraft['security']) => void;
}) {
  const { t } = useTranslation();
  const choices = smtpSecurities.map((security) => ({
    value: security,
    label: t(`settings.email.securities.${security}`),
  }));
  return (
    <div className="stacked-field settings-email__field">
      <span className="stacked-field__label">{t('settings.email.security')}</span>
      <SelectField
        label={t('settings.email.security')}
        value={value}
        choices={choices}
        onChange={(chosen) => onChange(chosen as EmailSettingsDraft['security'])}
      />
    </div>
  );
}

/** "Senha salva" when there is one, and a box for a new one (empty keeps the saved). */
function PasswordField({
  hasPassword,
  value,
  onChange,
}: {
  hasPassword: boolean;
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  const inputId = useId();
  const statusId = useId();
  // "Senha salva" sits outside the label, so the box's name stays "Nova senha"; it describes it.
  return (
    <div className="stacked-field settings-email__field settings-email__field--wide">
      <label className="stacked-field__label" htmlFor={inputId}>
        {hasPassword ? t('settings.email.newPassword') : t('settings.email.password')}
      </label>
      <input
        id={inputId}
        className="input"
        type="password"
        value={value}
        autoComplete="new-password"
        aria-describedby={hasPassword ? statusId : undefined}
        placeholder={hasPassword ? t('settings.email.keepPassword') : ''}
        onChange={(event) => onChange(event.target.value)}
      />
      {hasPassword && (
        <span id={statusId} className="settings-email__saved-password">
          {t('settings.email.passwordSaved')}
        </span>
      )}
    </div>
  );
}

function saveErrorOf(t: ReturnType<typeof useTranslation>['t'], error: Error): string {
  if (error instanceof ApiError && error.code === 'secrets_key_missing') {
    return t('settings.email.secretsKeyMissing');
  }
  return t('settings.saveFailed', { message: error.message });
}

/** Enviar e-mail de teste: to the address typed, with what is saved. */
function TestSend({ canSend }: { canSend: boolean }) {
  const { t } = useTranslation();
  const [to, setTo] = useState('');
  const send = useMutation({ mutationFn: (address: string) => api.sendTestEmail(address) });
  const isAddress = isEmailAddress(to);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (canSend && isAddress && !send.isPending) send.mutate(to.trim());
  };

  return (
    // The address is only where to send the test: it is never saved.
    <form className="settings-email__test" data-unsaved={false} onSubmit={onSubmit} noValidate>
      <h4 className="settings-email__legend">{t('settings.email.testTitle')}</h4>
      <div className="settings-email__test-row">
        <label className="stacked-field settings-email__field settings-email__field--wide">
          <span className="stacked-field__label">{t('settings.email.testTo')}</span>
          <input
            className="input"
            type="email"
            value={to}
            placeholder="voce@empresa.com"
            onChange={(event) => {
              setTo(event.target.value);
              send.reset();
            }}
          />
        </label>
        <button
          type="submit"
          className="button button--outline"
          disabled={!canSend || !isAddress || send.isPending}
        >
          {send.isPending ? t('settings.email.testSending') : t('settings.email.testSend')}
        </button>
      </div>
      {!canSend && <p className="notice">{t('settings.email.saveBeforeTest')}</p>}
      <TestResult result={send.data} error={send.error} to={send.variables} />
    </form>
  );
}

function TestResult({
  result,
  error,
  to,
}: {
  result: TestEmailResponse | undefined;
  error: Error | null;
  to: string | undefined;
}) {
  const { t } = useTranslation();
  if (error) {
    return (
      <p className="error-text" role="alert">
        {t('settings.saveFailed', { message: error.message })}
      </p>
    );
  }
  if (!result) return null;
  if (result.sent) {
    return (
      <p className="settings-email__ok" role="status">
        {t('settings.email.testSent', { to })}
      </p>
    );
  }
  return (
    <div className="settings-email__failure" role="alert">
      <p className="error-text">{t(`settings.email.testProblems.${result.problem}`)}</p>
      {result.detail !== null && (
        <p className="settings-email__detail">
          {t('settings.email.serverSaid')} <code>{result.detail}</code>
        </p>
      )}
    </div>
  );
}
