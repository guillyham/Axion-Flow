// Meu perfil (user request 2026-11-29): what each
// person sets about themself — Fuso horário, Língua, Foto — and the password change. The profile
// fields show to admins in Configurações › Usuários too (`profileFieldsBody` inside
// `updateUserBody`). Cargo, Na empresa desde, Telefone and Data de nascimento were taken out the
// same day ("all these are useless", migration 0038); the strict bodies now refuse them.
import { z } from 'zod';
import { cleanText } from '../text.js';
import { hasAnyField, nameInput, NO_FIELDS_MESSAGE } from './common.js';

/** The languages the app speaks. Only pt-BR for now; stored so more can come later. */
export const APP_LOCALES = ['pt-BR'] as const;
export type AppLocale = (typeof APP_LOCALES)[number];

/**
 * The photo: PNG, JPEG, WebP or GIF (read from the file's first bytes), at most 5 MB. An animated
 * GIF or WebP stays animated wherever the avatar shows (owner, 2026-12-03).
 */
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
export const PHOTO_CONTENT_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;
export type PhotoContentType = (typeof PHOTO_CONTENT_TYPES)[number];

/** Whether this runtime knows the IANA time zone (`America/Sao_Paulo`). */
export function isKnownTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

const timeZoneInput = z
  .string()
  .max(64)
  .refine(isKnownTimeZone, { error: 'Unknown time zone' })
  .nullable();

/**
 * The profile fields both forms send (Meu perfil, and Usuários for admins). Each is optional.
 * `timeZone: null` means the company's.
 */
export const profileFieldsBody = {
  timeZone: timeZoneInput.optional(),
};

/** `PATCH /me/profile`: the fields to change, at least one. Only one's own profile. */
export const updateMyProfileBody = z
  .strictObject({
    name: nameInput.optional(),
    email: z
      .string()
      .overwrite(cleanText)
      .toLowerCase()
      .pipe(z.union([z.literal(''), z.email().max(255)]))
      .transform((value) => (value === '' ? null : value))
      .nullable()
      .optional(),
    locale: z.enum(APP_LOCALES).optional(),
    ...profileFieldsBody,
  })
  .refine(hasAnyField, NO_FIELDS_MESSAGE);
export type UpdateMyProfileBody = z.input<typeof updateMyProfileBody>;

/** The profile fields as the API shows them (Meu perfil, and each person in Usuários). */
export const profileFieldsResponse = {
  /** The person's own; null means the company's (`companyTimeZone`). */
  timeZone: z.string().nullable(),
  /** Where the photo is (changes with every new photo, so it can be cached); null: initials. */
  photoUrl: z.string().nullable(),
};

/** `GET /me/profile`. */
export const myProfileResponse = z.object({
  id: z.string(),
  username: z.string(),
  name: z.string(),
  email: z.string().nullable(),
  locale: z.enum(APP_LOCALES),
  /** What "the company's" time zone is, for the Fuso field's default. */
  companyTimeZone: z.string(),
  ...profileFieldsResponse,
});
export type MyProfileResponse = z.infer<typeof myProfileResponse>;

/** Private, server-generated credentials. Only a browser session can retrieve its own pair. */
export const profileApiCredentialsResponse = z.object({
  appKey: z.string().regex(/^[a-f0-9]{32}$/),
  userToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});
export type ProfileApiCredentialsResponse = z.infer<typeof profileApiCredentialsResponse>;

/** Where a person's photo is served; `fileKey` in the address makes a new photo a new URL. */
export function photoUrlOf(userId: string, fileKey: string | null): string | null {
  return fileKey === null ? null : `/api/v1/users/${userId}/photo?v=${fileKey}`;
}
