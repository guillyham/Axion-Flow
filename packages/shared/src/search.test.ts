// What "Buscar em tudo" understands in a query: task numbers, words, accents and case.
import {
  foldForSearch,
  highlightRanges,
  parseSearchQuery,
  phraseOf,
  SEARCH_QUERY_MAX,
  searchPhrase,
} from './search.js';

function highlighted(text: string, words: string[]): string[] {
  return highlightRanges(text, words).map((range) => text.slice(range.start, range.end));
}

describe('parseSearchQuery', () => {
  it('reads a bare number as a task number', () => {
    expect(parseSearchQuery('58877')).toEqual({
      taskNumber: 58877,
      words: ['58877'],
      phrase: '58877',
    });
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

  // Regression (owner report 2026-12-14): "NF-e" was searched as "nfe", a word the title
  // "RT NF-e - XML (Ajuste)" does not have, so typing that title did not find its task.
  it('keeps a hyphen inside a word, and drops one that stands alone or ends a word', () => {
    expect(parseSearchQuery('RT NF-e - XML (Ajuste) -nota-').words).toEqual([
      'RT',
      'NF-e',
      'XML',
      'Ajuste',
      'nota',
    ]);
  });

  it('keeps the whole query as a phrase, for ranking a title typed whole first', () => {
    expect(parseSearchQuery('  RT NF-e - XML (Ajuste) ').phrase).toBe('rt nf e xml ajuste');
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

describe('searchPhrase', () => {
  it('folds the text and keeps only its letters and digits, one space apart', () => {
    expect(searchPhrase('Revisão do Cálculo: ICMS (2025)!')).toBe('revisao do calculo icms 2025');
  });

  it('is the words in order when the terms were not typed as one query', () => {
    expect(phraseOf({ taskNumber: null, words: ['envio', 'NF-e'] })).toBe('envio nf e');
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

describe('numbers in a text', () => {
  it('are highlighted where they start, not inside a longer number', () => {
    const text = 'Atendimento 164290, tarefa 64290 e nota 000064290';

    expect(highlightRanges(text, ['64290'])).toEqual([
      { start: 27, end: 32 },
      { start: 44, end: 49 },
    ]);
  });
});
