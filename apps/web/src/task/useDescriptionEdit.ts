// Acquire before opening, renew while editing, and release only after the last save settles.
// Who holds the editor is checked now and then while Descrição is open to someone who may edit it,
// never every second, and never while another tab of the task is shown.
import {
  DESCRIPTION_EDIT_HEARTBEAT_MS,
  descriptionEditResponse,
  type DescriptionEditResponse,
} from '@rr/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../api.js';
import { keys, taskQuery } from '../queries.js';

type SaveDescription = (
  description: string | null,
  version?: string,
  leaseId?: string,
) => void | Promise<boolean>;

/**
 * How often an open Descrição asks who is editing it, for the "X está editando" hint. Only a
 * hint: starting to edit asks the API, which refuses a second editor whatever the hint said.
 * Lease changes are not events, so the live socket does not carry them.
 */
export const DESCRIPTION_EDITOR_CHECK_MS = 10_000;
/** While someone else edits it, more often, so Editar opens again soon after they finish. */
export const DESCRIPTION_EDITOR_WAIT_MS = 3_000;

/**
 * `isShown`: Descrição is the task tab on screen. The editor's holder is asked for only then, and
 * not while this person edits (no one else can meanwhile).
 */
export function useDescriptionEdit(
  number: number,
  onSave: SaveDescription,
  canEdit = true,
  isShown = true,
) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [isEditing, setEditing] = useState(false);
  const [isStarting, setStarting] = useState(false);
  const [isFinishing, setFinishing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const own = useRef<string | null>(null);
  const starting = useRef(false);
  const finishing = useRef(false);
  const lost = useRef(false);
  const mounted = useRef(true);
  const saveCallback = useRef(onSave);
  saveCallback.current = onSave;
  const lastSave = useRef<Promise<boolean>>(Promise.resolve(true));
  const isWatching = isShown && canEdit && !isEditing;
  const lease = useQuery({
    queryKey: keys.descriptionEdit(number),
    queryFn: () => api.descriptionEditor(number),
    // Only the person who may edit, looking at Descrição, is told who edits it.
    enabled: isShown && canEdit,
    // No live event says the lease changed: Descrição shown again asks at once.
    staleTime: 0,
    refetchInterval: (query) => {
      if (!isWatching) return false;
      const someoneElseEdits = query.state.data?.editor && !own.current;
      return someoneElseEdits ? DESCRIPTION_EDITOR_WAIT_MS : DESCRIPTION_EDITOR_CHECK_MS;
    },
  });
  const show = (value: DescriptionEditResponse) =>
    client.setQueryData(keys.descriptionEdit(number), value);

  const release = async (leaseId: string) => {
    try {
      await api.releaseDescriptionEdit(number, leaseId);
    } finally {
      void client.invalidateQueries({ queryKey: keys.descriptionEdit(number) });
    }
  };
  const save: SaveDescription = (description, version) => {
    if (lost.current) return Promise.resolve(false);
    const result = Promise.resolve(
      saveCallback.current(description, version, own.current ?? undefined),
    ).then(
      (saved) => saved !== false,
      () => false,
    );
    lastSave.current = result;
    return result;
  };

  const start = async () => {
    if (starting.current || own.current) return;
    starting.current = true;
    setStarting(true);
    setProblem(null);
    const leaseId = crypto.randomUUID();
    try {
      const acquired = await api.acquireDescriptionEdit(number, leaseId);
      if (!mounted.current) {
        await release(leaseId);
        return;
      }
      own.current = leaseId;
      show(acquired);
      // Start from the saved description returned after ownership was acquired.
      await client.fetchQuery({ ...taskQuery(number), staleTime: 0 });
      if (mounted.current && own.current === leaseId) {
        lost.current = false;
        setEditing(true);
      }
    } catch (error) {
      if (own.current === leaseId) {
        own.current = null;
        void release(leaseId).catch(() => {});
      }
      if (mounted.current) {
        const other =
          error instanceof ApiError ? descriptionEditResponse.safeParse(error.details) : null;
        if (other?.success) show(other.data);
        else setProblem(error instanceof Error ? error.message : t('descriptionEdit.failed'));
      }
    } finally {
      starting.current = false;
      if (mounted.current) setStarting(false);
    }
  };

  const finish = async () => {
    const leaseId = own.current;
    if (!leaseId || finishing.current) return;
    finishing.current = true;
    setFinishing(true);
    try {
      // Blur/unmount may register the final autosave in this render's cleanup.
      await Promise.resolve();
      if (!(await lastSave.current)) return;
      await release(leaseId);
      if (own.current === leaseId) own.current = null;
      if (mounted.current) {
        setEditing(false);
        show({ editor: null });
      }
    } catch (error) {
      if (mounted.current)
        setProblem(error instanceof Error ? error.message : t('descriptionEdit.failed'));
    } finally {
      finishing.current = false;
      if (mounted.current) setFinishing(false);
    }
  };

  useEffect(() => {
    if (canEdit || !own.current) return;
    const leaseId = own.current;
    own.current = null;
    setEditing(false);
    queueMicrotask(() => {
      void lastSave.current.finally(() => release(leaseId)).catch(() => {});
    });
  }, [canEdit]);

  useEffect(() => {
    if (!isEditing) return;
    const renew = async () => {
      const leaseId = own.current;
      if (!leaseId || finishing.current) return;
      try {
        const updated = await api.renewDescriptionEdit(number, leaseId);
        if (mounted.current && own.current === leaseId) show(updated);
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 409 || finishing.current) return;
        lost.current = true;
        own.current = null;
        if (mounted.current) {
          setEditing(false);
          setProblem(t('descriptionEdit.expired'));
        }
        void client.invalidateQueries({ queryKey: keys.descriptionEdit(number) });
      }
    };
    const timer = window.setInterval(() => void renew(), DESCRIPTION_EDIT_HEARTBEAT_MS);
    const visible = () => {
      if (document.visibilityState === 'visible') void renew();
    };
    document.addEventListener('visibilitychange', visible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [isEditing, number]);

  useEffect(() => {
    mounted.current = true;
    const pageLeaves = () => {
      if (own.current) void release(own.current).catch(() => {});
    };
    window.addEventListener('pagehide', pageLeaves);
    return () => {
      mounted.current = false;
      window.removeEventListener('pagehide', pageLeaves);
      const leaseId = own.current;
      if (!leaseId) return;
      // A child's cleanup can register its autosave before this microtask runs.
      queueMicrotask(() => {
        void lastSave.current.finally(() => release(leaseId)).catch(() => {});
      });
    };
  }, [number]);

  return {
    isEditing,
    isStarting,
    isFinishing,
    problem,
    start,
    finish,
    save,
    blockedBy: own.current ? null : (lease.data?.editor ?? null),
    isReady: lease.isSuccess,
  };
}
