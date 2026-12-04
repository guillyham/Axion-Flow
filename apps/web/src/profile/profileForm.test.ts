import type { MyProfileResponse } from '@rr/shared';
import { passwordProblem, profileChanges, profileDraftOf } from './profileForm.js';

const saved: MyProfileResponse = {
  id: '01JZ0000000000000000000000',
  username: 'felipe',
  name: 'Felipe',
  email: 'felipe@example.com',
  locale: 'pt-BR',
  companyTimeZone: 'America/Sao_Paulo',
  timeZone: null,
  photoUrl: null,
};

describe('profileChanges', () => {
  it('sends nothing when the form is as saved', () => {
    expect(profileChanges(saved, profileDraftOf(saved))).toEqual({});
  });

  it('sends only the fields that changed, trimmed', () => {
    const draft = { ...profileDraftOf(saved), name: '  Felipe Silva ', timeZone: 'America/Recife' };

    expect(profileChanges(saved, draft)).toEqual({
      name: 'Felipe Silva',
      timeZone: 'America/Recife',
    });
  });

  it('an emptied email is sent as null, which clears it', () => {
    const draft = { ...profileDraftOf(saved), email: ' ' };

    expect(profileChanges(saved, draft)).toEqual({ email: null });
  });

  it('the company time zone is sent as null', () => {
    const own = { ...saved, timeZone: 'America/Recife' };
    const draft = { ...profileDraftOf(own), timeZone: '' };

    expect(profileChanges(own, draft)).toEqual({ timeZone: null });
  });
});

describe('passwordProblem', () => {
  it('is null when everything is filled in and the two new ones match', () => {
    expect(passwordProblem({ current: 'velha', next: 'nova-senha-1', again: 'nova-senha-1' })).toBe(
      null,
    );
  });

  it('names what is wrong', () => {
    expect(passwordProblem({ current: '', next: 'nova-senha-1', again: 'nova-senha-1' })).toBe(
      'currentMissing',
    );
    expect(passwordProblem({ current: 'velha', next: 'curta', again: 'curta' })).toBe('tooShort');
    expect(passwordProblem({ current: 'velha', next: 'nova-senha-1', again: 'nova-senha-2' })).toBe(
      'mismatch',
    );
  });
});
