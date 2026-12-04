// Copyable bot connection examples; credentials are never fetched or interpolated here.
import { useTranslation } from 'react-i18next';
import { CodeExample } from './CodeExample.js';
import {
  claudeMcpHttp,
  claudeMcpStdio,
  codexMcpHttp,
  codexMcpStdio,
  mcpToolNames,
} from './mcpExamples.js';
export function McpGuide() {
  const { t } = useTranslation();
  return (
    <section id="api-mcp" className="api-wiki__panel" aria-labelledby="api-mcp-title">
      <h2 id="api-mcp-title">{t('apiWiki.mcp.title')}</h2>
      <p>{t('apiWiki.mcp.intro')}</p>
      <p>{t('apiWiki.mcp.bot')}</p>
      <h3>{t('apiWiki.mcp.remote')}</h3>
      <p>{t('apiWiki.mcp.environment')}</p>
      <CodeExample label={t('apiWiki.mcp.codexHttp')} value={codexMcpHttp} />
      <CodeExample label={t('apiWiki.mcp.claudeHttp')} value={claudeMcpHttp} json />
      <details>
        <summary>{t('apiWiki.mcp.local')}</summary>
        <p>{t('apiWiki.mcp.localHint')}</p>
        <CodeExample label={t('apiWiki.mcp.codexLocal')} value={codexMcpStdio} />
        <CodeExample label={t('apiWiki.mcp.claudeLocal')} value={claudeMcpStdio} json />
        <p>{t('apiWiki.mcp.windows')}</p>
      </details>
      <h3>{t('apiWiki.mcp.tools')}</h3>
      <ul>
        {mcpToolNames.map((name) => (
          <li key={name}>
            <code>{name}</code> — {t(`apiWiki.mcp.toolDescription.${name}`)}
          </li>
        ))}
      </ul>
      <p>{t('apiWiki.mcp.limits')}</p>
      <p>{t('apiWiki.mcp.data')}</p>
    </section>
  );
}
