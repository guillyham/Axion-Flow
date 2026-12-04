// What "Buscar em tudo" understands in a query: task numbers, words, accents and case.
import { foldForSearch, highlightRanges, parseSearchQuery, SEARCH_QUERY_MAX } from './search.js';

function highlighted(text: string, words: string[]): string[] {
  return highlightRanges(text, words).map((range) => text.slice(range.start, range.end));
}

describe('parseSearchQuery', () => {
  it('reads a bare number as a task number', () => {
    expect(parseSearchQuery('58877')).toEqual({ taskNumber: 58877, words: ['58877'] });
  });

  it('reads a number after # as a task number, with or without a space', () => {
    expect(parseSearchQuery('#58877').taskNumber).toBe(58877);
    expect(parseSearchQuery('  # 58877 ').taskNumber).toBe(58877);
  });

  it('does not read a number inside other words as a task number', () => {
    expect(parseSearchQuery('build 7').taskNumber).toBeNull();
    expect(parseSearchQuery('58877 boleto').taskNumber).toBeNull();
    expect(parseSearchQuery('#0').taskNumber).toBeNull();
  });

  it('keeps the words as typed, accents included: the database folds them', () => {
    expect(parseSearchQuery('Alteração  de valor').words).toEqual(['Alteração', 'de', 'valor']);
  });

  it('drops boolean full-text operators and words too short for the index', () => {
    expect(parseSearchQuery('+boleto -"valor" a (x) ~PagamentoExemplo*').words).toEqual([
      'boleto',
      'valor',
      'PagamentoExemplo',
    ]);
  });

  it('reads at most SEARCH_QUERY_MAX characters', () => {
    const words = parseSearchQuery('ab '.repeat(SEARCH_QUERY_MAX)).words;
    expect(words.length).toBe(Math.ceil(SEARCH_QUERY_MAX / 3));
  });
});

describe('foldForSearch', () => {
  it('drops case and accents', () => {
    expect(foldForSearch('Alteração de VALOR, Ônibus')).toBe('alteracao de valor, onibus');
  });
});

describe('highlightRanges', () => {
  it('finds a word typed without accents in text that has them', () => {
    expect(
      highlighted('PagamentoExemplo Cliente Demo - Alteração de valor', ['alteracao']),
    ).toEqual(['Alteração']);
  });

  it('finds part of a word, in any case', () => {
    expect(highlighted('Vencimento de boletos', ['BOLETO'])).toEqual(['boleto']);
  });

  it('finds every occurrence of every word, sorted', () => {
    expect(highlighted('valor e valor do boleto', ['boleto', 'valor'])).toEqual([
      'valor',
      'valor',
      'boleto',
    ]);
  });

  it('merges matches that overlap', () => {
    expect(highlightRanges('boletos', ['bole', 'letos'])).toEqual([{ start: 0, end: 7 }]);
  });

  it('maps back to the original text when it is in decomposed form', () => {
    const decomposed = 'Alteração'.normalize('NFD');
    expect(highlighted(`x ${decomposed}`, ['alteracao'])).toEqual([decomposed]);
  });

  it('finds nothing when no word appears', () => {
    expect(highlightRanges('Boletos', ['valor'])).toEqual([]);
  });
});
