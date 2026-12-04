// Saving the new-task form: `POST /tasks`, then what can only be sent once the task exists: each
// file picked or dropped (`POST /tasks/:number/attachments`, the same upload as the task's Anexos),
// the images pasted into the description, the tags (`PUT /tasks/:number/tags`) and each follower
// (`POST /tasks/:number/followers`). Something that fails then does not undo the task: the form
// says what failed instead.
import type { AttachmentResponse, CreateTaskBody, TaskWriteResponse } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { ownWrites } from '../live/ownWrites.js';
import { keys } from '../queries.js';
import { replaceDraftImages, type DraftInlineImage } from '../richText/draftInlineImages.js';

export type SavedTask = {
  task: TaskWriteResponse;
  /** What could not be put on the task after it was created, one sentence each; empty if none. */
  problems: string[];
};

type SaveInput = {
  body: CreateTaskBody;
  files: readonly File[];
  inlineImages?: readonly DraftInlineImage[];
  tagIds?: readonly string[];
  /** The followers, with their names for a sentence saying who could not be added. */
  followers?: readonly { id: string; name: string }[];
};

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function sendFiles(t: TFunction, taskNumber: number, files: readonly File[]) {
  const problems: string[] = [];
  for (const file of files) {
    try {
      await api.uploadAttachment(taskNumber, file);
    } catch (error) {
      problems.push(t('attachments.failed', { name: file.name, message: messageOf(error) }));
    }
  }
  return problems;
}

/** Uploads the images the description refers to, then writes their links into it. */
async function sendInlineImages(
  t: TFunction,
  task: TaskWriteResponse,
  originalDescription: string,
  inlineImages: readonly DraftInlineImage[],
): Promise<{ task: TaskWriteResponse; problems: string[] }> {
  const problems: string[] = [];
  const draft = new DOMParser().parseFromString(originalDescription, 'text/html');
  const referenced = new Set(
    [...draft.querySelectorAll('img[data-draft-image]')].map((image) =>
      image.getAttribute('data-draft-image'),
    ),
  );
  const uploaded = new Map<string, AttachmentResponse>();
  for (const image of inlineImages.filter((image) => referenced.has(image.id))) {
    try {
      uploaded.set(image.id, await api.uploadAttachment(task.number, image.file));
    } catch (error) {
      problems.push(t('attachments.failed', { name: image.file.name, message: messageOf(error) }));
    }
  }
  if (uploaded.size === 0) return { task, problems };
  try {
    const updated = await api.updateTask(task.number, {
      description: replaceDraftImages(originalDescription, uploaded),
      ...(task.version ? { expectedVersion: task.version } : {}),
    });
    return { task: updated, problems };
  } catch (error) {
    problems.push(t('newTask.inlineImagesFailed', { message: messageOf(error) }));
    return { task, problems };
  }
}

async function sendTagsAndFollowers(
  t: TFunction,
  taskNumber: number,
  tagIds: readonly string[],
  followers: readonly { id: string; name: string }[],
) {
  const problems: string[] = [];
  if (tagIds.length > 0) {
    try {
      await api.setTaskTags(taskNumber, { tagIds: [...tagIds] });
    } catch (error) {
      problems.push(t('newTask.tagsFailed', { message: messageOf(error) }));
    }
  }
  for (const follower of followers) {
    try {
      await api.addTaskFollower(taskNumber, follower.id);
    } catch (error) {
      problems.push(
        t('newTask.followerFailed', { name: follower.name, message: messageOf(error) }),
      );
    }
  }
  return problems;
}

export function useSaveNewTask() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      body,
      files,
      inlineImages = [],
      tagIds = [],
      followers = [],
    }: SaveInput): Promise<SavedTask> => {
      const originalDescription = body.description ?? '';
      const created = await api.createTask({
        ...body,
        description: replaceDraftImages(originalDescription, new Map()),
      });
      const fileProblems = await sendFiles(t, created.number, files);
      const images = await sendInlineImages(t, created, originalDescription, inlineImages);
      const extraProblems = await sendTagsAndFollowers(t, created.number, tagIds, followers);
      return {
        task: images.task,
        problems: [...fileProblems, ...images.problems, ...extraProblems],
      };
    },
    onSuccess: ({ task }) => {
      ownWrites.rememberBoardsReloaded([task.number], [task.boardId]);
      void queryClient.invalidateQueries({ queryKey: keys.boardTasks(task.boardId) });
    },
  });
}
