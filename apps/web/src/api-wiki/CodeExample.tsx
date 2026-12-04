// Readable code with copying of the exact source, independent of its visual syntax colours.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

function jsonTokens(value: string) {
  return value
    .split(
      /("(?:\\.|[^"\\])*"(?=\s*:)|"(?:\\.|[^"\\])*"|\b(?:true|false|null)\b|-?\b\d+(?:\.\d+)?\b)/g,
    )
    .map((token, index, parts) => {
      if (index % 2 === 0) return token;
      const kind = token.startsWith('"')
        ? /^\s*:/.test(parts[index + 1] ?? '')
          ? 'key'
          : 'string'
        : 'literal';
      return (
        <span key={index} className={`api-wiki__token--${kind}`}>
          {token}
        </span>
      );
    });
}

export function CodeExample({
  value,
  label,
  json = false,
}: {
  value: string;
  label?: string;
  json?: boolean;
}) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<'copied' | 'failed' | null>(null);
  return (
    <div className="api-wiki__example">
      <div className="api-wiki__code-toolbar">
        <span>{label ?? t('apiWiki.example')}</span>
        <button
          type="button"
          className="button button--outline"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
              setStatus('copied');
            } catch {
              setStatus('failed');
            }
          }}
        >
          {t('apiWiki.copy')}
        </button>
      </div>
      <pre>
        <code>{json ? jsonTokens(value) : value}</code>
      </pre>
      {status && <span role="status">{t(`apiWiki.${status}`)}</span>}
    </div>
  );
}
