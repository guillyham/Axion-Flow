// SQL functions the scale generator calls while it fills tables with INSERT … SELECT. They live in
// the loading connection's pg_temp schema, so they disappear with it and never reach the schema
// people read (CLAUDE.md, Readable database).
//
// Everything is derived from a row's number with hashint8extended, never random(): the same sizes
// always give the same rows, so two runs of the simulation compare like with like.
import type { PoolClient } from '@rr/db';

/** One connection checked out of the app's pool: pg_temp lives as long as it does. */
export type LoadConnection = PoolClient;

/** Plain Portuguese work vocabulary: titles, descriptions and comments are made of these words. */
// prettier-ignore
const WORDS = [
  'ajustar', 'relatório', 'cliente', 'pagamento', 'integração', 'cadastro', 'tela', 'login',
  'erro', 'validação', 'campanha', 'contrato', 'nota', 'fiscal', 'entrega', 'revisão',
  'proposta', 'orçamento', 'reunião', 'planilha', 'banco', 'dados', 'servidor', 'deploy',
  'layout', 'banner', 'site', 'aplicativo', 'pedido', 'estoque', 'fornecedor', 'boleto',
  'pix', 'cartão', 'conciliação', 'financeiro', 'marketing', 'vendas', 'suporte', 'chamado',
  'atendimento', 'mensagem', 'email', 'senha', 'acesso', 'permissão', 'usuário', 'perfil',
  'filtro', 'busca', 'exportação', 'importação', 'arquivo', 'anexo', 'imagem', 'vídeo',
  'texto', 'tradução', 'documentação', 'manual', 'treinamento', 'teste', 'homologação',
  'produção', 'correção', 'melhoria', 'nova', 'funcionalidade', 'versão', 'atualização',
  'migração', 'backup', 'segurança', 'auditoria', 'indicador', 'painel', 'gráfico', 'meta',
  'prazo', 'sprint', 'quadro', 'coluna', 'tarefa', 'projeto', 'equipe', 'gestão', 'compras',
  'jurídico', 'rh', 'folha', 'ponto', 'férias', 'benefício', 'logística', 'frete', 'rota',
  'transportadora', 'devolução', 'troca', 'garantia', 'catálogo', 'preço', 'desconto',
  'cupom', 'checkout', 'carrinho', 'frete', 'avaliação', 'pesquisa', 'formulário', 'agenda',
  'calendário', 'evento', 'notificação', 'lembrete', 'webhook', 'api', 'token', 'sso',
  'autenticação', 'federada', 'prefeitura', 'serviço', 'imposto', 'contabilidade', 'balanço',
  'conferir', 'enviar', 'aprovar', 'publicar', 'corrigir', 'criar', 'remover', 'revisar',
  'organizar', 'configurar', 'implementar', 'documentar', 'analisar', 'testar', 'migrar',
  'para', 'com', 'do', 'da', 'no', 'na', 'de', 'em', 'o', 'a', 'os', 'as', 'um', 'uma',
];

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Creates pg_temp.sim_* on this connection; they last as long as it does. */
export async function createScaleSqlHelpers(client: LoadConnection): Promise<void> {
  const vocabulary = `ARRAY[${WORDS.map((word) => `'${word}'`).join(',')}]::text[]`;
  await client.query(`
    -- A number in [0, size) that looks random but is the same on every run.
    CREATE FUNCTION pg_temp.sim_pick(n bigint, salt int, size bigint) RETURNS bigint
    LANGUAGE sql IMMUTABLE PARALLEL SAFE AS
    $$ SELECT abs(hashint8extended(n, salt)) % greatest(size, 1) $$;

    -- An id shaped like the app's ULIDs: the time first (so rows sort by when they were made,
    -- as newId() gives them), then 16 characters that keep it unique.
    CREATE FUNCTION pg_temp.sim_id(kind text, n bigint, at timestamptz) RETURNS char(26)
    LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
      SELECT string_agg(
               substr('${CROCKFORD}',
                 ((floor(extract(epoch FROM at) * 1000)::bigint >> (5 * (9 - i))) & 31)::int + 1, 1),
               '' ORDER BY i)
             || upper(substr(md5(kind || ':' || n), 1, 16))
      FROM generate_series(0, 9) AS i
    $$;

    -- The nth position key of a stage: 'd' and four base-62 digits, a valid key of
    -- packages/shared/src/position.ts, so moves can put tasks between them later.
    CREATE FUNCTION pg_temp.sim_position(n bigint) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
      SELECT 'd' || string_agg(substr('${BASE62}', ((n / (62 ^ (3 - i))::bigint) % 62)::int + 1, 1), '' ORDER BY i)
      FROM generate_series(0, 3) AS i
    $$;

    -- count words of the vocabulary, the same ones for the same n and salt.
    CREATE FUNCTION pg_temp.sim_words(n bigint, salt int, count int) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
      SELECT string_agg(
               (${vocabulary})[1 + pg_temp.sim_pick(n * 1024 + i, salt, ${WORDS.length})],
               ' ' ORDER BY i)
      FROM generate_series(1, greatest(count, 1)) AS i
    $$;
  `);
}
