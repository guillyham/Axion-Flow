// A person's round avatar on the task screen: their photo (Meu perfil), or else their initials on
// their own colour (people.ts).
// Decorative: the name is always said next to it or in its container's label.
import { initials } from '../components/AppShell.js';
import { PersonPhoto } from '../components/PersonPhoto.js';
import { usePhotoUrl } from '../components/usePhotoUrl.js';
import { avatarColour } from './people.js';

export function Avatar({
  personId,
  name,
  size = 'small',
}: {
  personId: string;
  name: string;
  /**
   * small: 24px (Alocados, lists); stack: 22px (Seguidores); presence: 20px (who is here now);
   * comment: 30px (Comentários); title: 32px (the main assignee beside the task's title).
   */
  size?: 'small' | 'stack' | 'presence' | 'comment' | 'title';
}) {
  const photoUrl = usePhotoUrl(personId);
  return (
    <span
      className={`avatar avatar--${size}`}
      data-colour={avatarColour(personId)}
      aria-hidden="true"
    >
      <PersonPhoto url={photoUrl} fallback={initials(name)} />
    </span>
  );
}
