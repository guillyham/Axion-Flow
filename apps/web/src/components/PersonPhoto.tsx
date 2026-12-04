// The photo inside a round avatar, filling it, when the person has one (Meu perfil); otherwise
// the initials the avatar was given. Decorative like the avatar: the name is said beside it.
import { useState, type ReactNode } from 'react';

export function PersonPhoto({ url, fallback }: { url: string | null; fallback: ReactNode }) {
  // A photo that fails to load (removed a moment ago) falls back to the initials.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (url === null || url === failedUrl) return <>{fallback}</>;
  return <img className="avatar__photo" src={url} alt="" onError={() => setFailedUrl(url)} />;
}
