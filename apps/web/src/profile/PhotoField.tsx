// Meu perfil › Foto: the round avatar as it will look, with "Escolher foto" (or "Trocar foto") and
// "Remover foto" under it, a column beside Nome and E-mail. A chosen file shows at once (a local
// preview); it is sent with Salvar, like the rest of the form. The server checks the bytes; here
// only the size is checked early.
import { MAX_PHOTO_BYTES, PHOTO_CONTENT_TYPES } from '@rr/shared';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { initials } from '../components/AppShell.js';
import { PersonPhoto } from '../components/PersonPhoto.js';

/** What Salvar should do with the photo. */
export type PhotoChoice = { kind: 'keep' } | { kind: 'new'; file: File } | { kind: 'remove' };

/** An object URL for the file while it is shown, released afterwards. */
function usePreviewUrl(file: File | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (file === null) {
      setUrl(null);
      return;
    }
    const created = URL.createObjectURL(file);
    setUrl(created);
    return () => URL.revokeObjectURL(created);
  }, [file]);
  return url;
}

export function PhotoField({
  name,
  savedUrl,
  choice,
  onChoose,
}: {
  name: string;
  savedUrl: string | null;
  choice: PhotoChoice;
  onChoose: (choice: PhotoChoice) => void;
}) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const [tooLarge, setTooLarge] = useState(false);
  const previewUrl = usePreviewUrl(choice.kind === 'new' ? choice.file : null);
  const shownUrl = choice.kind === 'new' ? previewUrl : choice.kind === 'remove' ? null : savedUrl;

  const onFile = (file: File | undefined) => {
    if (input.current) input.current.value = '';
    if (!file) return;
    const isTooLarge = file.size > MAX_PHOTO_BYTES;
    setTooLarge(isTooLarge);
    if (!isTooLarge) onChoose({ kind: 'new', file });
  };

  return (
    <div className="profile-photo">
      <span
        className="avatar profile-photo__avatar"
        role="img"
        aria-label={t('profile.photo.preview')}
      >
        <PersonPhoto url={shownUrl} fallback={initials(name)} />
      </span>
      <input
        ref={input}
        className="visually-hidden"
        type="file"
        accept={PHOTO_CONTENT_TYPES.join(',')}
        tabIndex={-1}
        aria-hidden="true"
        data-testid="photo-input"
        onChange={(event) => onFile(event.target.files?.[0])}
      />
      <button
        type="button"
        className="profile-photo__link"
        aria-describedby={hintId}
        onClick={() => input.current?.click()}
      >
        {shownUrl === null ? t('profile.photo.choose') : t('profile.photo.change')}
      </button>
      {shownUrl !== null && (
        <button
          type="button"
          className="profile-photo__link"
          onClick={() => onChoose(savedUrl === null ? { kind: 'keep' } : { kind: 'remove' })}
        >
          {t('profile.photo.remove')}
        </button>
      )}
      <p className="profile-photo__hint" id={hintId}>
        {t('profile.photo.hint')}
      </p>
      {tooLarge && (
        <p className="error-text profile-photo__problem" role="alert">
          {t('profile.photo.tooLarge')}
        </p>
      )}
    </div>
  );
}
