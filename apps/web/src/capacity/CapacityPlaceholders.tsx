// Grey shapes where a sprint's capacity will be, while it is on its way (owner, 2026-12-10:
// Capacidade and the Gráficos do sprint took long to show anything, and said only "Carregando…"
// meanwhile). They are the balance card's and the participant rows' own boxes with grey bars in
// them, so the dialog keeps its shape when the numbers come in. The bars are the board's
// (board.css `.skeleton`): they pulse only when motion is welcome. Screen readers hear one
// "Carregando a capacidade…" per part instead.
import { useTranslation } from 'react-i18next';
import './capacity.css';

/** About a dialog's worth of participant rows: the real number is not known yet. */
const PLACEHOLDER_PEOPLE = 4;

function Bar({ width }: { width: 'short' | 'medium' | 'full' }) {
  return <span className={`skeleton skeleton--line skeleton--${width}`} />;
}

/** One term of the subtraction: a grey figure over a grey label. */
function TermPlaceholder() {
  return (
    <div className="capacity-balance__term">
      <span className="skeleton capacity-placeholder__figure" />
      <span className="skeleton skeleton--line capacity-placeholder__label" />
    </div>
  );
}

/** The sprint balance card (SprintBalance.tsx) before its numbers come. */
export function SprintBalancePlaceholder() {
  const { t } = useTranslation();
  return (
    <section
      className="capacity-balance capacity-balance--placeholder"
      role="status"
      aria-label={t('capacity.loading')}
    >
      <div aria-hidden="true">
        <div className="capacity-balance__terms">
          <TermPlaceholder />
          <TermPlaceholder />
          <TermPlaceholder />
          <TermPlaceholder />
        </div>
        <div className="capacity-balance__bars">
          <span className="skeleton capacity-placeholder__bar" />
        </div>
        <div className="capacity-placeholder__table skeleton-stack">
          <Bar width="full" />
          <Bar width="medium" />
        </div>
      </div>
    </section>
  );
}

/** One participant's row (SprintCapacity.tsx) before its numbers come. */
function PersonPlaceholder() {
  return (
    <div className="capacity-person capacity-person--placeholder">
      <div className="capacity-person__row">
        <span />
        <span className="capacity-person__identity">
          <span className="skeleton capacity-placeholder__avatar" />
          <span className="skeleton-stack">
            <Bar width="medium" />
            <Bar width="short" />
          </span>
        </span>
        <Bar width="full" />
        <Bar width="full" />
        <Bar width="full" />
      </div>
    </div>
  );
}

/** The sprint's capacity before it comes: the balance card and a few participant rows. */
export function SprintCapacityPlaceholder() {
  const { t } = useTranslation();
  return (
    <section className="capacity-sprint" aria-busy="true">
      <SprintBalancePlaceholder />
      <div className="capacity-people-heading">
        <h4>{t('capacity.participants')}</h4>
      </div>
      <div className="capacity-people-list" aria-hidden="true">
        {Array.from({ length: PLACEHOLDER_PEOPLE }, (_, index) => (
          <PersonPlaceholder key={index} />
        ))}
      </div>
    </section>
  );
}
