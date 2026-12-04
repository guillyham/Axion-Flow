// Normalize conversational Portuguese without losing feature words or negation; explicit numbers win.
import { foldForSearch, parseSearchQuery, type SearchTerms } from '@rr/shared';
// Words that shape the question (who, when, a list, recent ones, "that one", "which of those
// talk about") but say nothing about its topic. A question made only of these is a follow-up
// (question-intent.ts); a pronoun read as a topic word would pull in unrelated tasks.
const CONVERSATION_WORDS =
  'teve tiveram tem ter houve existe existem somente apenas so mais outra outras outro outros essa esse essas esses isso este estes estas aquele aquela aquilo ela ele elas eles nela nele nelas neles dela dele delas deles nessa nesse nesta neste disso nisso recente recentes recentemente ultimo ultima ultimos ultimas melhoria melhorias mudanca mudancas alteracao alteracoes novidade novidades sobre relacionado relacionada relacionados relacionadas algum alguma alguns algumas todo toda todos todas liste listar lista quanto quantos quantas pelo pela pelos pelas sao ser fizemos fazer tambem ainda entao motivo motivos razao pq participou participaram dessa desse dessas desses desta deste destas destes daquela daquele daquelas daqueles nessas nesses nestas nestes entre dentre dentro mas agora fala falam falando menciona mencionam cita citam envolve envolvem trata tratam'.split(
    ' ',
  );
const QUESTION_WORDS = new Set([
  ...CONVERSATION_WORDS,
  ...'a ao aos as o os um uma uns umas e ou de da das do dos em no nos na nas por para com que qual quais quando onde quem como porque foi foram era eram esta estao estava estavam ha ja se me quero saber mostre mostrar tarefa tarefas feito feita feitos feitas fez fizeram trabalhou trabalharam entregue entregou entregaram implementado implementada implementados implementadas implementar desenvolvido desenvolvida corrigiu corrigido corrigida recurso funcionalidade'.split(
    ' ',
  ),
]);
/** True for a word that shapes a question rather than naming its topic ("quais", "fez", "da"). */
export function isQuestionWord(foldedWord: string): boolean {
  return QUESTION_WORDS.has(foldedWord);
}
const ACTION_STEMS: Record<string, string> = {
  implementado: 'implement',
  implementada: 'implement',
  implementados: 'implement',
  implementadas: 'implement',
  implementar: 'implement',
  desenvolvido: 'desenvolv',
  desenvolvida: 'desenvolv',
  corrigiu: 'corrig',
  corrigido: 'corrig',
  corrigida: 'corrig',
};
export function parseQuestion(query: string): SearchTerms {
  let taskNumber: number | null = null;
  for (const pattern of [/#\s*(\d{1,9})(?!\d)/g, /\b(\d{1,9})\b/g]) {
    for (const match of query.matchAll(pattern)) {
      if (Number(match[1]) > 0) {
        taskNumber = Number(match[1]);
        break;
      }
    }
    if (taskNumber !== null) break;
  }
  const words = [
    ...new Set(
      parseSearchQuery(query).words.map((word) => {
        const folded = foldForSearch(word);
        return ACTION_STEMS[folded] ?? folded;
      }),
    ),
  ]
    .filter((word) => !QUESTION_WORDS.has(word) && !/^\d+$/.test(word))
    .slice(0, 8);
  return { taskNumber, words };
}
