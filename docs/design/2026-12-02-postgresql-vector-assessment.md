# PostgreSQL e busca vetorial de tarefas — avaliação, 02/12/2026

## Decisão proposta

PostgreSQL com pgvector é uma opção viável. A troca completa do banco exige uma migração de
produto, não apenas substituir a conexão. **Nenhuma conversão foi executada nesta entrega.**
O aplicativo continua usando MySQL; a migration `0048_holidays` é exclusivamente para feriados.

Recomendo primeiro validar a busca semântica com um índice derivado das tarefas, mantendo o
MySQL como fonte dos dados. Depois do teste de qualidade, latência e custo, decidir se vale
migrar todo o banco. Esse protótipo também precisa de autorização antes de ser implementado.

| Alternativa | Benefício | Custo e limite |
| --- | --- | --- |
| Migrar tudo para PostgreSQL + pgvector | Dados, permissões e vetores consultáveis no mesmo banco; transações únicas | Portar schema, consultas, relatórios SQL, importador, testes e operação; maior risco de regressão |
| MySQL + PostgreSQL como índice vetorial derivado | Testar relevância sem converter o sistema; reconstruir o índice a partir da origem | Segundo serviço, consistência eventual, monitoramento e revalidação de acesso na origem |
| Manter apenas busca textual atual | Sem serviço adicional | Não atende busca por significado e similaridade entre tarefas |

## O que o código atual exige portar

Inventário antes desta entrega: 21 módulos de schema com `drizzle-orm/mysql-core`, 48 migrations
SQL anteriores ao novo calendário e 53 arquivos encontrados por uma busca de construções
específicas de MySQL. São indicadores de superfície de trabalho, não estimativas de prazo.

| Área | Situação atual | Trabalho necessário |
| --- | --- | --- |
| Driver e schema | `packages/db/src/client.ts`: mysql2, MySql2Database; Drizzle `dialect: mysql` | Driver PostgreSQL, `pg-core`, resultados de `execute`, erros de unicidade, pools e inicialização |
| Tipos | ULIDs char(26), enums, boolean, JSON e datetime(3) em UTC | Definir equivalências, precisão, ordenação e índices; conferir todos os defaults e constraints |
| Transações | Comandos + eventos na mesma transação, locks e worker com SKIP LOCKED | Preservar atomicidade, ordem de locks, exclusão mútua e retries de deadlock |
| Busca | FULLTEXT ngram, MATCH/AGAINST e fallback LIKE | Redesenhar busca textual e índices; testar números, termos curtos, acentos e português |
| Ordenação | utf8mb4_0900_ai_ci ignora acento e caixa | Definir collation/normalização equivalente e verificar unicidade, paginação e cursores |
| SQL específico | FORCE INDEX, JSON_EXTRACT, DATE_FORMAT, CONVERT_TZ e casts | Revisar cada expressão e medir planos; não presumir que SQL bruto será traduzido pelo ORM |
| Tempo e relatórios | `counted_timer_seconds`, `report_*`, offsets de fuso e permissões do leitor SQL | Reimplementar função/visões/grants e garantir paridade em turnos, almoço, férias, feriados e DST |
| Migrações | Histórico incremental MySQL | Baseline separado para PostgreSQL; preservar histórico e caminho de upgrade MySQL |
| Ambiente | mysql-memory-server, MySQL persistente no dev, verificações de versão, fixtures e importação | Novo ambiente de dev/testes, backups, restore, deployment e documentação |

O Drizzle configura MySQL e PostgreSQL como dialetos distintos; mudar o dialeto exige adaptar
schema e migrações. [Configuração oficial do Drizzle](https://orm.drizzle.team/docs/drizzle-config-file).

## Modelo para o primeiro teste vetorial

- Indexar inicialmente título e texto simples da descrição sanitizada. Não incluir anexos,
  OCR ou comentários sem um requisito separado.
- Guardar empresa, tarefa, versão da origem, hash do conteúdo, modelo, dimensão e versão do
  processamento. Se necessário, dividir descrições longas em partes com posição e identidade.
- Definir idioma, provedor de embeddings, retenção e tratamento de credenciais/dados pessoais
  presentes em descrições antes de enviar conteúdo para qualquer serviço externo.
- Fazer backfill com cursor e lotes. Usar o outbox existente para atualizações incrementais,
  exclusões e reconstrução. Processamento idempotente, retries e versões impedem que um evento
  antigo substitua um vetor mais novo.
- Manter busca textual e busca vetorial como sinais separados na avaliação; números de tarefa
  e termos exatos continuam importantes. Comparar uma combinação dos sinais em consultas reais.

**Acesso:** nenhuma tarefa invisível pode aparecer em resultados, trechos ou contexto enviado a
um modelo. Revalidar candidatos com as regras atuais de `packages/db/src/visibility.ts`, inclusive
empresa, quadro e projeto, antes de devolver conteúdo. Metadados de acesso no índice podem
estar atrasados após uma alteração de permissão. Evitar resultados e contagens que revelem
existência de tarefas privadas. Testar remoção de acesso e exclusão enquanto a fila está atrasada.

Em uma eventual migração completa, RLS pode ser uma camada adicional, com testes usando o papel
real da aplicação: donos de tabela e papéis privilegiados podem contornar políticas. Ela não
substitui a tradução das regras atuais. [Documentação oficial de RLS](https://www.postgresql.org/docs/current/ddl-rowsecurity.html).

## Índices, volume e critérios de aceitação

Começar com distância exata como referência de qualidade. O pgvector oferece busca exata e
índices aproximados HNSW/IVFFlat. Em busca aproximada, filtros podem ser aplicados depois da
varredura do índice, reduzindo os resultados encontrados; varreduras iterativas ajudam, com
limites e custo a medir. Empresa e permissões precisam fazer parte do benchmark, não apenas
consultas sem filtro. [Documentação do pgvector](https://github.com/pgvector/pgvector).

Exemplo de ordem de grandeza, **sem afirmar volume atual do banco**: 58.554 vetores de 1.536
float32 ocupam cerca de 343 MiB só nos números. Em 3.072 dimensões, cerca de 686 MiB. Índices,
metadados, versões e múltiplas partes por tarefa aumentam esse total. O modelo e o particionamento
devem ser escolhidos com base em medição, não nesse exemplo.

Antes de recomendar produção, registrar:

- Relevância com perguntas reais em português e tarefas relacionadas conhecidas; comparar com
  a busca atual e a referência exata.
- Recall e quantidade útil de resultados sob filtros restritivos de empresa, quadro e acesso.
- Latência p50/p95, custo de geração, armazenamento e atualização; velocidade de backfill.
- Atraso da fila, exclusão efetiva e recuperação após falha, sem vazamento de conteúdo.

## Se a decisão posterior for converter todo o banco

1. Criar ambiente PostgreSQL separado, baseline e conversão reproduzível. Não executar migrations
   MySQL contra PostgreSQL nem substituir o banco local durante a avaliação.
2. Portar schema/driver, consultas e rotinas. Rodar os contratos de domínio, concorrência,
   permissões, importação e exportação nos dois bancos com os mesmos casos.
3. Ensaiar cópia preservando IDs, eventos e ledger de tempo. Conferir contagens, relações,
   checksums, totais de duração, datas, ordenação, busca e relatórios legíveis.
4. Definir corte com janela de escrita suspensa ou CDC projetado e testado. Evitar duas fontes
   graváveis sem uma estratégia explícita de reconciliação.
5. Ensaiar backup/restore, rollback e critérios de aceite antes do corte. Depois que PostgreSQL
   receber novas escritas, voltar ao snapshot MySQL exige reconciliá-las; restaurar o snapshot
   sozinho perderia essas mudanças.

Próxima decisão necessária: aprovar um protótipo de índice derivado ou um projeto de migração
completa. A entrega atual não instala PostgreSQL, pgvector, provedor de embeddings ou fila nova.
