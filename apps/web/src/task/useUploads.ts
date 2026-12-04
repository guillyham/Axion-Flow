// Files being sent to a task (spec §21; plan Decision 4). Each file is uploaded as soon as it is
// picked (`POST /tasks/:number/attachments`) and shows as "enviando…" until the server answers.
// A file over its type's limit is refused before anything is sent. The comment form keeps files to
// send their ids with the comment; the Anexos part lets them go, since its list shows them.
import type { AttachmentResponse } from '@rr/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../api.js';
import { fileLimitLabel, isTooLarge } from './fileSize.js';
import { reloadCommentsAndFiles } from './reloadCommentsAndFiles.js';

export type Upload = {
  localId: string;
  fileName: string;
  sizeBytes: number;
  /** Set once the server has the file. */
  attachment: AttachmentResponse | null;
};

export type Uploads = {
  /** Files still being sent, then (when kept) the sent ones. */
  items: Upload[];
  isSending: boolean;
  /** Why the last refused or failed file was not sent. */
  problem: string | null;
  add(files: Iterable<File>): void;
  /** Takes a file off; one already sent is deleted from the task. */
  remove(localId: string): void;
  /** Forgets every file (they are on a comment now). */
  clear(): void;
};

let nextLocalId = 0;

export function useUploads(taskNumber: number, { keepSent }: { keepSent: boolean }): Uploads {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [items, setItems] = useState<Upload[]>([]);
  const [problem, setProblem] = useState<string | null>(null);

  const refreshFiles = () => reloadCommentsAndFiles(queryClient, [taskNumber], ['files']);

  const whyRefused = (file: File, error: unknown): string => {
    if (error instanceof ApiError && error.code === 'file_too_large') {
      return t('attachments.tooLarge', { name: file.name, limit: fileLimitLabel(file) });
    }
    if (error instanceof ApiError && error.code === 'empty_file') {
      return t('attachments.empty', { name: file.name });
    }
    const message = error instanceof Error ? error.message : String(error);
    return t('attachments.failed', { name: file.name, message });
  };

  const send = async (file: File, localId: string) => {
    try {
      const attachment = await api.uploadAttachment(taskNumber, file);
      setItems((current) =>
        keepSent
          ? current.map((item) => (item.localId === localId ? { ...item, attachment } : item))
          : current.filter((item) => item.localId !== localId),
      );
      refreshFiles();
    } catch (error) {
      setItems((current) => current.filter((item) => item.localId !== localId));
      setProblem(whyRefused(file, error));
    }
  };

  const add = (files: Iterable<File>) => {
    setProblem(null);
    for (const file of files) {
      if (isTooLarge(file.size, file.name, file.type)) {
        setProblem(t('attachments.tooLarge', { name: file.name, limit: fileLimitLabel(file) }));
        continue;
      }
      nextLocalId += 1;
      const localId = `upload-${nextLocalId}`;
      const upload = { localId, fileName: file.name, sizeBytes: file.size, attachment: null };
      setItems((current) => [...current, upload]);
      void send(file, localId);
    }
  };

  const remove = (localId: string) => {
    const item = items.find((candidate) => candidate.localId === localId);
    setItems((current) => current.filter((candidate) => candidate.localId !== localId));
    if (item?.attachment) {
      void api.deleteAttachment(item.attachment.id).then(refreshFiles, refreshFiles);
    }
  };

  return {
    items,
    isSending: items.some((item) => item.attachment === null),
    problem,
    add,
    remove,
    clear: () => setItems([]),
  };
}
