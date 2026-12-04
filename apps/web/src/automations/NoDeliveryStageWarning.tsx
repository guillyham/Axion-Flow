// Over the chain rules when the board has rules but no column to deliver to (deliveryStage.ts):
// the rules would never offer a next task. It points to where that is fixed, the column's
// ⋯ › Editar coluna on the board.
import { useTranslation } from 'react-i18next';

export function NoDeliveryStageWarning() {
  const { t } = useTranslation();
  return (
    <div className="automations__warning" role="status">
      <p className="automations__warning-text">{t('automations.noDeliveryStage')}</p>
      <p className="automations__hint">{t('automations.noDeliveryStageHow')}</p>
    </div>
  );
}
