// Novo projeto, from Todos os projetos: its name, its client (the active ones), and when it starts
// and should be delivered. Saving opens the new project's page.
import type { CreateProjectBody } from '@rr/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { SelectBox } from '../components/SelectBox.js';
import { useModal } from '../components/useModal.js';
import { clientsQuery, keys } from '../queries.js';

export function NewProjectDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const modal = useModal(onClose);
  const headingId = useId();
  const clients = useQuery(clientsQuery);
  const [name, setName] = useState('');
  const [clientId, setClientId] = useState('');
  const [startsOn, setStartsOn] = useState('');
  const [desiredDueOn, setDesiredDueOn] = useState('');

  const create = useMutation({
    mutationFn: (body: CreateProjectBody) => api.createProject(body),
    onSuccess: async (project) => {
      await queryClient.invalidateQueries({ queryKey: keys.projectPages });
      await queryClient.invalidateQueries({ queryKey: keys.projects });
      onClose();
      void navigate({ to: '/projetos/$projectId', params: { projectId: project.id } });
    },
  });

  const isReady = name.trim() !== '' && clientId !== '';
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!isReady || create.isPending) return;
    create.mutate({
      name: name.trim(),
      clientId,
      startsOn: startsOn === '' ? null : startsOn,
      desiredDueOn: desiredDueOn === '' ? null : desiredDueOn,
    });
  };
  const activeClients = (clients.data ?? []).filter((client) => client.isActive);

  return (
    <dialog
      ref={modal.ref}
      className="modal project-dialog"
      aria-labelledby={headingId}
      onCancel={modal.onCancel}
    >
      <form className="modal__form" onSubmit={submit}>
        <div className="modal__header">
          <h2 className="modal__title" id={headingId}>
            {t('projects.newDialog.heading')}
          </h2>
        </div>
        <div className="modal__body">
          <label className="form-field">
            {t('projects.newDialog.name')}
            <input
              className="input"
              required
              maxLength={255}
              autoFocus
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="form-field">
            {t('projects.newDialog.client')}
            <SelectBox
              required
              value={clientId}
              onChange={(event) => setClientId(event.target.value)}
            >
              <option value="">{t('projects.newDialog.chooseClient')}</option>
              {activeClients.map((client) => (
                <option key={client.id} value={client.id}>
                  {client.name}
                </option>
              ))}
            </SelectBox>
          </label>
          <div className="project-dialog__dates">
            <label className="form-field">
              {t('projects.newDialog.startsOn')}
              <input
                className="input"
                type="date"
                value={startsOn}
                onChange={(event) => setStartsOn(event.target.value)}
              />
            </label>
            <label className="form-field">
              {t('projects.newDialog.desiredDueOn')}
              <input
                className="input"
                type="date"
                value={desiredDueOn}
                onChange={(event) => setDesiredDueOn(event.target.value)}
              />
            </label>
          </div>
          {create.isError && (
            <p className="error-text" role="alert">
              {t('projects.newDialog.failed', { message: create.error.message })}
            </p>
          )}
        </div>
        <div className="modal__footer">
          <button type="button" className="button button--ghost" onClick={onClose}>
            {t('dialog.cancel')}
          </button>
          <button type="submit" className="button" disabled={!isReady || create.isPending}>
            {t('projects.newDialog.submit')}
          </button>
        </div>
      </form>
    </dialog>
  );
}
