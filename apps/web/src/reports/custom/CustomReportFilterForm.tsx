// The filter form of a custom report, laid out like the built-in reports' (ReportFilters.tsx): a
// field per filter, the WHERE conditions that stay as the script wrote them ("Condições fixas do
// script"), then Restaurar filtros, Formato (Consultar na tela, Excel, CSV; a SelectField) and the
// button.
import type {
  CustomReportFilterValue,
  CustomReportFilterValues,
  CustomReportFilters,
} from '@rr/shared';
import { useTranslation } from 'react-i18next';
import { SelectField } from '../../components/SelectField.js';
import { CustomReportFilterField } from './CustomReportFilterField.js';

export type CustomReportFormat = 'screen' | 'xlsx' | 'csv';
const FORMATS: CustomReportFormat[] = ['screen', 'xlsx', 'csv'];

type Props = {
  screen: CustomReportFilters;
  values: CustomReportFilterValues;
  onChange: (values: CustomReportFilterValues) => void;
  onRestore: () => void;
  format: CustomReportFormat;
  onFormat: (format: CustomReportFormat) => void;
  canRun: boolean;
  pending: boolean;
  onSubmit: () => void;
};

function FixedConditions({ conditions }: { conditions: string[] }) {
  const { t } = useTranslation();
  if (conditions.length === 0) return null;
  return (
    <section className="custom-report__fixed" aria-label={t('reports.custom.filters.fixed')}>
      <h2 className="custom-report__subtitle">{t('reports.custom.filters.fixed')}</h2>
      <p className="custom-report__muted">{t('reports.custom.filters.fixedHint')}</p>
      <ul>
        {conditions.map((condition) => (
          <li key={condition}>
            <code>{condition}</code>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function CustomReportFilterForm({
  screen,
  values,
  onChange,
  onRestore,
  format,
  onFormat,
  canRun,
  pending,
  onSubmit,
}: Props) {
  const { t } = useTranslation();
  const change = (id: string, value: CustomReportFilterValue) =>
    onChange({ ...values, [id]: value });
  const formatChoices = FORMATS.map((value) => ({
    value,
    label: t(`reports.custom.formats.${value}`),
  }));
  return (
    <form
      className="reports__form"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <fieldset className="reports__controls" disabled={pending}>
        {screen.filters.length === 0 ? (
          <p className="custom-report__muted">{t('reports.custom.filters.none')}</p>
        ) : (
          <div className="reports__grid">
            {screen.filters.map((filter) => (
              <CustomReportFilterField
                key={filter.id}
                filter={filter}
                value={values[filter.id] ?? null}
                onChange={(value) => change(filter.id, value)}
              />
            ))}
          </div>
        )}
        <FixedConditions conditions={screen.fixedConditions} />
        <div className="reports__actions">
          {screen.filters.length > 0 && (
            <button className="button button--quiet" type="button" onClick={onRestore}>
              {t('reports.custom.filters.restore')}
            </button>
          )}
          <div className="reports__field">
            <label htmlFor="custom-report-format">{t('reports.custom.format')}</label>
            <SelectField
              id="custom-report-format"
              label={t('reports.custom.format')}
              value={format}
              choices={formatChoices}
              onChange={(value) => onFormat(value as CustomReportFormat)}
            />
          </div>
          <button className="button" disabled={pending || !canRun} type="submit">
            {t(
              pending
                ? 'reports.custom.generating'
                : format === 'screen'
                  ? 'reports.custom.consult'
                  : 'reports.custom.generate',
            )}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
