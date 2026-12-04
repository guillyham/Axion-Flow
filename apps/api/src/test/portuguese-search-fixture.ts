// Synthetic relevance examples only; no imported/company text.
export const documents = [
  'Autenticação federada via provedor corporativo e entrada única SSO, sem digitar a senha novamente.',
  'Correção da emissão de notas fiscais de serviços e rejeição no envio de NFS-e à prefeitura.',
  'Redução do tempo de resposta das consultas SQL por índices compostos e otimização de banco de dados.',
  'Recuperação de acesso: envio de ligação para redefinir a palavra-passe esquecida por e-mail.',
  'Integração de pagamentos recorrentes Pix automático com autorização e webhook bancário.',
  'Anexar arquivos e colar imagens na descrição da tarefa.',
  'Calendário de feriados municipais e férias para descontar a jornada esperada.',
  'Notificações por correio eletrônico quando uma tarefa é entregue.',
  'Permissões de acesso aos quadros privados para integrantes de equipes.',
  'Exportar relatório de horas trabalhadas por cliente em planilha Excel.',
];
export const queries = [
  'entrar com a conta da empresa sem precisar de outra senha',
  'a prefeitura está recusando a nota de serviço',
  'busca no banco ficou muito lenta',
  'esqueci minha senha e preciso trocar',
  'cobrança bancária periódica autorizada pelo cliente',
  'incluir uma captura de tela no texto',
  'dias sem expediente não deveriam gerar horas faltantes',
  'avisar por email quando o trabalho termina',
  'quem pode enxergar um quadro restrito',
  'baixar os apontamentos dos clientes para o Excel',
];

/**
 * Synthetic fiscal-note history for list answers and follow-ups. Titles spell the feature the way
 * people do ("NFS-e", "NFSe"), and one description pastes an XML path and a JSON error mid-text,
 * like the real descriptions the history assistant has to read around.
 */
export const fiscalNoteTasks = [
  {
    title: 'Enviar observações na NFS-e',
    description:
      '<p>Enviar o campo de informações complementares na NFS-e do padrão nacional.</p><p>Alterações: - Adicionar campo no XML: /DPS/infDPS/serv/infoCompl/xInfComp =&gt; NotaCab.TextoExtra; - Limpar espaços repetidos.</p><p>O campo só é enviado quando possui conteúdo.</p>',
  },
  {
    title: 'Corrigir rejeição da NFSe na prefeitura',
    description:
      '<p>A prefeitura rejeitava a nota de serviço por causa do código do município.</p><p>Exemplo de resposta: { "code": "ERR042", "message": "Requisição inválida", "details": null }</p>',
  },
  {
    title: 'Melhorar o envio em lote da NFS-e',
    description:
      '<p>O envio em lote passa a respeitar o limite de notas por lote da prefeitura.</p>',
  },
  {
    title: 'Atualizar integração com a API de cadastro',
    description:
      '<p>Atualizar a consulta de crédito.</p><p>Resposta de erro: { "message": "Invalid mandatory parameters" }</p>',
  },
];

/** A description that is mostly pasted code around one sentence of prose. */
export const noisyDescription = [
  'Contexto: a nota fiscal de serviço precisa enviar as informações complementares.',
  '{ "apiErrorCode": "401.09", "description": "Invalid mandatory parameters", "details": null }',
  '/DPS/infDPS/serv/infoCompl/xInfComp => NotaCab.TextoExtra',
  'Depois do envio, a nota aparece no portal da prefeitura com o texto complementar.',
].join(' ');
