// The label of a custom report's filter: the column's name in Portuguese when the screen knows it
// (reports.custom.columnLabels in pt-BR.json, common columns of the report views), otherwise the
// column's own words, `data_entrega` → "Data entrega".
import i18n from '../../i18n/index.js';

function humanised(column: string): string {
  const words = column.replaceAll('_', ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function columnLabel(column: string): string {
  return i18n.t(`reports.custom.columnLabels.${column}`, { defaultValue: humanised(column) });
}
