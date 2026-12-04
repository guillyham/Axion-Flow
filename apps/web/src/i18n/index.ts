import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import ptBR from './pt-BR.json';

export const DEFAULT_LOCALE = 'pt-BR';

// pt-BR is the only locale for now; every UI string comes from pt-BR.json.
void i18n.use(initReactI18next).init({
  lng: DEFAULT_LOCALE,
  fallbackLng: DEFAULT_LOCALE,
  resources: { [DEFAULT_LOCALE]: { translation: ptBR } },
  interpolation: { escapeValue: false }, // React escapes already
  returnNull: false,
});

export default i18n;
