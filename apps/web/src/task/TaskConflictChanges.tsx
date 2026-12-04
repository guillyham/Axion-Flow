// Focused description excerpts, with removed/added words and previews for visual-only changes.
import { useTranslation } from 'react-i18next';
import { RichTextEditor } from '../richText/RichTextEditor.js';
import { descriptionChanges, descriptionText, focusedTextDiff } from './conflictDiff.js';

export function TextConflictChanges({ before, after }: { before: string; after: string }) {
  const { t } = useTranslation();
  const parts = focusedTextDiff(before, after);
  if (parts.length === 0) return <span>{t('taskScreen.conflict.unchanged')}</span>;
  return (
    <span className="task-conflict-diff">
      {parts.map((part, index) => {
        if (part.kind === 'removed') return <del key={index}>{part.text}</del>;
        if (part.kind === 'added') return <mark key={index}>{part.text}</mark>;
        return <span key={index}>{part.text}</span>;
      })}
    </span>
  );
}

export function DescriptionConflictChanges({ before, after }: { before: string; after: string }) {
  const { t } = useTranslation();
  const changes = descriptionChanges(before, after);
  const preview = (html: string, label: string) => (
    <RichTextEditor
      label={label}
      placeholder=""
      value={html}
      isEditable={false}
      canTickWhileReading={false}
      onChange={() => {}}
    />
  );
  if (changes.length === 0) return <span>{t('taskScreen.conflict.unchanged')}</span>;
  return (
    <div className="task-conflict-diff__passages">
      {changes.map((change, index) => {
        const beforeText = descriptionText(change.before);
        const afterText = descriptionText(change.after);
        const hasVisualContent = /<(?:img|hr)\b/i.test(change.before + change.after);
        return (
          <div className="task-conflict-diff__passage" key={index}>
            {beforeText !== afterText && (
              <TextConflictChanges before={beforeText} after={afterText} />
            )}
            {(beforeText === afterText || hasVisualContent) && (
              <>
                <p className="task-conflict-diff__note">{t('taskScreen.conflict.presentation')}</p>
                {change.before && (
                  <div className="task-conflict-diff__removed-preview">
                    <small>{t('taskScreen.conflict.before')}</small>
                    {preview(change.before, t('taskScreen.conflict.before'))}
                  </div>
                )}
                {change.after && (
                  <div className="task-conflict-diff__added-preview">
                    <small>{t('taskScreen.conflict.after')}</small>
                    {preview(change.after, t('taskScreen.conflict.after'))}
                  </div>
                )}
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
