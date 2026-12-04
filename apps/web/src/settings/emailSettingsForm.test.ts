import type { EmailSettingsResponse } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import { bodyFrom, draftFrom, draftProblems, isChanged } from './emailSettingsForm.js';

const saved: EmailSettingsResponse = {
  isSaved: true,
  isEnabled: true,
  host: 'smtp.empresa.com',
  port: 587,
  security: 'starttls',
  username: 'rr@empresa.com',
  hasPassword: true,
  senderName: 'RR',
  senderAddress: 'nao-responda@empresa.com',
  replyToAddress: null,
  updatedAt: '2026-11-29T12:00:00.000Z',
};

describe('the e-mail settings form', () => {
  it('starts from the saved settings with no new password, and so is unchanged', () => {
    const draft = draftFrom(saved);

    expect(draft.newPassword).toBe('');
    expect(isChanged(draft, saved)).toBe(false);
    expect(draftProblems(draft)).toEqual([]);
  });

  it('keeps the saved password when no new one is typed, and sends a typed one', () => {
    const draft = draftFrom(saved);

    expect(bodyFrom(draft)).not.toHaveProperty('password');
    expect(bodyFrom({ ...draft, newPassword: 'nova' }).password).toBe('nova');
    expect(isChanged({ ...draft, newPassword: 'nova' }, saved)).toBe(true);
  });

  it('sends an empty user or reply-to as none, and the port as a number', () => {
    const body = bodyFrom({ ...draftFrom(saved), username: '  ', replyToAddress: '', port: '465' });

    expect(body).toMatchObject({ username: null, replyToAddress: null, port: 465 });
  });

  it('names each problem the server would refuse', () => {
    const draft = {
      ...draftFrom(saved),
      host: 'smtp://x',
      port: '70000',
      senderName: ' ',
      senderAddress: 'nao-responda',
      replyToAddress: 'suporte',
    };

    expect(draftProblems(draft)).toEqual([
      'host_invalid',
      'port_invalid',
      'sender_name_missing',
      'sender_address_invalid',
      'reply_to_invalid',
    ]);
    expect(draftProblems({ ...draftFrom(saved), host: '' })).toEqual(['host_missing']);
  });
});
