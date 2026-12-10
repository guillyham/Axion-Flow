// Placeholders the board draws while its data is on its way, so it shows its shape at once
// instead of waiting (owner request 2026-12-09: big boards took too long to open). A column whose
// tasks have not come shows grey cards in the shape of its layout (cards, Backlog rows or done
// boxes); a count not known yet shows a grey pill, never a 0; and before the board itself has
// come, a few grey columns stand where its columns will be. They are the cards' own boxes, so they
// keep the cards' edges and shadows in light mode, and they pulse only when motion is welcome
// (board.css, `prefers-reduced-motion`). Screen readers hear one "Carregando…" per part instead.
import { useTranslation } from 'react-i18next';

/** How a column lays out its tasks (Column.tsx): Backlog rows, done boxes, or cards. */
export type SkeletonLayout = 'backlog' | 'done' | 'cards';

/** How many placeholders each layout shows: about a screen's worth, not the real number. */
const PLACEHOLDERS: Record<SkeletonLayout, number> = { cards: 4, backlog: 6, done: 5 };

/** A grey bar standing for a line of text; `width` as a share of the line. */
function Bar({ width = 'full' }: { width?: 'short' | 'medium' | 'full' }) {
  return <span className={`skeleton skeleton--line skeleton--${width}`} />;
}

function CardPlaceholder() {
  return (
    <div className="card card--skeleton">
      <div className="card__body skeleton-stack">
        <Bar width="short" />
        <Bar />
        <Bar width="medium" />
      </div>
    </div>
  );
}

function RowPlaceholder() {
  return (
    <div className="row row--skeleton">
      <div className="skeleton-stack">
        <Bar />
        <Bar width="medium" />
      </div>
    </div>
  );
}

function DonePlaceholder() {
  return (
    <div className="done-row done-row--skeleton">
      <Bar width="short" />
      <Bar width="medium" />
    </div>
  );
}

const placeholderOf: Record<SkeletonLayout, () => React.ReactNode> = {
  cards: CardPlaceholder,
  backlog: RowPlaceholder,
  done: DonePlaceholder,
};

/** The placeholders of one column while its first page is on its way. */
export function ColumnSkeleton({
  layout,
  stageName,
}: {
  layout: SkeletonLayout;
  stageName: string;
}) {
  const { t } = useTranslation();
  const Placeholder = placeholderOf[layout];
  return (
    <div
      className="column__skeleton"
      role="status"
      aria-label={t('column.loading', { stage: stageName })}
    >
      {Array.from({ length: PLACEHOLDERS[layout] }, (_, index) => (
        <div key={index} aria-hidden="true">
          <Placeholder />
        </div>
      ))}
    </div>
  );
}

/** A column's count while it is not known yet. */
export function CountSkeleton() {
  const { t } = useTranslation();
  return (
    <>
      <span className="skeleton skeleton--count" aria-hidden="true" />
      <span className="visually-hidden">{t('column.countLoading')}</span>
    </>
  );
}

/** How many grey columns stand in for a board not loaded yet. */
const BOARD_PLACEHOLDER_COLUMNS = 5;

/** The board before it has come: grey columns with grey cards, in the board's own place. */
export function BoardSkeleton() {
  const { t } = useTranslation();
  return (
    <div className="board-area">
      <main className="board board--skeleton" role="status" aria-label={t('board.loading')}>
        {Array.from({ length: BOARD_PLACEHOLDER_COLUMNS }, (_, index) => (
          <section key={index} className="column" aria-hidden="true">
            <header className="column__header">
              <div className="column__title-row">
                <span className="skeleton skeleton--title" />
              </div>
            </header>
            <div className="column__body">
              <div className="column__skeleton">
                {Array.from({ length: PLACEHOLDERS.cards }, (_, card) => (
                  <CardPlaceholder key={card} />
                ))}
              </div>
            </div>
          </section>
        ))}
      </main>
    </div>
  );
}
