// Words people use for the same thing in task history, so "quais bugs?" also finds "Corrigir falha
// no envio". Each group lists words in their base form, folded (no accents, lower case); other
// forms (plurals, verb endings) are matched by the Portuguese stemmer (word-forms.ts). Extend the
// groups with the company's own vocabulary. Never group words that name different things, such
// as NF-e and NFS-e.
const SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ['erro', 'bug', 'falha', 'problema', 'defeito'],
  ['excluir', 'deletar', 'apagar', 'remover'],
  ['criar', 'cadastrar', 'incluir', 'adicionar'],
  ['alterar', 'editar', 'modificar'],
  ['lentidao', 'lento', 'lenta', 'desempenho', 'performance'],
  ['tela', 'pagina'],
  ['login', 'autenticacao'],
  ['relatorio', 'report'],
];

/** A plural ending a question word may carry beyond its group's base form ("bugs", "telas"). */
function isPluralOf(word: string, base: string): boolean {
  return word === `${base}s` || word === `${base}es`;
}

/** The other words of the folded word's group, or none. */
export function synonymsOf(word: string): string[] {
  const group = SYNONYM_GROUPS.find((members) =>
    members.some((member) => member === word || isPluralOf(word, member)),
  );
  if (!group) return [];
  return group.filter((member) => member !== word && !isPluralOf(word, member));
}
