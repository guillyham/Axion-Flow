# O banco de dados para planilhas e relatórios

PostgreSQL (17 ou mais recente) é o único servidor. O perfil Docker opcional `with-postgres` usa
`pgvector/pgvector:pg17`; `with-mysql` continua como alias de compatibilidade, sem iniciar MySQL.
A instalação normal usa PostgreSQL externo e um papel restrito às visões. Uma instalação nova cria
o banco inteiro com `packages/db/migrations/0000_baseline.sql`: cada tabela já nasce com suas
colunas, tipos, índices e restrições finais, junto com 39 visões `report_*`; as migrações seguintes
levam o total a 47. Bancos criados antes de 2026-12-04 passaram pela cadeia antiga de migrações
(`0001_baseline` … `0017_custom_reports`, guardada em `packages/db/migrations-retired-chain/`) e
chegam exatamente ao mesmo esquema, com as colunas na mesma ordem; quem desenvolve encontra os
detalhes em
[development.md](development.md#migrations). Os números de migrações citados abaixo são
referências históricas, à cadeia antiga do PostgreSQL ou ao arquivo MySQL, que não é executado.
O banco MySQL antigo não é atualizado nem removido automaticamente: a instalação nova recebe a
reimportação depois do merge.

`pnpm export:public` copia somente código rastreado; nunca lê o banco, `.data/` ou credenciais.

Qualquer pessoa da empresa pode montar suas próprias planilhas e relatórios direto do banco de
dados do Project RR, sem pedir a um desenvolvedor. Para isso o banco tem uma camada feita para
ser lida por pessoas: as **visões `report_*`**. Elas mostram as tarefas, as pessoas, os quadros e
o histórico com nomes em vez de códigos, horários no fuso da empresa e "Sim"/"Não" em vez de 0 e 1.

Este documento diz o que há em cada visão, coluna por coluna, traz exemplos de perguntas com o SQL
que as responde e mostra como conectar o Excel, o LibreOffice ou o Google Planilhas.

## Sumário

- [Como as visões funcionam](#como-as-visões-funcionam)
- [Conectar uma planilha](#conectar-uma-planilha)
- [As visões, coluna por coluna](#as-visões-coluna-por-coluna)
- [Exemplos de perguntas](#exemplos-de-perguntas)
- [Para quem administra o banco](#para-quem-administra-o-banco)

## Como as visões funcionam

### Automações pessoais

`personal_automations` guarda o dono, nome, descrição, estado ativo, o evento (`trigger`), de quem
é a ação que o dispara (`actor_scope`: `me`, `others` ou `anyone`), a coluna do evento "entrar na
coluna" (`trigger_stage_id`) e as condições opcionais: quadro, projeto, tipo, coluna (`stage_id`),
tag (`tag_id` com `tag_presence` `has`/`lacks`), urgência (`urgency_condition`), responsável
(`assignee_condition`: `me`/`not_me`) e andamento (`delivery_condition`: `open`/`finished`).
`personal_automation_actions` mantém a ordem das ações e os parâmetros de cada uma: coluna
(`stage_id`), pessoa (`user_id`), dias (`day_count`) e texto do comentário (`comment_body`);
`personal_automation_action_tags` relaciona as tags. Os limites são 50 regras por pessoa, 10 ações
por regra e 50 tags por ação. Remover o quadro ou a coluna de uma condição ou do evento remove a
regra (em vez de ampliá-la para todas as tarefas); remover a coluna de uma ação deixa a ação sem
efeito.

As regras rodam no worker, depois que a ação original foi gravada, com as permissões e a
visibilidade do dono. Uma ação do próprio dono dispara para aquela tarefa; a ação de outra pessoa
só dispara em tarefas em que o dono é responsável, criador ou seguidor. Cada execução grava uma
linha em `personal_automation_runs` (única por regra, evento e tarefa) e o evento
`personal_automation.ran`; os eventos das mudanças feitas pela regra têm `events.automation_id`
preenchido e nunca disparam outras regras.

`report_personal_automations` tem uma linha por ação de uma automação (e uma por tag nas ações de
tags):

| Coluna | Conteúdo |
| --- | --- |
| `company`, `person`, `automation` | Nomes da empresa, dono e automação |
| `description`, `is_enabled` | Descrição e estado Sim/Não |
| `trigger_event` | Ativar play, Pausar play, Entregar tarefa, Abortar tarefa, Criar tarefa, Tarefa atribuída à pessoa, Tarefa entrar na coluna, Reabrir tarefa, Mencionarem a pessoa ou Comentarem |
| `done_by` | De quem é a ação que dispara: A própria pessoa, Outra pessoa ou Qualquer pessoa |
| `trigger_column` | A coluna do evento "Tarefa entrar na coluna" |
| `board_condition`, `project_condition`, `task_type_condition`, `column_condition` | Nome da condição; NULL significa qualquer um |
| `tag_condition`, `tag_condition_presence` | Tag da condição e Tem a tag/Não tem a tag |
| `urgency_condition`, `assignee_condition`, `delivery_condition` | Urgente/Não urgente, É responsável/Não é responsável, Aberta/Entregue ou abortada |
| `action_order`, `action` | Ordem a partir de 1 e o nome da ação (Adicionar tags, Mover para a coluna, Comentar…) |
| `tag`, `is_tag_archived` | Nome da tag e estado Sim/Não, nas ações de tags |
| `action_column`, `action_person`, `action_day_count`, `action_comment` | Parâmetros da ação, quando ela usa |
| `created_at`, `updated_at` | Datas no fuso da empresa |
| `automation_id`, `company_id`, `user_id`, `tag_id` | Chaves para relacionamentos |

`report_personal_automation_runs` tem uma linha por execução de uma automação em uma tarefa:

| Coluna | Conteúdo |
| --- | --- |
| `company`, `person`, `automation` | Nomes da empresa, dono e automação |
| `task_number`, `task_title`, `board` | A tarefa e seu quadro |
| `outcome` | Agiu, Nada a mudar ou Não pôde agir |
| `skip_reason`, `skipped_action_count` | Primeiro motivo de uma ação que não agiu (A pessoa não vê a tarefa, Sem permissão, Regras da coluna, Não se aplica, Erro) e quantas não agiram |
| `ran_at` | Quando rodou, no fuso da empresa |
| `run_id`, `automation_id`, `task_id`, `trigger_event_id`, `company_id`, `user_id` | Chaves para relacionamentos |

O usuário de relatório tem acesso à empresa inteira, como nas demais visões; a interface e a API
de automações permitem consultar e alterar apenas as próprias regras. Mudanças de configuração
geram `user.automation_set`.

No PostgreSQL, as tabelas e a visão vêm da migration `0003_personal_automations_sprint_participants`
(no MySQL eram `0051`) e foram ampliadas por `0008_personal_automation_rules`. A antiga
`0053_refresh_report_metadata` só recriava visões para corrigir metadados do MySQL; o PostgreSQL
não precisa dela.

### Criar em outro quadro e Planejamento (PostgreSQL `0009_board_automation_rules`)

Uma regra de quadro cria uma tarefa em outro quadro quando uma tarefa entra numa coluna do quadro
da regra (Configurações do quadro › Automações › Criar em outro quadro). `board_automations` guarda
o quadro, o nome, o estado ativo, a coluna (`trigger_stage_id`), o tipo da condição opcional
(`task_type_id`), o destino (`target_mode`: `current_sprint` com o começo do nome dos quadros em
`target_name_stem`, ou `fixed_board` com `target_board_id`), o tipo da tarefa criada
(`created_type_id`), o que fazer se faltar estimativa (`missing_estimate_policy`:
`create_and_warn` ou `skip_and_warn`) e quem salvou por último (`saved_by`). A regra age com as
permissões dessa pessoa, conferidas ao salvar e a cada execução. "Sprint atual" é o quadro de
sprint, entre os quadros cujo nome começa por `target_name_stem`, cujas datas incluem o dia da
entrega; sem ele, o de maior número; quadros trancados não contam. O limite é 50 regras por
quadro.

A tarefa criada recebe o título da de origem, a pessoa planejada como responsável (ou nenhum), `created_from_task_id` apontando
para a origem e as Tarefas seguintes que o quadro de destino tem para o tipo criado. A estimativa
dela e a de cada seguinte vêm de `task_planned_estimates`: as horas que a planning combinou na
tarefa de origem, uma linha por tarefa e tipo (`estimate_minutes`, `set_by`, `set_at`); cada mudança
gera o evento `task.planned_estimate_set`. Depois que a regra cria a tarefa, essas horas não mudam
mais: viram o registro de onde a estimativa da tarefa criada veio. Cada execução grava uma linha em
`board_automation_runs` (única por regra, evento e tarefa) com o resultado (`outcome`: `created` ou
`skipped`), o motivo (`skip_reason`), a tarefa criada, o quadro de destino e quantas linhas do
Planejamento faltavam (`missing_estimate_count`), e o evento `board_automation.ran`. Os eventos da
criação têm `events.automation_id` com a regra; uma regra nunca roda de novo por algo que ela mesma
causou, e uma cadeia de regras para em 3.

`report_board_automations` tem uma linha por regra:

| Coluna | Conteúdo |
| --- | --- |
| `company`, `board`, `automation` | Nomes da empresa, do quadro da regra e da regra |
| `is_enabled` | Sim/Não |
| `trigger_column`, `task_type_condition` | A coluna em que a tarefa entra e o tipo da condição (NULL: qualquer tipo) |
| `target` | Sprint atual ou Quadro fixo |
| `target_board_names`, `target_board` | O começo do nome dos quadros de sprint, ou o quadro fixo |
| `created_task_type` | O tipo da tarefa criada |
| `when_estimate_missing` | Criar mesmo assim e avisar, ou Não criar e avisar |
| `saved_by` | Quem salvou por último: a regra age com as permissões dessa pessoa |
| `created_at`, `updated_at` | Datas no fuso da empresa |
| `automation_id`, `company_id`, `board_id`, `target_board_id` | Chaves para relacionamentos |

`report_board_automation_runs` tem uma linha por execução de uma regra a partir de uma tarefa:

| Coluna | Conteúdo |
| --- | --- |
| `company`, `board`, `automation` | Nomes da empresa, do quadro da regra e da regra |
| `task_number`, `task_title` | A tarefa que entrou na coluna |
| `outcome` | Criou ou Não criou |
| `problem` | Sem quadro de destino, Sem permissão, Quem salvou não vê a tarefa, Faltou estimativa do planejamento, Parada contra laço ou Erro; NULL quando tudo deu certo |
| `created_task_number`, `target_board` | A tarefa criada e onde |
| `missing_estimate_count` | Quantas linhas do Planejamento estavam sem horas |
| `ran_at` | Quando rodou, no fuso da empresa |
| `run_id`, `automation_id`, `task_id`, `created_task_id`, `trigger_event_id`, `company_id` | Chaves para relacionamentos |

`report_planned_estimates` tem uma linha por tarefa e tipo planejado, com as horas planejadas ao
lado das gastas nas tarefas desse tipo que nasceram dela:

| Coluna | Conteúdo |
| --- | --- |
| `company`, `board` | Nomes da empresa e do quadro da tarefa planejada |
| `task_number`, `task_title` | A tarefa em que a planning anotou as horas |
| `planned_task_type`, `planned_hours` | O tipo da tarefa que vai nascer e as horas combinadas |
| `is_ongoing` | `Sim` quando a etapa é Contínua: nasce sem horas, como tarefa contínua |
| `created_task_numbers` | Os números das tarefas desse tipo criadas a partir dela (a criada pela regra e as seguintes dela), separados por vírgula |
| `worked_hours` | Horas já trabalhadas nessas tarefas, com os plays em andamento |
| `planned_assignee` | Quem vai fazer a tarefa desse tipo; vazio quando ninguém foi escolhido |
| `set_by`, `set_at` | Quem mudou por último (as horas ou a pessoa) e quando, no fuso da empresa |
| `task_id`, `task_type_id`, `planned_assignee_id`, `company_id` | Chaves para relacionamentos |

#### Pessoa planejada de cada etapa (PostgreSQL `0016_planned_assignees`)

Nas Tarefas encadeadas, cada etapa ainda não criada pode ter a pessoa que vai fazê-la. Numa etapa
que a regra "Criar em outro quadro" cria, ela fica em `task_planned_estimates.planned_assignee_id`,
na mesma linha das horas: uma linha diz todo o plano da etapa (horas e pessoa, quem combinou e
quando). Por isso `estimate_minutes` pode ficar vazio quando só a pessoa foi escolhida; a linha some
quando as duas coisas ficam vazias. Cada mudança gera o evento `task.planned_assignee_set`. Numa
etapa da cadeia da própria tarefa (Tarefas seguintes), a pessoa fica em
`task_followups.planned_assignee_id`, com o evento `followup.planned_assignee_set` na tarefa
principal. A pessoa precisa poder ser alocada no quadro onde a tarefa vai nascer (a mesma lista do
Alocados) e nunca é um bot. Quando a tarefa é criada, pela regra, por Criar ou pelo aviso da
entrega, ela nasce com essa pessoa alocada; a pessoa escolhida vale mais que os Responsáveis da
regra. Depois disso a escolha não muda mais. Se a pessoa não pode mais ser alocada naquele quadro (saiu do quadro
ou da empresa), a tarefa nasce sem ela e o evento `task.planned_assignee_skipped` (na tarefa
criada) deixa isso no Registro.

#### Etapas mudadas na tarefa e etapas contínuas (PostgreSQL `0016_task_chain_edits`)

Pedido do dono, 2026-12-10: em cada tarefa, sem mudar o tipo nem a cadeia do quadro, as Tarefas
encadeadas podem tirar uma etapa, acrescentar outra (de qualquer tipo, no fim), mudar a ordem e
marcar uma etapa como Contínua. Só as etapas ainda não criadas mudam; as criadas são registro.

- **Contínua**: a tarefa da etapa nasce como contínua (`tasks.is_ongoing`), sem estimativa e sem
  tempo máximo, e a etapa não conta como "Falta a estimativa". Numa etapa da cadeia da própria
  tarefa fica em `task_followups.is_ongoing` (então `max_duration_minutes` fica vazio); numa etapa
  que a regra cria, em `task_planned_estimates.is_ongoing` (então `estimate_minutes` fica vazio).
  Pôr horas tira o Contínua. O evento é o das horas, `task.planned_estimate_set`, com
  `wasOngoing` e `isOngoing`.
- **Tirar, acrescentar, mover** na cadeia da própria tarefa muda as linhas de `task_followups` da
  rodada mais recente (as etapas mantidas guardam pessoa, título e duração). O evento é
  `task.chain_set`, com a cadeia antes e depois.
- Nas etapas que a regra cria, `task_planned_steps` guarda a lista da tarefa, em ordem, quando ela
  muda: `position` 0 é a tarefa da própria regra, as seguintes são a cadeia. Sem linhas valem a regra
  e a cadeia do quadro de destino no dia. Voltar à lista do quadro apaga as linhas. O evento é
  `task.planned_steps_set` (`automationId`, tipos antes e depois). Quando a regra cria a tarefa, a
  cadeia dela é essa lista, com o evento `task.chain_set` na tarefa criada.

`report_planned_steps` tem uma linha por etapa das tarefas que mudaram as etapas da regra:

| Coluna | Conteúdo |
| --- | --- |
| `company`, `board` | Nomes da empresa e do quadro da tarefa |
| `task_number`, `task_title` | A tarefa que mudou as etapas |
| `automation` | A regra |
| `step_number`, `planned_task_type` | A ordem (1 é a tarefa da regra) e o tipo de cada tarefa que vai nascer |
| `set_by`, `set_at` | Quem mudou por último e quando, no fuso da empresa |
| `task_id`, `automation_id`, `task_type_id`, `company_id` | Chaves para relacionamentos |

#### Tarefas encadeadas ligadas ou desligadas (PostgreSQL `0017_task_chain_switch`)

Pedido do dono, 2026-12-10: no fim da linha "Tarefas encadeadas" da tarefa principal há uma chave,
ligada por padrão (`tasks.is_chain_enabled`). Desligada, entregar a tarefa (ou uma tarefa seguinte
dela) não oferece nem cria a próxima etapa, uma nova entrega depois de reabrir não começa outra
rodada, e uma regra "Criar em outro quadro" não cria nada a partir dela. Nada é apagado: as etapas
ficam como estavam e voltam a valer quando a chave é ligada de novo. Só quem pode editar a tarefa
muda a chave; cada mudança é o evento `task.chain_enabled_set` (`isEnabled`) no Registro.
`report_tasks.is_chain_enabled` mostra "Sim" ou "Não". As horas previstas dessas etapas ainda
contam em Capacidade enquanto a chave está desligada.

#### Regras de tarefas seguintes nas tarefas que já existem (PostgreSQL `0021_chain_rules_reach_existing_tasks`)

Pedido do dono, 2026-12-11: salvar, apagar ou copiar uma regra de Tarefas seguintes muda também as
tarefas que o quadro já tem, e não só as novas.

- `tasks.follows_board_chain_rule` diz se a cadeia da tarefa segue a regra do quadro para o tipo
  dela (o padrão). Fica falso quando alguém muda as etapas na própria tarefa, quando ela nasce com
  etapas próprias ou quando é criada com "Seguir a automação" desligado; volta a verdadeiro quando as
  etapas ficam iguais às da regra. A migração preencheu as tarefas antigas pelo histórico.
- `board_chain_rule_updates` é a fila do worker, sem visão: uma linha por quadro cujas regras foram
  salvas e cujas tarefas ainda não foram acertadas (`board_id`, `company_id`, `request_id`, que muda
  a cada gravação, `requested_by` e `requested_at` em UTC). A linha some quando o worker termina o
  quadro. A migração pôs ali todo quadro que já tinha regras.
- Cada tarefa mudada ganha o evento `task.chain_set` com `isRuleUpdate`, em nome de quem salvou a
  regra. Só mudam etapas ainda não criadas, e o que foi escolhido na tarefa (pessoa, título, horas,
  Contínua) fica.

#### Quadro escolhido na tarefa (PostgreSQL `0010_planned_targets`)

A regra escolhe para onde vai a tarefa criada, mas uma tarefa pode mudar isso só para ela, no seu
Planejamento ("Vai para"). `task_planned_targets` guarda essa escolha, uma linha por tarefa e regra
(`target_board_id`, `set_by`, `set_at`); sem linha vale o destino da regra. Cada mudança gera o
evento `task.planned_target_set`. Depois que a regra cria a tarefa, a escolha não muda mais: o
Planejamento mostra para onde ela foi ("Foi para Ciclo 162: #3"), como no Registro. Apagar a
regra ou o quadro escolhido apaga a escolha, e o destino da regra volta a valer. Um quadro escolhido que estiver trancado na entrega não recebe nada: a
execução fica "Sem quadro de destino" e avisa.

`report_planned_targets` tem uma linha por tarefa que escolheu outro quadro:

| Coluna | Conteúdo |
| --- | --- |
| `company`, `board` | Nomes da empresa e do quadro da tarefa |
| `task_number`, `task_title` | A tarefa que escolheu |
| `automation` | A regra |
| `rule_target` | Para onde a regra iria sozinha: "Sprint atual de Sprint" ou o nome do quadro fixo |
| `chosen_board` | O quadro escolhido na tarefa |
| `set_by`, `set_at` | Quem escolheu por último e quando, no fuso da empresa |
| `task_id`, `automation_id`, `target_board_id`, `company_id` | Chaves para relacionamentos |

#### Projeto escolhido na tarefa (PostgreSQL `0001_task_planned_projects`)

A tarefa criada pela regra entra no projeto da tarefa de origem, mas a origem pode escolher outro
projeto só para ela, em Tarefas encadeadas ("Projeto", ao lado do "Vai para"): por exemplo uma
especificação do projeto "123" cujo Dev pertence ao "web build 01". `task_planned_projects` guarda
essa escolha, uma linha por tarefa e regra (`project_id`, `set_by`, `set_at`); sem linha vale o
projeto da própria tarefa. Cada mudança gera o evento `task.planned_project_set`. As Tarefas
seguintes da tarefa criada (Revisão, Teste) copiam o projeto dela, então seguem a escolha. Depois
que a regra cria a tarefa, a escolha não muda mais (409 `planned_project_locked`) e Tarefas
encadeadas mostra "Foi para o projeto …". Apagar a regra ou o projeto apaga a escolha. É uma tabela
nova, e não uma coluna em `task_planned_targets`, porque as duas escolhas são feitas em separado e
uma linha ali quer dizer "outro quadro".

`report_planned_projects` tem uma linha por tarefa que escolheu outro projeto:

| Coluna | Conteúdo |
| --- | --- |
| `company`, `board` | Nomes da empresa e do quadro da tarefa |
| `task_number`, `task_title` | A tarefa que escolheu |
| `automation` | A regra |
| `source_project` | O projeto da própria tarefa, que a regra usaria sozinha (vazio se não tem) |
| `chosen_project` | O projeto escolhido para a tarefa que a regra cria |
| `set_by`, `set_at` | Quem escolheu por último e quando, no fuso da empresa |
| `task_id`, `automation_id`, `project_id`, `company_id` | Chaves para relacionamentos |

#### Título planejado na tarefa (PostgreSQL `0006_task_planned_titles`)

A tarefa criada pela regra leva o título da tarefa de origem, mas a origem pode planejar outro
título só para ela, em Tarefas encadeadas ("Título", abaixo do "Projeto"): por exemplo a
especificação "[ESPECIFICAR] Tratar RG no campo …" cuja tarefa da sprint fica sem o prefixo.
`task_planned_titles` guarda esse título, uma linha por tarefa e regra (`title`, `set_by`,
`set_at`); sem linha vale o título da própria tarefa. Apagar o campo, ou digitar de volta o título
da tarefa, apaga a linha. Cada mudança gera o evento `task.planned_title_set`, com o título antes e
depois. Depois que a regra cria a tarefa, o título não muda mais (409 `planned_title_locked`) e
Tarefas encadeadas mostra "Criada como …". Apagar a regra apaga o título planejado.

`report_planned_titles` tem uma linha por tarefa que planejou outro título:

| Coluna | Conteúdo |
| --- | --- |
| `company`, `board` | Nomes da empresa e do quadro da tarefa |
| `task_number`, `task_title` | A tarefa que planejou, com o próprio título (o que a regra usaria sozinha) |
| `automation` | A regra |
| `planned_title` | O título planejado para a tarefa que a regra cria |
| `set_by`, `set_at` | Quem mudou por último e quando, no fuso da empresa |
| `task_id`, `automation_id`, `company_id` | Chaves para relacionamentos |

### Capacidade dos sprints (MySQL 0052 e 0054; PostgreSQL `0000_baseline`)

`boards.is_sprint` ativa o cálculo apenas nos quadros escolhidos, com início e fim obrigatórios.
Quadros existentes continuam desativados, mesmo se já tinham datas. Nenhuma estimativa histórica
é preenchida. Desde a migration `0054_sprint_participants` (no PostgreSQL, `0003`), participantes são escolhidos
explicitamente em `sprint_participants`; acesso por equipe ou por `board_members` não inclui
ninguém automaticamente. A lista começa vazia, inclusive em quadros existentes, e é configurada
em Capacidade → Editar participantes. Pessoas inativas ou sem acesso atual ao quadro não são
contadas. Alterar participantes não muda acesso, jornada nem alocação de tarefas.

`report_sprint_capacity` tem uma linha por sprint e participante:

| Coluna | Significado |
| --- | --- |
| `board`, `person` | Nomes do quadro e da pessoa. |
| `sprint_starts_on`, `sprint_ends_on` | Datas inclusivas no calendário da empresa. |
| `capacity_hours` | Soma das cargas horárias, excluindo férias/folgas e feriados da empresa ou da pessoa. Feriados anuais repetem mês/dia; sem jornada cadastrada, são 8h de segunda a sexta. |
| `allocated_hours` | O trabalho da pessoa **neste período**, em tarefas atribuídas a ela em quadros de sprint cujas datas encontram as deste: as horas que ela trabalhou na tarefa nos dias do período e, enquanto a tarefa está aberta, o que falta da estimativa (estimativa menos todo o tempo dela na tarefa, nunca abaixo de zero). Tarefas entregues, abortadas ou contínuas (sem estimativa) contam só as horas trabalhadas no período, então o histórico entregue antes, importado ou não, não conta. O que falta de uma tarefa de **outro sprint** que se sobrepõe conta pela fração das horas de trabalho da pessoa naquele sprint que cai neste (1 no próprio quadro). Quadros que não são sprint não contam. **Cada alocado carrega o restante inteiro**, sem rateio. |
| `free_hours` | Capacidade menos alocação; pode ser negativo. |

A visão conta sempre o sprint inteiro, do primeiro ao último dia. A Capacidade do app e a de
Equipes, com o sprint em andamento, contam de hoje até o fim (pedido do dono, 2026-12-10: o que já
passou não é livre): a capacidade desses dias, o trabalhado a partir de hoje e o que falta. Por isso,
num sprint em andamento, `free_hours` não é o Livre do app; antes do início e depois do fim, é.
| `board_id`, `user_id`, `company_id` | Identificadores para relacionar outras visões. |

`sprint_capacity_minutes` reproduz o cálculo puro de `packages/shared/src/sprint-capacity.ts` para
esta visão. As duas implementações são verificadas com dados de jornada/feriados. O pool do
sprint soma a capacidade dos participantes e desconta **uma vez** cada tarefa do quadro pela mesma
regra, com o tempo de todos: horas trabalhadas no período mais o que falta das abertas. Também
reserva as durações conhecidas das tarefas seguintes
ainda não criadas. Ao criar uma tarefa seguinte, sua estimativa atual substitui a reserva, no
quadro onde ela está; o mesmo trabalho nunca é somado duas vezes. Reservas sem tarefa criada
não têm alocado e só afetam o pool do quadro, não `allocated_hours` por pessoa. Tarefas existentes
sem estimativa só entram na contagem separada.

**Etapas previstas com pessoa** (dono, 2026-12-03): uma etapa das Tarefas encadeadas ainda não
criada, com horas e com a pessoa escolhida (`task_followups.planned_assignee_id`, ou
`task_planned_estimates.planned_assignee_id` numa etapa que uma regra "Criar em outro quadro" vai
criar), conta na ocupação dessa pessoa no app, como "prevista", no sprint onde a tarefa vai nascer:
na Capacidade do sprint, no saldo do sprint, em Equipes e nas sugestões. Quando a tarefa é criada,
a tarefa real toma o lugar da prevista. `allocated_hours` desta visão continua contando só tarefas
atribuídas: para somar as previstas de uma etapa seguinte, junte `report_task_followups`
(`planned_assignee_id`, `maximum_duration_hours`, `created_task_number` vazio) e, para as das
regras, `report_planned_estimates` (`planned_assignee_id`, `planned_hours`, `created_task_numbers`
vazio).

`report_sprint_participants` lista as escolhas por `board` (quadro), `person` (pessoa),
`company_name`, `is_active` (Sim/Não), os identificadores `board_id`, `user_id`, `company_id` e, por
último, `is_counted_in_capacity` (Sim/Não, veja abaixo).
`report_sprint_capacity` considera apenas participantes selecionados, ativos e com acesso atual;
bots nunca contam, mesmo que uma linha de `sprint_participants` aponte para um.
Mudanças geram `board.sprint_participants_set` com as listas antes/depois; salvar a mesma lista
novamente não gera outro evento. A edição exige `boards.edit_settings`, inclusive para admins do quadro.

**Conta na capacidade do sprint** (pedido do dono, 2026-12-04; `0015_sprint_participant_counted`):
`sprint_participants.is_counted_in_capacity` (padrão verdadeiro) diz se as horas da pessoa entram
na capacidade do sprint. Desligado na linha da pessoa em Participantes do sprint, ela continua no
sprint, na lista e nas atribuições, mas fica À parte: a capacidade dela sai do total do sprint, e o
trabalho dela (tarefas atribuídas e horas previstas com ela) aparece somado à parte, sem diminuir o
que sobra. Os tipos das equipes dela não vão junto: o trabalho sem responsável desses tipos continua
nas horas do sprint. Cada mudança gera `board.sprint_participant_capacity_set` com `userId` e
`isCountedInCapacity` antes/depois, e exige `boards.edit_settings`, como escolher os participantes;
salvar a lista de participantes de novo mantém a escolha de quem fica.

`report_team_task_types` mostra `team` e `task_type` (nomes), além de `team_id`, `task_type_id` e
`company_id`, e por último `work_kind`, o tipo de trabalho do tipo de tarefa (veja abaixo). A tabela `team_task_types` liga equipes a tipos para sugestões. Se nenhuma equipe
da pessoa tem tipos definidos, todos são permitidos; caso contrário, vale a união dos tipos.
`report_boards.is_sprint` mostra "Sim" ou "Não".
Após aplicar a migration, execute novamente `pnpm report-reader` com as credenciais administrativas
de instalação para conceder ao usuário de planilhas acesso às duas novas visões.

As APIs aplicam visibilidade ao leitor; as sugestões também exigem acesso da pessoa ao quadro
e ao projeto, uma tarefa no Backlog sem alocados e uma estimativa que caiba nas horas livres.
O Backlog é a primeira coluna do quadro (`board_stages.is_fixed`), mesmo renomeado; um quadro
cujo Backlog foi apagado não sugere tarefas.
Tarefas sem projeto não são sugeridas. A ordenação é estimativa decrescente, urgência, entrega
mais próxima e número como desempate. O disponível de sprints simultâneos é somado; não há
reserva automática entre quadros. As visões SQL continuam sendo a camada de leitura de toda a
empresa para o usuário de relatórios, sem representar as permissões individuais do aplicativo.

#### Tipo de trabalho e o que fica fora das horas do sprint (PostgreSQL `0011_task_type_work_kind`)

`task_types.work_kind` diz que trabalho é cada tipo de tarefa: `implementation` (Implementação),
`review` (Revisão), `test` (Teste) ou vazio (nenhum). Fica em Configurações › Tipos; o importador
do Runrun.it não o preenche. Só `test` muda a conta (veja abaixo). Na Capacidade do sprint, cada
tipo de tarefa é uma parte da barra na cor do próprio tipo (`task_types.color`, a mesma da etiqueta
Tipo da tarefa; pedido do dono, 2026-12-04); tipos sem cor ficam cinza, e passando de seis tipos os
menores somam uma parte cinza "Outros tipos".

**Trabalho de Teste fica sempre fora das horas do sprint** (pedido do dono, 2026-12-03), mesmo
sem nenhuma equipe com tipos: as tarefas de tipos `test`, com ou sem responsável, e as previstas
aparecem somadas À parte, numa barra própria, sem diminuir o que sobra. Também ficam fora as
pessoas cujas equipes só fazem tipos `test` (e, como antes, as equipes cujos tipos nunca encontram
os das outras) e as pessoas com "Conta na capacidade do sprint" desligado, com o trabalho delas.
A regra vive em um só lugar, `apps/api/src/capacity/capacity-groups.ts`. Só a conta do card
da Capacidade muda; `report_sprint_capacity`, a ocupação de cada pessoa e as sugestões continuam
contando todas as tarefas atribuídas (e, no app, as etapas previstas com pessoa, veja acima).

`report_task_types` tem uma linha por tipo de tarefa:

| Coluna | Conteúdo |
| --- | --- |
| `company`, `task_type` | Nomes da empresa e do tipo |
| `short_name` | A sigla das tarefas seguintes ([REVISÃO]), ou vazio |
| `work_kind` | "Implementação", "Revisão", "Teste" ou vazio |
| `is_archived` | "Sim" se o tipo está arquivado (fora das listas, mantido nas tarefas) |
| `is_default` | "Sim" no tipo padrão de uma tarefa nova no Runrun.it |
| `standard_effort_hours` | O tempo padrão de uma tarefa do tipo, em horas |
| `color` | A cor do tipo, como `#7C3AED`, ou vazio |
| `task_type_id`, `company_id` | Chaves para relacionamentos (`report_tasks.task_type_id`) |

### Requisitos de texto na descrição (migration 0049)

`board_column_rules.requirement` aceita `description_text`, com o texto literal em `required_text`
(até 255 caracteres). Regras de anexo continuam com `attachment_extension` e suas extensões na
tabela relacionada. `report_column_rules` mostra "Texto na descrição" e a nova coluna
`required_text`; ela fica vazia para regras de anexo. Em `report_column_rule_bypasses`, `missing`
também descreve o texto que faltava quando alguém confirmou uma exceção permitida, sem alterar os
eventos antigos.

`column_description_contains` compara texto visível da descrição, sem diferenciar maiúsculas e
minúsculas, sem interpretar curingas ou expressões regulares. Formatação HTML e entidades comuns
são normalizadas; palavras em URLs e atributos não contam. O contador de bloqueadas e a validação
de movimentos usam o mesmo predicado. O contador considera apenas tarefas visíveis em etapas
abertas do quadro, sem processar descrições de tarefas entregues ou abortadas, e conta cada tarefa
uma única vez mesmo quando faltam vários requisitos. Não grava uma flag de bloqueio que possa
ficar desatualizada. Desde a migração `0008_faster_description_rule_check` a função pula o
trabalho que não muda a resposta (tags só quando há `<`, entidades só quando há `&`, espaços só
quando o texto exigido tem espaço): cerca de 2,5 vezes mais rápida em descrições longas, com as
mesmas respostas (`column-description-check.regression.test.ts`).

### Feriados da empresa e individuais (migration 0048)

A tabela `holidays` guarda nome, data e repetição anual, com `company_id` obrigatório e
`user_id` opcional. Sem usuário, a data se aplica a toda a empresa, incluindo novos usuários.
Com usuário, é uma data adicional para aquela pessoa. Não há importação automática de calendário.
Datas anuais usam dia e mês; 29/02 só se aplica em anos bissextos.

`report_holidays` tem uma linha por cadastro: `person` ("Todos os usuários" para um feriado
compartilhado), `name`, `holiday_date`, `is_annual` (Sim/Não), `company_name`, `holiday_id`,
`user_id` e `company_id`. Para ler a nova visão com o usuário de planilhas, execute novamente
`pnpm report-reader` para atualizar seus grants.

Os calendários são combinados com férias/folgas sem descontar o mesmo dia duas vezes. Afetam a
carga esperada em Eu › Tempo e Horas por projeto, além do tempo de cronômetros ativos no API e
nas visões SQL. Registros de tempo já encerrados e ajustes manuais mantêm sua duração. Uma
repetição anual não gera cópias de linhas. `report_work_schedules` e `report_weekly_work_hours`
continuam mostrando a semana-base; para apuração de um período, exclua os feriados e as folgas
do intervalo, como faz o relatório do sistema.

- **Uma linha por coisa que se conta.** `report_tasks` tem uma linha por tarefa;
  `report_task_assignees`, uma por tarefa e pessoa alocada; `report_task_history`, uma por
  acontecimento. Somar ou contar linhas dá o número certo.
- **Nomes, não códigos.** O quadro, a etapa, o projeto, o cliente e as pessoas aparecem pelo nome.
  Os códigos (ids) ficam nas últimas colunas, com nomes terminados em `_id`; só servem para juntar
  uma visão com outra (por exemplo `report_tasks.task_id = report_comments.task_id`).
- **Horários no fuso da empresa.** O banco guarda tudo em UTC; as visões mostram no fuso da empresa
  (America/Sao_Paulo, salvo outro configurado), já com o horário de verão de antes de 2019.
  São datas de verdade, que a planilha ordena e filtra como datas.
- **Sim / Não.** Colunas que começam com `is_` respondem "Sim" ou "Não".
- **Horas com duas casas.** Durações aparecem em horas, como `1.50` (uma hora e meia).
- **Texto simples.** A descrição das tarefas é guardada com formatação (HTML); a visão entrega só o
  texto, com uma linha por parágrafo e "- " na frente de cada item de lista.
- **Busca sem acento nem maiúscula.** Todo texto é guardado em `utf8mb4` (cabem emoji como 👍🏽)
  com a ordenação `utf8mb4_0900_ai_ci`, que ignora acentos e maiúsculas:
  `WHERE task_title LIKE '%geracao%'` acha "Geração". O texto é limpo ao ser salvo (sem
  caracteres de controle nem espaços nas pontas, acentos sempre na mesma forma Unicode, NFC),
  então comparar e contar dá certo.
- **A empresa em todas.** Toda visão tem `company_name` e `company_id`, para filtrar quando o banco
  tiver mais de uma empresa.
- **O que foi apagado some.** Uma tarefa, um comentário ou um anexo apagado sai do banco e das
  visões. O histórico (`report_task_history`) continua mostrando tudo o que aconteceu com uma
  tarefa apagada, inclusive "Apagou a tarefa", com `is_task_deleted` = "Sim".
- **Entregue** quer dizer que a tarefa está numa etapa de entrega (o tipo de etapa "Entregue" ou
  "Abortada"). **Aberta** é o contrário: qualquer outra etapa.
- **Nada de senhas.** Nenhuma visão tem senhas, sessões ou tokens de API, e o usuário das
  planilhas não consegue ler as tabelas onde eles ficam.

> **O usuário das planilhas lê os dados da empresa inteira.** As visões não seguem a visibilidade
> de projetos do aplicativo: quem tem a senha lê todas as tarefas de todos os projetos, inclusive
> os restritos, com descrições, comentários, horas lançadas, justificativas, folgas, o histórico
> completo e o e-mail de cada pessoa. Dê a senha só a quem já pode ver tudo isso no aplicativo
> (normalmente a direção e quem administra a empresa), guarde-a num gerenciador de senhas, nunca
> numa planilha compartilhada, e troque-a (rodando `pnpm report-reader` de novo) quando alguém que
> a conhecia sai. Quem deve ver só uma parte usa os relatórios do aplicativo, que seguem a
> visibilidade de cada pessoa. Os relatórios personalizados (SQL) usam esse mesmo usuário: a
> permissão **Relatórios SQL** também dá a leitura da empresa inteira, qualquer que seja o alcance de
> Ver horas de outros.

## Conectar uma planilha

Peça a quem administra o banco (veja [abaixo](#para-quem-administra-o-banco)) o **servidor**, a
**porta** (normalmente 5432), o nome do **banco** (normalmente `rr`), o **usuário**
(`rr_report_reader`) e a **senha**. Esse usuário só lê as visões `report_*`: não altera nada e
não vê mais nada.

### Excel (Power Query)

1. Instale o [psqlODBC oficial](https://odbc.postgresql.org/) com a mesma arquitetura do Excel
   (normalmente 64 bits). Crie uma fonte de dados ODBC PostgreSQL Unicode no sistema.
2. Informe servidor, porta 5432, banco `rr`, usuário `rr_report_reader` e senha. Em conexões
   remotas, configure SSL com verificação do certificado e a CA fornecida pelo administrador.
3. No Excel: **Dados › Obter Dados › De Outras Fontes › De ODBC**, selecione essa fonte.
4. No Navegador, escolha `public.report_tasks` ou outra visão. **Transformar Dados** permite
   filtrar antes de carregar; opções avançadas aceitam os exemplos SQL deste documento.
5. **Dados › Atualizar Tudo** consulta os dados atuais. Não use a conta do aplicativo.

### LibreOffice (Calc e Base)

1. Instale o mesmo psqlODBC e configure uma fonte PostgreSQL Unicode.
2. No Base, **Conectar a banco de dados existente › ODBC**, selecione a fonte, informe o usuário
   `rr_report_reader` e marque senha necessária. Teste a conexão e salve o `.odb`.
3. Em Tabelas, abra as visões `public.report_*`; em Consultas, use o modo SQL para as perguntas.
4. No Calc, **Exibir › Fontes de dados**, abra o `.odb` e arraste a visão/consulta para a planilha.

### Google Planilhas

Use um conector que suporte PostgreSQL ou importe o arquivo exportado pelo aplicativo.
O [serviço JDBC do Apps Script](https://developers.google.com/apps-script/guides/jdbc) também
suporta PostgreSQL: use `Jdbc.getConnection` com uma URL `jdbc:postgresql://servidor:5432/rr`
e as credenciais de leitura. Esse acesso exige autorizar as faixas de IP indicadas pelo Google;
combine rede e TLS com o administrador antes de conectar. A conexão real não foi testada aqui.

## As visões, coluna por coluna

`task_description_edits` (migração `0046`) guarda apenas a sessão temporária que está editando uma
descrição: `task_id`, `user_id`, `lease_id` e `expires_at` (UTC). O prazo é de 90 segundos, renovado
a cada 20 segundos durante a edição. Essa coordenação não altera o conteúdo nem o histórico da
tarefa e não entra nas visões de relatórios. Registros vencidos não bloqueiam a próxima edição;
ao apagar a tarefa, seu registro temporário é removido em cascata.

### `report_tasks` — uma linha por tarefa

| Coluna                       | O que é                                                                                                                               |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `task_number`                | O número da tarefa, o mesmo do aplicativo (#123).                                                                                     |
| `title`                      | O título.                                                                                                                             |
| `board`                      | O quadro em que ela está.                                                                                                             |
| `stage`                      | A etapa (coluna do quadro) em que ela está.                                                                                           |
| `stage_kind`                 | O tipo da etapa: "Sem cronômetro", "Cronômetro ligado", "Cronômetro pausado", "Entregue" ou "Abortada".                               |
| `project`                    | O projeto. Vazio só em tarefas gravadas antes de 2026-12-04 ou importadas do Runrun.it sem projeto (e nas que vieram delas por cadeia, regra ou clone): desde então toda tarefa criada aqui tem um. |
| `client`                     | O cliente do projeto, ou vazio.                                                                                                       |
| `task_type`                  | O tipo da tarefa (Design, Revisão…), ou vazio.                                                                                        |
| `is_urgent`                  | "Sim" se está marcada como urgente.                                                                                                   |
| `is_closed`                  | "Sim" se veio fechada do Runrun.it. As tarefas criadas aqui ficam "Não"; o que conta como entrega é `is_delivered`.                   |
| `is_delivered`               | "Sim" se está numa etapa de entrega ("Entregue" ou "Abortada").                                                                       |
| `assignees`                  | As pessoas alocadas, na ordem do aplicativo, separadas por vírgula.                                                                   |
| `created_by`                 | Quem criou a tarefa; vazio quando foi a importação ou uma regra.                                                                      |
| `tags`                       | As tags, em ordem alfabética, separadas por vírgula.                                                                                  |
| `created_at`                 | Quando foi criada (para tarefas importadas, quando foi criada no Runrun.it).                                                          |
| `desired_start_at`           | O início desejado, ou vazio.                                                                                                          |
| `desired_due_at`             | A entrega desejada (o prazo), ou vazio.                                                                                               |
| `delivered_at`               | Quando foi entregue: a última vez que entrou na etapa de entrega em que está; para uma tarefa que já veio entregue do Runrun.it, quando o Runrun.it a fechou (desde `0036_sprint_dates.sql`, depois da próxima importação). Vazio se não está entregue. |
| `runrunit_started_at`        | Para uma tarefa importada, quando o trabalho nela começou no Runrun.it (o primeiro play lá). Vazio nas tarefas criadas aqui. Desde `0036_sprint_dates.sql`. |
| `description_text`           | A descrição, só o texto.                                                                                                              |
| `comment_count`              | Quantos comentários (sem contar os apagados).                                                                                         |
| `type_standard_effort_hours` | O esforço padrão do tipo da tarefa, em horas (importado ou editado em Configurações → Tipos), ou vazio quando não foi gravado.         |
| `estimate_hours`             | A estimativa da própria tarefa (o tempo máximo que ela deve levar), em horas, ou vazio quando não tem. Uma tarefa contínua nunca tem. |
| `is_ongoing`                 | "Sim" se a tarefa é contínua ("ongoing" no Runrun.it): corre sem tempo máximo, então não tem estimativa.                              |
| `is_chain_enabled`           | "Sim" quando as Tarefas encadeadas estão ligadas na tarefa (o padrão); "Não" quando alguém as desligou: entregar a tarefa principal não oferece nem cria as etapas seguintes, e uma regra "Criar em outro quadro" não cria nada a partir dela. As etapas ficam guardadas para quando forem ligadas de novo. Numa tarefa seguinte vale o que a principal diz. Desde `0017_task_chain_switch.sql`. |
| `worked_hours`               | O tempo trabalhado na tarefa por todos, em horas (1.50 = 1h30): cronômetro e ajustes. Um cronômetro ligado conta até agora.           |
| `reopen_count`               | Quantas vezes a tarefa foi reaberta (tirada da etapa de entrega). Conta a partir da migração 0035; reaberturas anteriores não entram. Os detalhes estão em `report_task_reopenings`. |
| `chain_main_task_number`     | Para uma tarefa de uma cadeia (Revisão, Teste…), o número da tarefa principal; para a principal, o próprio número; vazio fora de cadeias. |
| `chain_round`                | A rodada da cadeia (1, ou 2, 3… quando a principal foi reaberta e entregue de novo); para a principal, a última rodada.              |
| `created_from_task_number`   | O número da tarefa de onde esta foi criada ("Criar a partir desta"), ou vazio. Continua aqui quando aquela tarefa é apagada. |
| `company_name`               | A empresa.                                                                                                                            |
| `task_id`, `board_id`, `stage_id`, `project_id`, `client_id`, `task_type_id`, `created_by_user_id`, `chain_main_task_id`, `company_id` | Códigos para juntar com outras visões. |

Em Configurações → Tipos, o tempo padrão é editável em horas:minutos. Tipos novos começam
com 2 horas. Para tipos antigos com `standard_effort_minutes` vazio ou zero, a API e a tela
usam 2 horas sem regravar o valor importado; `report_tasks` continua mostrando o valor
gravado. O padrão preenche a estimativa ao selecionar o tipo de uma nova tarefa, sem alterar
as estimativas das tarefas existentes.

### `report_task_assignees` — uma linha por tarefa e pessoa alocada

Uma tarefa com duas pessoas aparece duas vezes. Boa para contar tarefas por pessoa.

| Coluna             | O que é                                                                 |
| ------------------ | ----------------------------------------------------------------------- |
| `task_number`      | O número da tarefa.                                                     |
| `task_title`       | O título da tarefa.                                                     |
| `person`           | O nome da pessoa alocada.                                               |
| `person_username`  | O usuário com que ela entra no aplicativo.                              |
| `person_email`     | O e-mail dela; vazio para quem não tem.                                 |
| `assignee_order`   | A posição dela entre os alocados (1 é a primeira).                      |
| `board`            | O quadro da tarefa.                                                     |
| `stage`            | A etapa da tarefa.                                                      |
| `stage_kind`       | O tipo da etapa (como em `report_tasks`).                               |
| `is_delivered`     | "Sim" se a tarefa está entregue.                                        |
| `project`          | O projeto, ou vazio.                                                    |
| `client`           | O cliente, ou vazio.                                                    |
| `task_type`        | O tipo da tarefa, ou vazio.                                             |
| `desired_due_at`   | A entrega desejada, ou vazio.                                           |
| `assigned_at`      | Quando a pessoa foi alocada.                                            |
| `worked_hours`     | O tempo dela nesta tarefa, em horas; o cronômetro ligado conta até agora. |
| `company_name`     | A empresa.                                                              |
| `task_id`, `user_id`, `board_id`, `stage_id`, `project_id`, `client_id`, `company_id` | Códigos para juntar com outras visões. |

### `report_task_followers` — uma linha por tarefa e pessoa que a segue

Quem segue uma tarefa (Seguidores) acompanha o que acontece nela e a vê, mesmo sem ver o quadro.
Uma tarefa com dois seguidores aparece duas vezes. Criada em `0030_task_followers.sql`; `can_edit`
veio em `0032_task_follower_edit.sql`.

| Coluna            | O que é                                             |
| ----------------- | --------------------------------------------------- |
| `task_number`     | O número da tarefa.                                 |
| `task_title`      | O título da tarefa.                                 |
| `person`          | O nome de quem segue.                               |
| `person_username` | O usuário com que ela entra no aplicativo.          |
| `person_email`    | O e-mail dela; vazio para quem não tem.             |
| `board`           | O quadro da tarefa.                                 |
| `stage`           | A etapa da tarefa.                                  |
| `is_delivered`    | "Sim" se a tarefa está entregue.                    |
| `can_edit`        | "Sim" se quem criou a tarefa (ou um administrador do quadro ou da empresa) deixou a pessoa editá-la ("pode editar"). |
| `followed_at`     | Quando a pessoa começou a seguir a tarefa.          |
| `company_name`    | A empresa.                                          |
| `task_id`, `user_id`, `board_id`, `stage_id`, `company_id` | Códigos para juntar com outras visões. |

### `report_task_shares` — uma linha por pessoa com quem uma tarefa foi compartilhada

Compartilhar (no topo da tarefa) manda a tarefa, com um recado opcional, para outras pessoas: ela
abre como aba para cada uma e brilha até a pessoa abri-la. Compartilhar não dá acesso por si: quem
não via a tarefa passa a segui-la (aparece em `report_task_followers`), depois que quem compartilhou
confirma. A tabela `task_shares` guarda cada envio. Compartilhar de novo com a mesma pessoa é outra
linha. Criada em `0009_task_shares.sql`; eventos `task.shared` e `task.share_opened`.

| Coluna                | O que é                                                         |
| --------------------- | --------------------------------------------------------------- |
| `task_number`         | O número da tarefa.                                             |
| `task_title`          | O título da tarefa.                                             |
| `board`               | O quadro da tarefa.                                             |
| `shared_with`         | O nome de quem recebeu.                                         |
| `shared_by`           | O nome de quem compartilhou; vazio se não foi uma pessoa.       |
| `note`                | O recado, ou vazio.                                             |
| `shared_at`           | Quando foi compartilhada, no fuso da empresa.                   |
| `is_opened`           | "Sim" se a pessoa já abriu (ou fechou) a aba.                   |
| `opened_at`           | Quando abriu, ou vazio.                                         |
| `company_name`        | A empresa.                                                      |
| `task_id`, `shared_with_user_id`, `shared_by_user_id`, `share_id`, `company_id` | Códigos para juntar com outras visões. |

### `report_task_reopenings` — uma linha por reabertura

Uma tarefa entregue ou abortada não pode ter o conteúdo alterado (título, descrição, tipo,
projeto, estimativa e datas). Para mudar, alguém a reabre: tira da etapa de entrega para outra
etapa, e diz por quê. Cada reabertura é uma linha. Boa para saber quanto trabalho volta e por
quê. Criada em `0035_task_reopenings.sql`; reaberturas anteriores a ela não aparecem. As
reaberturas de uma tarefa apagada somem com ela.

| Coluna                        | O que é                                                                                                    |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `task_number`                 | O número da tarefa.                                                                                        |
| `task_title`                  | O título atual da tarefa.                                                                                  |
| `board`                       | O quadro em que ela foi reaberta (o da etapa de onde saiu).                                                |
| `project`                     | O projeto da tarefa, ou vazio.                                                                             |
| `client`                      | O cliente do projeto, ou vazio.                                                                            |
| `reopened_by`                 | Quem reabriu (como `done_by` em `report_task_history`).                                                    |
| `reopened_at`                 | Quando foi reaberta.                                                                                       |
| `finished_at`                 | Quando ela tinha entrado na etapa de entrega de onde saiu.                                                 |
| `hours_from_finish_to_reopen` | Quanto tempo depois da entrega ela foi reaberta, em horas (24.00 = um dia).                                |
| `from_stage`                  | A etapa de entrega de onde saiu.                                                                           |
| `from_stage_kind`             | "Entregue" ou "Abortada".                                                                                  |
| `to_stage`                    | A etapa para onde voltou.                                                                                  |
| `reason`                      | O motivo escolhido: "Clique errado", "Corrigir um problema", "Mudança pedida" ou "Outro"; vazio se pulou. |
| `reason_note`                 | O que a pessoa escreveu sobre o motivo, ou vazio.                                                          |
| `company_name`                | A empresa.                                                                                                 |
| `task_id`, `board_id`, `project_id`, `client_id`, `reopened_by_user_id`, `event_id`, `company_id` | Códigos para juntar com outras visões. |

### `report_task_followups` — tarefas seguintes planejadas

Uma linha por etapa e rodada da cadeia, mesmo antes da criação da tarefa seguinte.
`main_task_number` e `main_task_title` identificam a principal; `chain_round` e `step_number`
indicam a ordem. `task_type_name` mostra o tipo; `planned_title` é o título digitado em Nova
tarefa (vazio quando ninguém o mudou e nas cadeias antigas: o título é gerado na criação, como
`[REVISÃO] 9 - Título`). `maximum_duration_hours`
é a duração máxima em horas. `is_ongoing` é `Sim` quando a etapa é Contínua (nasce sem estimativa,
então sem duração máxima). `planned_assignee` é quem vai fazer a etapa (vazio quando ninguém foi
escolhido). `created_task_number` e `created_task_title` ficam vazios enquanto
a etapa está pendente. `company_id`, `main_task_id`, `followup_id` e `planned_assignee_id`
permitem juntar outras visões.

### `report_column_rules` — uma linha por regra de coluna

As Regras de colunas de cada quadro (Automações › Regras de colunas): o que uma tarefa precisa ter
para entrar numa coluna, como "Entregue exige anexo .sql". Criada em `0040_column_rules.sql`.

| Coluna                                              | O que é                                                                                  |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `board`                                             | O quadro.                                                                                |
| `stage`                                             | A coluna (etapa) que a regra guarda.                                                     |
| `requirement`                                       | O que exige. Por enquanto só "Anexo com extensão".                                       |
| `extensions`                                        | As extensões aceitas, como ".sql, .zip": um arquivo com qualquer uma delas cumpre a regra. |
| `task_types`                                        | Os tipos de tarefa para os quais vale, separados por vírgula, ou "Todos os tipos".       |
| `created_at`                                        | Quando a regra foi criada.                                                               |
| `company_name`                                      | A empresa.                                                                               |
| `rule_id`, `board_id`, `stage_id`, `company_id`     | Códigos para juntar com outras visões (`rule_id` com `report_column_rule_bypasses`).     |

### `report_column_rule_bypasses` — uma linha por regra não cumprida numa movimentação

Quem tem a permissão "Mover tarefas sem cumprir os requisitos" (Configurações › Perfis) pode
mover uma tarefa para uma coluna mesmo sem cumprir as regras dela, depois de confirmar. Cada
regra que a tarefa não cumpria nessa hora é uma linha. Boa para contar as tarefas entregues sem o
anexo exigido. Criada em `0040_column_rules.sql`. As linhas de uma tarefa apagada somem com ela.

| Coluna             | O que é                                                                                          |
| ------------------ | ------------------------------------------------------------------------------------------------ |
| `task_number`      | O número da tarefa.                                                                              |
| `task_title`       | O título atual da tarefa.                                                                        |
| `task_type`        | O tipo atual da tarefa, ou "(sem tipo)".                                                         |
| `board`            | O quadro da coluna para onde ela foi.                                                            |
| `stage`            | A coluna para onde ela foi.                                                                      |
| `is_delivery`      | "Sim" se a coluna é a de entrega (de entregues e não abortada), "Não" se é outra.                |
| `missing`          | O que faltava, como "Anexo .sql".                                                                |
| `moved_by`         | Quem moveu (como `done_by` em `report_task_history`).                                            |
| `moved_at`         | Quando moveu.                                                                                    |
| `company_name`     | A empresa.                                                                                       |
| `task_id`, `board_id`, `stage_id`, `rule_id`, `moved_by_user_id`, `event_id`, `company_id` | Códigos para juntar com outras visões. |

### `report_comments` — uma linha por comentário

Comentários apagados, e os de tarefas apagadas, não estão mais no banco.

| Coluna         | O que é                                                                                         |
| -------------- | ----------------------------------------------------------------------------------------------- |
| `task_number`  | O número da tarefa.                                                                             |
| `task_title`   | O título da tarefa.                                                                             |
| `author`       | Quem escreveu.                                                                                  |
| `written_at`   | Quando foi escrito.                                                                             |
| `edited_at`    | Quando foi editado pela última vez, ou vazio.                                                   |
| `comment_text` | O texto do comentário.                                                                          |
| `image_attachment_id` | O anexo da imagem comentada; vazio em comentários comuns. A referência permanece se a imagem for apagada. Desde `0045_image_comments.sql`. |
| `image_x_percent` | Posição horizontal do ponto na imagem, de 0% (esquerda) a 100% (direita); vazio sem ponto. |
| `image_y_percent` | Posição vertical do ponto na imagem, de 0% (topo) a 100% (base); vazio sem ponto. |
| `is_copy`      | "Sim" se é a cópia de um comentário de uma tarefa da cadeia, levada para a tarefa principal.    |
| `company_name` | A empresa.                                                                                      |
| `comment_id`, `task_id`, `author_id`, `company_id` | Códigos para juntar com outras visões.                      |

### `report_task_history` — uma linha por acontecimento numa tarefa

O mesmo histórico da aba Registro, em palavras. Vem da tabela `events`, que guarda para sempre
tudo o que aconteceu. O banco garante isso: desde a migração `0002_events_permanent`, gatilhos
recusam apagar ou esvaziar `events` e mudar qualquer coluna de um evento, exceto `dispatched_at`
(quando o worker o processou), seja qual for o usuário.

| Coluna           | O que é                                                                                                                                     |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `task_number`    | O número da tarefa.                                                                                                                         |
| `task_title`     | O título atual da tarefa; de uma tarefa apagada, o último título que ela teve.                                                              |
| `is_task_deleted` | "Sim" se a tarefa foi apagada (ela não está mais em `report_tasks`).                                                                       |
| `done_by`        | Quem fez: o nome da pessoa, "Importação do Runrun.it", "Regra automática", "Sistema" ou "Token: …" (uma integração).                         |
| `happened_at`    | Quando aconteceu.                                                                                                                           |
| `action`         | O que aconteceu (lista abaixo).                                                                                                             |
| `from_value`     | O valor de antes, quando faz sentido: a etapa de onde saiu, o título antigo, a pessoa tirada…                                               |
| `to_value`       | O valor de depois: a etapa para onde foi, o título novo, a pessoa alocada…                                                                  |
| `company_name`   | A empresa.                                                                                                                                  |
| `event_type`     | O nome técnico do acontecimento (`task.moved`…), para quem precisar.                                                                        |
| `event_sequence` | A ordem em que foi gravado: ordene por esta coluna para ver a sequência exata.                                                              |
| `event_id`, `task_id`, `actor_id`, `company_id` | Códigos para juntar com outras visões (`actor_id` é o id da pessoa quando foi uma pessoa).                 |

As ações:

| `action`                                   | De → para                                                                      |
| ------------------------------------------ | ------------------------------------------------------------------------------ |
| Criou a tarefa                             | → a etapa em que nasceu                                                        |
| Importou do Runrun.it                      | → a etapa em que chegou                                                        |
| Atualizou pela importação                  | (uma nova importação mudou a tarefa)                                           |
| Alterou título, descrição, projeto, tipo, início desejado, entrega desejada, urgência, estimativa, contínua | o valor antigo → o novo, do primeiro campo da lista que mudou (a descrição não aparece; a estimativa como 1h30, ou "(sem estimativa)"; contínua como Sim/Não) |
| Mudou de etapa                             | etapa → etapa                                                                  |
| Mudou a ordem                              | (mudou de lugar dentro da mesma etapa)                                         |
| Entregou                                   | etapa → a etapa de entrega                                                     |
| Reabriu                                    | a etapa de entrega → a etapa para onde voltou                                  |
| Motivo da reabertura                       | → o motivo dado ao reabrir e a anotação ("Mudança pedida: o cliente quer azul"); vazio quando a pessoa pulou. Vem logo depois da linha "Reabriu" (desde a migração 0035) |
| Mudou de quadro                            | "Quadro › Etapa" → "Quadro › Etapa"                                            |
| Alocou                                     | → a pessoa                                                                     |
| Tirou dos alocados                         | a pessoa →                                                                     |
| Alterou as tags                            | as tags de antes → as de depois                                                |
| Apagou a tarefa                            |                                                                                |
| Clonada de outra tarefa                    | o número da original →                                                         |
| Criada pela cadeia                         | o número da tarefa principal →                                                 |
| Redefiniu a cadeia                         | (as próximas tarefas da cadeia mudaram com o tipo)                             |
| Começou nova rodada da cadeia              | → o número da rodada                                                           |
| Tarefa de origem apagada                   | o número da tarefa apagada de onde esta foi criada →                           |
| Tarefa principal apagada                   | o número da principal apagada → (esta tarefa segue sozinha)                    |
| Tarefa seguinte apagada                    | o número da seguinte apagada → (a etapa da cadeia volta a ficar pendente)      |
| Comentou, Editou um comentário, Apagou um comentário, Importou um comentário, Recebeu um comentário copiado | (o texto está em `report_comments`) |
| Anexou um arquivo                          | → o nome do arquivo                                                            |
| Apagou um anexo                            |                                                                                |
| Iniciou trabalho na tarefa                 | (a pessoa começou a contar tempo nesta tarefa)                                 |
| Pausou o trabalho na tarefa                | → quanto contou ("1h30")                                                       |
| Pausou o trabalho na tarefa ao iniciar a #1234 | → quanto contou; parou porque a pessoa iniciou outra tarefa, a do número (desde 29/11/2026; antes disso, "… ao iniciar outra tarefa") |
| Pausou o trabalho na tarefa (a tarefa mudou de etapa), Pausou o trabalho na tarefa (saiu dos alocados) | → quanto contou; parou sozinho, pelo motivo entre parênteses |
| Adicionou tempo, Removeu tempo             | → o ajuste ("0h30", "-0h15")                                                   |
| Importou tempo do Runrun.it                | → o tempo trazido                                                              |
| Alterou um ajuste de tempo                 | o ajuste de antes → o de depois (vazio quando só mudou a anotação ou o dia)    |
| Apagou um ajuste de tempo                  | o ajuste apagado →                                                             |

"Entregou" e "Reabriu" usam o tipo que a etapa tem hoje: se alguém mudar o tipo de uma etapa, o
histórico antigo passa a ser lido com o tipo novo.

### `report_time_entries` — uma linha por período de tempo

Cada vez que alguém dá play e pausa, cada ajuste feito à mão e cada total trazido do Runrun.it é
uma linha. Boa para somar horas por pessoa, dia, projeto ou cliente. Um cronômetro que passa da
meia-noite vira uma linha por dia quando para.

Com uma jornada salva, o cronômetro só acumula segundos dentro do turno no fuso da empresa,
descontando almoço, dias com carga zero e férias/folgas. Dar play fora do turno continua no
histórico e deixa o cronômetro ativo para a próxima janela de trabalho, com zero segundos fora
dela. Sem jornada salva (ou em um dia com carga positiva e sem horários), não há restrição de
turno. Ajustes manuais e tempos já gravados preservam seus valores.

A função interna `counted_timer_seconds` aplica essa regra aos cronômetros em andamento nas
visões de tarefas, alocações, pessoas, projetos, clientes e registros de tempo (migração 0047).
`started_at` / `ended_at` registram a ativação; a diferença entre eles pode ser maior que as
horas efetivamente contadas. A instalação das migrações também precisa de permissão para criar
funções SQL; o leitor continua consultando somente as visões.

| Coluna            | O que é                                                                                         |
| ----------------- | ----------------------------------------------------------------------------------------------- |
| `person`          | Quem trabalhou.                                                                                 |
| `person_username` | O usuário dela.                                                                                 |
| `task_number`     | O número da tarefa.                                                                             |
| `task_title`      | O título da tarefa.                                                                             |
| `board`           | O quadro da tarefa.                                                                             |
| `stage`           | A etapa em que a tarefa estava quando o tempo foi contado, ou vazio (ajuste sem etapa).         |
| `project`         | O projeto da tarefa, ou vazio.                                                                  |
| `client`          | O cliente do projeto, ou vazio.                                                                 |
| `task_type`       | O tipo da tarefa, ou vazio.                                                                     |
| `worked_on`       | O dia a que o tempo pertence, no fuso da empresa.                                               |
| `source`          | De onde veio: "Cronômetro", "Ajuste manual" ou "Importado do Runrun.it".                        |
| `is_running`      | "Sim" se o cronômetro ainda está ligado.                                                        |
| `started_at`      | Quando o cronômetro foi ligado; vazio para ajustes e tempo importado.                           |
| `ended_at`        | Quando parou; vazio enquanto está ligado, e para ajustes e tempo importado.                     |
| `hours`           | Quanto tempo, em horas (1.50 = 1h30). Um cronômetro ligado conta até agora; um ajuste que tira tempo é negativo. |
| `note`            | A anotação do ajuste, ou vazio.                                                                 |
| `company_name`    | A empresa.                                                                                      |
| `time_entry_id`, `task_id`, `user_id`, `board_id`, `stage_id`, `project_id`, `client_id`, `company_id` | Códigos para juntar com outras visões. |

### `report_time_day_justifications` — justificativas do dia

Uma linha por pessoa e dia justificado. `person_name` identifica a pessoa e `worked_on` é o dia
no calendário da empresa. `reason` é o motivo opcional; `details` contém a explicação escrita.
`user_id` e `company_id` permitem juntar outras visões. Justificar não altera horas trabalhadas;
as versões anteriores ficam nos eventos `user.day_justified`.

### `report_justification_reasons` — uma linha por motivo de justificativa

Os motivos que a empresa oferece em Eu › Ajustar › Justificar o dia (tabela
`justification_reasons`, criada em `0020_permission_reach.sql`), mantidos em Configurações ›
Motivos de justificativa.

| Coluna         | O que é                                                                          |
| -------------- | -------------------------------------------------------------------------------- |
| `reason`       | O texto do motivo, como aparece na escolha (até 120 caracteres, sem repetir na empresa). |
| `position`     | O lugar na lista: o menor aparece primeiro. Pode pular números; vazio se arquivado. |
| `is_archived`  | "Sim" se o motivo não é mais oferecido.                                          |
| `created_at`   | Quando o motivo foi criado.                                                      |
| `company_name` | A empresa.                                                                       |
| `reason_id`, `company_id` | Códigos para juntar com outras visões.                                |

A justificativa guarda o texto do motivo, não um código: `reason` em
`report_time_day_justifications` é o texto do dia em que foi salva, mesmo que o motivo tenha sido
renomeado ou arquivado depois. "Outro" é oferecido sempre e não entra nesta lista. As mudanças
ficam nos eventos `justification_reason.created` e `justification_reason.updated`.

### `report_people` — uma linha por pessoa

Ninguém entra com e-mail: cada pessoa entra com um usuário (`users.username` no banco), em
minúsculas, só com letras sem acento, números, `.`, `-` e `_` (por exemplo `aercio` ou
`aercio.silva`). O e-mail continua guardado, mas é opcional.

| Coluna            | O que é                                                                 |
| ----------------- | ----------------------------------------------------------------------- |
| `name`            | O nome.                                                                 |
| `username`        | O usuário com que entra no aplicativo (único entre todas as empresas).  |
| `email`           | O e-mail; vazio para quem não tem (o e-mail é opcional).                |
| `role`            | O papel: "Administrador", "Gestor", "Membro" ou "Convidado". Decide o que a pessoa **vê**; quem é administrador quem decide é o perfil. Acompanha o perfil: "Administrador" só no Administrador (P.O.); num perfil que vem com a empresa, o papel dele; num perfil da empresa, o papel que a pessoa tinha ("Membro" para quem era "Administrador"). |
| `profile`         | O perfil de permissão ("Administrador (P.O.)", "Membro", ou um da empresa). Decide o que a pessoa **pode fazer**. |
| `is_active`       | "Sim" se ainda pode entrar no aplicativo.                               |
| `is_former_user`  | "Sim" para quem foi desativado no Runrun.it antes da migração: o Runrun.it não a lista mais, e ela veio só pelo que deixou (tarefas criadas, comentários). Não tem e-mail nem senha e não entra. "Não" para os outros, inclusive quem foi desativado aqui. Desde `0020_former_people.sql`. |
| `teams`           | As equipes, separadas por vírgula.                                      |
| `open_task_count` | Quantas tarefas abertas (não entregues) estão com ela.                  |
| `worked_hours`    | Todo o tempo dela, em todas as tarefas, em horas. Para um período, use `report_time_entries`. |
| `language`        | O idioma do aplicativo dela (`pt-BR`).                                  |
| `time_zone`       | O fuso horário dela (Meu perfil › Fuso horário), como `America/Recife`; o da empresa quando ela não escolheu outro. Desde `0037_my_profile.sql`. |
| `has_photo`       | "Sim" se a pessoa pôs uma foto em Meu perfil. Desde `0037_my_profile.sql`. |
| `created_at`      | Quando a pessoa foi cadastrada.                                         |
| `company_name`    | A empresa.                                                              |
| `user_id`, `company_id` | Códigos para juntar com outras visões.                            |
| `is_setup_account` | "Sim" para o usuário `admin` que o `install.sh` cria no primeiro acesso: ele só cadastra pessoas e é excluído de vez quando a empresa tem um administrador próprio. "Não" para todos os outros. Desde `0004_setup_account.sql`. |

`job_title`, `works_here_since` e `birthday` existiram só entre `0037_my_profile.sql` e
`0038_remove_profile_details.sql`, que os tirou junto com Cargo, Na empresa desde, Telefone e
Data de nascimento de Meu perfil (pedido do usuário, 2026-11-29).

### `report_user_api_credentials` — situação das credenciais de API

Uma linha por pessoa, inclusive quem ainda não abriu o Meu perfil. Campos: `company_name` (nome
da empresa), `user_name` (nome da pessoa), `username` (login), `user_is_active` (`Sim`/`Não`) e
`has_api_credentials` (`Sim`/`Não`, se o par já foi emitido). Não expõe chave, token, hash ou valor
criptografado. O leitor de relatórios recebe acesso somente à visão; não recebe acesso à tabela
`user_api_credentials`. Execute `pnpm report-reader` novamente para conceder a nova visão.

### `report_work_schedules` — uma linha por pessoa e dia da semana

A jornada de cada pessoa (Configurações › Usuários › Editar › Jornada): quantas horas ela trabalha
em cada dia da semana, o turno e o intervalo de almoço. Quem nunca teve a jornada definida aparece
com a jornada padrão: 8 horas de segunda a sexta, das 08:00 às 17:00 com almoço das 12:00 às
13:00, e folga no sábado e no domingo. Cada pessoa tem sempre sete linhas. Criada em
`0033_work_schedules.sql`.

| Coluna                | O que é                                                                      |
| --------------------- | ---------------------------------------------------------------------------- |
| `person`              | O nome da pessoa.                                                            |
| `person_username`     | O usuário com que ela entra no aplicativo.                                   |
| `weekday_number`      | O dia da semana em número, de 1 (segunda-feira) a 7 (domingo), para ordenar. |
| `weekday`             | O dia da semana: "Segunda-feira", "Terça-feira" … "Domingo".                 |
| `work_hours`          | A carga horária do dia, em horas (`8.00`); `0.00` numa folga.                |
| `shift_starts_at`     | Quando o turno começa (hora do dia, como `08:00:00`); vazio numa folga.      |
| `shift_ends_at`       | Quando o turno termina.                                                      |
| `lunch_starts_at`     | Quando o almoço começa; vazio quando não há intervalo.                       |
| `lunch_ends_at`       | Quando o almoço termina.                                                     |
| `is_default_schedule` | "Sim" se a jornada nunca foi definida e vale a padrão.                       |
| `is_active_person`    | "Sim" se a pessoa ainda pode entrar no aplicativo.                           |
| `company_name`        | A empresa.                                                                   |
| `user_id`, `company_id` | Códigos para juntar com outras visões.                                     |

Os horários são do dia da empresa (no fuso dela), sem data.

### `report_weekly_work_hours` — uma linha por pessoa

O total da semana de cada pessoa, somado de `report_work_schedules`. Criada em
`0033_work_schedules.sql`.

| Coluna                | O que é                                                    |
| --------------------- | ---------------------------------------------------------- |
| `person`              | O nome da pessoa.                                          |
| `person_username`     | O usuário com que ela entra no aplicativo.                 |
| `weekly_work_hours`   | As horas da semana (`40.00` na jornada padrão).            |
| `working_days`        | Quantos dias da semana têm horas (mais que zero).          |
| `is_default_schedule` | "Sim" se a jornada nunca foi definida e vale a padrão.     |
| `is_active_person`    | "Sim" se a pessoa ainda pode entrar no aplicativo.         |
| `company_name`        | A empresa.                                                 |
| `user_id`, `company_id` | Códigos para juntar com outras visões.                   |

### `report_time_off` — uma linha por período de férias ou folga

As férias e folgas de cada pessoa (Configurações › Usuários › Editar › Férias e folgas). Os
períodos que já passaram continuam aqui, como histórico; um período removido some (fica o evento
`user.time_off_removed`). Criada em `0033_work_schedules.sql`. Dia a dia, com a meta de horas
cumprida e o motivo "Férias", em `report_daily_hours`.

| Coluna             | O que é                                                                                  |
| ------------------ | ---------------------------------------------------------------------------------------- |
| `person`           | O nome da pessoa.                                                                        |
| `person_username`  | O usuário com que ela entra no aplicativo.                                               |
| `starts_on`        | O primeiro dia de folga.                                                                 |
| `ends_on`          | O último dia de folga (incluído).                                                        |
| `calendar_days`    | Quantos dias o período tem, contando o primeiro e o último.                              |
| `work_hours_off`   | Quantas horas de trabalho o período tira, pela jornada da pessoa em cada dia (fins de semana e folgas da jornada não contam). |
| `note`             | A observação; vazia quando não há.                                                       |
| `status`           | "Passada", "Em andamento" ou "Futura", pelo dia de hoje no fuso da empresa.              |
| `is_active_person` | "Sim" se a pessoa ainda pode entrar no aplicativo.                                       |
| `registered_at`    | Quando o período foi cadastrado.                                                         |
| `company_name`     | A empresa.                                                                               |
| `time_off_id`, `user_id`, `company_id` | Códigos para juntar com outras visões.                               |

### `report_daily_hours` — uma linha por pessoa e dia

Quantas horas o dia pedia, quantas a pessoa registrou e quanto faltou, contado como o aplicativo
conta (Eu › Tempo e Relatórios › Horas Úteis). Um dia de férias ou folga (`report_time_off`) não
pede horas e diz "Férias": a meta conta como cumprida e não falta nada. Um feriado também não pede
horas e diz "Feriado"; um feriado dentro das férias continua "Férias" e mostra o nome do feriado.
As horas registradas num dia desses ficam como estão. Vai do dia em que a pessoa foi cadastrada (ou
do primeiro registro, se for antes, como no histórico importado) até hoje no fuso da empresa; para
quem não entra mais no aplicativo, até o último dia em que registrou horas. Bots de integração não
aparecem. O dia de hoje ainda está em andamento: `missing_hours` conta o que falta até o fim dele.
Um cronômetro em andamento conta até agora, cada dia com a
parte dele. Criada em `0015_daily_hours.sql`, refeita em `0026_running_timer_hours.sql`.

| Coluna               | O que é                                                                                      |
| -------------------- | -------------------------------------------------------------------------------------------- |
| `person`             | O nome da pessoa.                                                                            |
| `person_username`    | O usuário com que ela entra no aplicativo.                                                   |
| `worked_on`          | O dia, no fuso da empresa.                                                                   |
| `weekday`            | O dia da semana: "Segunda-feira" … "Domingo".                                                |
| `day_type`           | "Dia de trabalho", "Férias", "Feriado" ou "Sem jornada" (a jornada não tem horas nesse dia). |
| `scheduled_hours`    | As horas que a jornada pede nesse dia da semana (`8.00`), mesmo em férias ou feriado.        |
| `required_hours`     | As horas que o dia pede de fato: `0.00` em "Férias" e "Feriado"; nos outros, a jornada.      |
| `worked_hours`       | As horas registradas no dia, somadas como em `report_time_entries` (um cronômetro ligado conta até agora). |
| `missing_hours`      | Quanto faltou para `required_hours`; `0.00` quando cumpriu, e sempre em "Férias".            |
| `is_requirement_met` | "Sim" se as horas do dia foram cumpridas (sempre em "Férias" e "Feriado").                   |
| `time_off_note`      | A observação das férias ou folga do dia; vazia fora delas ou sem observação.                 |
| `holiday`            | O nome do feriado do dia, ou vazio.                                                          |
| `justification`      | A justificativa do dia ("Motivo: detalhes"), ou vazio (`report_time_day_justifications`).    |
| `is_active_person`   | "Sim" se a pessoa ainda pode entrar no aplicativo.                                           |
| `company_name`       | A empresa.                                                                                   |
| `user_id`, `company_id` | Códigos para juntar com outras visões.                                                    |

Filtre sempre por um período (`WHERE worked_on BETWEEN …`): a visão tem uma linha por dia desde
o cadastro de cada pessoa.

### `report_boards` — uma linha por quadro

| Coluna            | O que é                                                                  |
| ----------------- | ------------------------------------------------------------------------ |
| `board`           | O nome do quadro.                                                        |
| `teams`           | As equipes que veem o quadro, em ordem alfabética, separadas por vírgula; vazio se nenhuma. Desde `0029_board_teams.sql` (antes, `team`, uma só). |
| `team_count`      | Quantas equipes veem o quadro. Para juntar por equipe, use `report_board_teams`. |
| `stages`          | As etapas, na ordem das colunas: "Backlog → Trabalhando → Entregue".     |
| `stage_count`     | Quantas etapas.                                                          |
| `task_count`      | Quantas tarefas (sem as apagadas).                                       |
| `open_task_count` | Quantas tarefas abertas (não entregues).                                 |
| `member_count`    | Quantas pessoas são membros diretos do quadro (fora as das equipes).     |
| `is_locked`       | "Sim" se o quadro foi bloqueado: não aceita tarefas nem colunas novas.   |
| `sprint_starts_on`, `sprint_ends_on` | O primeiro e o último dia do sprint (Quadros › ⋯ › Configurações › Geral), no fuso da empresa; vazios se ninguém os definiu (os Gráficos do sprint então os deduzem das tarefas). Desde `0036_sprint_dates.sql`. |
| `created_at`      | Quando o quadro foi criado.                                              |
| `company_name`    | A empresa.                                                               |
| `board_id`, `company_id` | Códigos para juntar com outras visões. (`team_id` saiu em `0029_board_teams.sql`: use `report_board_teams`.) |
| `automatically_organized_stages` | As colunas com "Automático" ligado em Organizar coluna, na ordem do quadro, separadas por vírgula; vazio se nenhuma. Uma tarefa que entra numa delas vai para o seu lugar na ordem do quadro (`report_board_organize_order`). Desde `0007_board_organize_order.sql`. |

### `report_board_organize_order` — uma linha por item da ordem de um quadro

Organizar coluna (⋯ da coluna) põe as tarefas de uma coluna numa ordem como "Urgente > Revisar o
código > Implementação Web > Teste". A ordem é do quadro: quem clica em Organizar a salva para todas
as colunas dele (`board_organize_order`, substituída inteira a cada vez, com o evento
`board.organize_order_set`). Uma coluna com "Automático" ligado (`board_stages.is_organized_automatically`,
evento `board.stage_updated`) põe cada tarefa que entra nela no seu lugar nessa ordem. Criada em
`0007_board_organize_order.sql`.

| Coluna | O que é |
| --- | --- |
| `company`, `board` | A empresa e o quadro. |
| `place` | A posição do item: 1 é o primeiro. As tarefas do primeiro item ficam mais acima. |
| `entry` | O item: "Urgente" (toda tarefa urgente, de qualquer tipo) ou o nome do tipo de tarefa. |
| `task_type` | O tipo de tarefa do item; vazio no item "Urgente". |
| `set_by`, `set_at` | Quem salvou a ordem por último e quando, no fuso da empresa. |
| `board_id`, `task_type_id`, `company_id` | Códigos para juntar com outras visões. |

### `report_board_teams` — uma linha por quadro e equipe que o vê

Um quadro pode estar aberto a várias equipes (Quadros › ⋯ › Configurações › Geral › Acesso): quem
está em qualquer uma delas vê o quadro. Esta visão tem uma linha para cada par, para contar ou
juntar por equipe. Criada em `0029_board_teams.sql`.

| Coluna         | O que é                                                   |
| -------------- | --------------------------------------------------------- |
| `board`        | O nome do quadro.                                         |
| `team`         | O nome da equipe.                                         |
| `given_at`     | Quando o quadro foi aberto à equipe. Para os quadros que já tinham equipe antes de `0028`, quando ela foi escolhida (ou a criação do quadro). |
| `company_name` | A empresa.                                                |
| `board_id`, `team_id`, `company_id` | Códigos para juntar com outras visões. |

### `report_projects` — uma linha por projeto

| Coluna             | O que é                                                    |
| ------------------ | ---------------------------------------------------------- |
| `project`          | O nome do projeto.                                         |
| `client`           | O cliente.                                                 |
| `is_closed`        | "Sim" se o projeto foi arquivado (fechado).                |
| `is_client_active` | "Sim" se o cliente está ativo.                             |
| `visibility`       | "Visível para todos" ou "Apenas pessoas selecionadas" (como no Runrun.it). Um projeto "Apenas pessoas selecionadas" só aparece para as pessoas e equipes escolhidas e para quem gerencia projetos. |
| `chosen_people`    | As pessoas escolhidas para ver o projeto (Configurações › Visibilidade), em ordem alfabética, separadas por vírgula; vazio se nenhuma. Ficam guardadas mesmo quando o projeto volta a ser visível para todos. Desde `0041_project_viewers.sql`. |
| `chosen_teams`     | As equipes escolhidas para ver o projeto (todos nelas o veem), do mesmo jeito. Para juntar por pessoa ou equipe, use `report_project_viewers`. |
| `starts_on`        | Data de início (um dia, sem hora); vazio se ninguém definiu. |
| `desired_due_on`   | Data de entrega desejada (um dia); vazio se ninguém definiu. |
| `closed_at`        | Quando o projeto foi fechado (a "Data de entrega" da lista de projetos); vazio enquanto está aberto. |
| `days_late`        | Dias de atraso: quantos dias passaram da data de entrega desejada de um projeto aberto; vazio se não está atrasado. |
| `task_count`       | Quantas tarefas (sem as apagadas).                         |
| `open_task_count`  | Quantas tarefas abertas (não entregues).                   |
| `not_assigned_task_count` | Tarefas abertas sem ninguém alocado ("Não atribuídas"). |
| `queued_task_count` | Tarefas abertas com alguém alocado, numa coluna que não conta tempo ("Atribuídas (Na fila)"). |
| `working_task_count` | Tarefas abertas com alguém alocado, numa coluna que conta tempo ("Atribuídas (Em desenvolvimento)"). |
| `delivered_task_count` | Quantas tarefas entregues.                             |
| `delivered_task_percent` | Entregues sobre o total, em %; vazio sem tarefas.    |
| `estimate_hours`   | A soma das estimativas das tarefas, em horas (tarefas sem estimativa não somam). |
| `worked_hours`     | Horas trabalhadas por todos nas tarefas; um play em andamento conta até agora ("Horas investidas"). |
| `worked_hours_percent` | Horas trabalhadas sobre a estimativa, em % (passa de 100 quando estourou); vazio sem estimativa. |
| `remaining_hours`  | O que falta das estimativas das tarefas abertas, em horas; uma tarefa que estourou não soma ("Horas restantes"). |
| `total_hours`      | Horas trabalhadas mais as restantes ("Horas totais").      |
| `hours_percent`    | Horas trabalhadas sobre as totais, em % ("Horas %" do Runrun.it); vazio quando nenhuma tarefa tem estimativa. |
| `created_at`       | Quando o projeto foi criado (no Runrun.it, para os importados). |
| `company_name`     | A empresa.                                                 |
| `project_id`, `client_id`, `company_id` | Códigos para juntar com outras visões. |

### `report_project_viewers` — uma linha por projeto e pessoa ou equipe escolhida para vê-lo

Quem foi escolhido em Configurações › Visibilidade de um projeto "Apenas usuários selecionados".
Criada em `0041_project_viewers.sql`.

| Coluna         | O que é                                                   |
| -------------- | --------------------------------------------------------- |
| `project`      | O nome do projeto.                                        |
| `visibility`   | "Visível para todos" ou "Apenas pessoas selecionadas": a escolha só vale no segundo caso. |
| `chosen_kind`  | "Pessoa" ou "Equipe".                                     |
| `chosen`       | O nome da pessoa ou da equipe.                            |
| `chosen_at`    | Quando foi escolhida.                                     |
| `company_name` | A empresa.                                                |
| `project_id`, `user_id`, `team_id`, `company_id` | Códigos para juntar com outras visões (`user_id` vazio numa equipe, `team_id` vazio numa pessoa). |

### `report_clients` — uma linha por cliente

Os mesmos totais de `report_projects`, somando as tarefas de todos os projetos do cliente.

| Coluna             | O que é                                                    |
| ------------------ | ---------------------------------------------------------- |
| `client`           | O nome do cliente.                                         |
| `code`             | O código do cliente (o "Código" do Runrun.it); vazio se não tem. |
| `is_active`        | "Sim" se o cliente está ativo.                             |
| `project_count`    | Quantos projetos o cliente tem.                            |
| `open_project_count` | Quantos deles estão abertos.                             |
| `task_count`       | Quantas tarefas (sem as apagadas).                         |
| `open_task_count`  | Quantas tarefas abertas (não entregues).                   |
| `not_assigned_task_count` | Tarefas abertas sem ninguém alocado ("Não atribuídas"). |
| `queued_task_count` | Tarefas abertas com alguém alocado, numa coluna que não conta tempo ("Atribuídas (Na fila)"). |
| `working_task_count` | Tarefas abertas com alguém alocado, numa coluna que conta tempo ("Atribuídas (Em desenvolvimento)"). |
| `delivered_task_count` | Quantas tarefas entregues.                             |
| `delivered_task_percent` | Entregues sobre o total, em %; vazio sem tarefas.    |
| `estimate_hours`   | A soma das estimativas das tarefas, em horas (tarefas sem estimativa não somam). |
| `worked_hours`     | Horas trabalhadas por todos nas tarefas; um play em andamento conta até agora ("Horas investidas"). |
| `worked_hours_percent` | Horas trabalhadas sobre a estimativa, em % (passa de 100 quando estourou); vazio sem estimativa. |
| `remaining_hours`  | O que falta das estimativas das tarefas abertas, em horas; uma tarefa que estourou não soma ("Horas restantes"). |
| `total_hours`      | Horas trabalhadas mais as restantes ("Horas totais").      |
| `hours_percent`    | Horas trabalhadas sobre as totais, em % ("Horas %" do Runrun.it); vazio quando nenhuma tarefa tem estimativa. |
| `created_at`       | Quando o cliente foi criado.                               |
| `company_name`     | A empresa.                                                 |
| `client_id`, `company_id` | Códigos para juntar com outras visões.              |

### `report_teams` — uma linha por equipe

| Coluna         | O que é                                                   |
| -------------- | --------------------------------------------------------- |
| `team`         | O nome da equipe.                                         |
| `is_archived`  | "Sim" se a equipe foi arquivada.                          |
| `is_locked`    | "Sim" se a equipe foi bloqueada: seus quadros não aceitam tarefas nem colunas novas. |
| `members`      | As pessoas, em ordem alfabética, separadas por vírgula.   |
| `managers`     | Os gestores da equipe.                                    |
| `member_count` | Quantas pessoas.                                          |
| `board_count`  | Quantos quadros a equipe vê (um quadro pode estar aberto a várias equipes). |
| `created_at`   | Quando a equipe foi criada.                               |
| `company_name` | A empresa.                                                |
| `team_id`, `company_id` | Códigos para juntar com outras visões.           |

### `report_permission_profiles` — uma linha por perfil de permissão

Cada pessoa tem exatamente um perfil (Configurações › Perfis). Os quatro primeiros vêm com a
empresa; os outros são os que ela criou.

| Coluna              | O que é                                                                     |
| ------------------- | --------------------------------------------------------------------------- |
| `profile`           | O nome do perfil.                                                           |
| `description`       | A descrição.                                                                |
| `built_in_for_role` | Para os perfis que vêm com a empresa, o papel para o qual foi feito ("Gestor"); vazio nos outros. |
| `is_built_in`       | "Sim" para os quatro perfis que vêm com a empresa.                          |
| `people_count`      | Quantas pessoas têm este perfil.                                            |
| `people`            | Essas pessoas, em ordem alfabética, separadas por vírgula.                  |
| `permissions`       | As permissões ligadas, separadas por vírgula (`tasks.create, tasks.delete`); "Todas" no Administrador (P.O.). |
| `company_name`      | A empresa.                                                                  |
| `profile_id`, `company_id` | Códigos para juntar com outras visões.                               |

Uma permissão que alcança só parte das coisas traz o alcance depois da chave, entre parênteses:
`tasks.delete (da equipe)`. As palavras são `as próprias`, `da equipe`, `todas` e
`os que administra`; sem parênteses, a permissão não tem alcances, ou foi gravada antes deles e
alcança tudo o que a chave permite.

As permissões usam a chave em inglês do catálogo; o nome que a tela mostra está nos textos da
interface, `apps/web/src/i18n/pt-BR.json` (por exemplo `boards.edit_stages` é "Etapas").

### `report_errors` — uma linha por erro diferente

Os erros que as pessoas encontraram ao usar o sistema, registrados sozinhos (no servidor e no
navegador) e pelo "Reportar problema" do menu da conta. Erros iguais (mesmo tipo, mensagem, ponto
do código e tela ou rota) são uma linha só, que conta quantas vezes e para quantas pessoas
aconteceu. Boa para ver o que mais atrapalha e o que já foi resolvido. Os detalhes de cada vez
(quem, quando, o rastro do código) ficam em Configurações › Erros, só para administradores.

| Coluna             | O que é                                                                                                                       |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `error_message`    | A mensagem do erro (ou, num problema relatado, o que a pessoa escreveu).                                                      |
| `kind`             | "Erro no servidor", "Erro no navegador", "Promessa rejeitada no navegador", "Erro ao mostrar a tela", "Falha ao chamar o servidor" ou "Problema relatado". |
| `route`            | A rota do servidor (`/api/v1/tasks/:number`) ou a tela (`/tasks/:number`); números e códigos viram `:number` e `:id`.       |
| `status`           | "Aberto", "Resolvido" ou "Ignorado". Um erro resolvido que acontece de novo volta a "Aberto".                                 |
| `first_seen_at`    | A primeira vez que aconteceu, no fuso da empresa.                                                                             |
| `last_seen_at`     | A última vez, no fuso da empresa.                                                                                             |
| `occurrence_count` | Quantas vezes aconteceu, todas (mesmo as que já não são guardadas uma a uma).                                                 |
| `user_count`       | Para quantas pessoas diferentes. Erros sem ninguém conectado (a tela de login) não contam pessoa.                             |
| `top_frame`        | O ponto do código onde aconteceu (a primeira linha do rastro), ou vazio.                                                      |
| `company_name`     | A empresa.                                                                                                                    |
| `error_group_id`, `company_id` | Códigos para juntar com outras visões.                                                                            |

### `report_activity_log` — uma linha por coisa feita na empresa

O que Configurações › Log de atividades mostra aos administradores, e também o que a importação do
Runrun.it trouxe, que a tela deixa de fora (aqui, `done_by` = "Importação do Runrun.it"; filtre por
essa coluna para ver o mesmo que a tela): o que foi feito na empresa, não o trabalho do dia a dia nas tarefas (esse fica em `report_task_history`). Entram
pessoas criadas, desativadas, reativadas, renomeadas ou apagadas, perfis dados a alguém, senhas
redefinidas; perfis de permissão; equipes e quem entra ou sai delas (e como líder); tarefas
apagadas; quadros, suas etapas e quem os vê; regras de colunas, tarefas encadeadas e automações;
projetos, clientes, tipos de tarefa, tags e motivos de justificativa; feriados da empresa, e-mail, backups
(configurações, destinos, Fazer backup agora, backups baixados e excluídos, Ativar backups neste
servidor; não os backups antigos que o sistema apaga toda noite para guardar só os últimos, como
também ficam de fora os passos do próprio backup), webhooks, tokens e
credenciais de API; relatórios personalizados; e o que a importação do Runrun.it trouxe (pessoas,
equipes, clientes, projetos, quadros, etapas e tipos; nunca as tarefas e comentários, que são
milhares a cada importação). Vem da tabela `events`, que guarda para sempre tudo o que aconteceu.

| Coluna           | O que é                                                                                                                       |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `happened_at`    | Quando aconteceu, no fuso da empresa.                                                                                         |
| `done_by`        | Quem fez: o nome da pessoa (ou do bot), "Token: …" (uma integração), "Importação do Runrun.it", "Regra automática" ou "Sistema" (correções feitas pelo próprio sistema). |
| `action`         | A Ação, como a tela a mostra: "Criação de usuário", "Alteração de usuário", "Apagar tarefa", "Criação de etapa", "Regras e automações", "Configurações da empresa", "Importação do Runrun.it"… |
| `subject`        | Sobre o que foi: a pessoa, equipe, quadro, projeto, cliente, tipo, tag, motivo de justificativa, perfil, webhook, token ou relatório, pelo nome de hoje; se já foi apagado, pelo nome que tinha. Uma tarefa apagada aparece como "#64246 - título". Para uma etapa, regra ou feriado, é o quadro ou a empresa. Um destino de backup aparece pelo nome que tinha; um backup, pelo nome do arquivo. |
| `detail_name`    | O nome da etapa, da automação ou do feriado, quando é disso que se trata; vazio nos outros casos.                             |
| `company_name`   | A empresa.                                                                                                                    |
| `event_type`     | O nome técnico do acontecimento (`board.stage_created`…), para quem precisar.                                                 |
| `event_sequence` | A ordem em que foi gravado: ordene por esta coluna para ver a sequência exata.                                                |
| `event_id`, `entity_id`, `actor_id`, `company_id` | Códigos para juntar com outras visões (`entity_id` é o código daquilo que mudou; `actor_id`, o da pessoa quando foi uma pessoa). |

Uma mudança de idioma ou fuso da própria pessoa (Meu perfil), uma coluna arrastada para outro
lugar e um motivo de justificativa mudado de ordem não entram: não são administração. A lista de acontecimentos que entram está em
`packages/shared/src/activity-log.ts`.

### `report_custom_reports` — uma linha por relatório personalizado salvo

Os relatórios em SQL que a empresa salvou em Relatórios › Personalizados (ver
[`docs/reports.md`](reports.md#personalizados-custom-sql-reports)), com quantas vezes cada um rodou.

| Coluna        | O que é                                                                          |
| ------------- | -------------------------------------------------------------------------------- |
| `company`     | A empresa.                                                                       |
| `report`      | O nome do relatório.                                                             |
| `description` | A descrição (vazia quando não há).                                               |
| `sql`         | A consulta, como foi salva.                                                      |
| `created_by`  | Quem criou.                                                                      |
| `updated_by`  | Quem alterou por último (quem criou, enquanto ninguém alterou).                  |
| `created_at`  | Quando foi criado, no fuso da empresa.                                           |
| `updated_at`  | A última alteração, no fuso da empresa.                                          |
| `run_count`   | Quantas vezes rodou (Executar e cada download; Testar não conta aqui).           |
| `last_ran_at` | A última vez que rodou, no fuso da empresa; vazio se nunca rodou.                |
| `report_id`, `company_id` | Códigos para juntar com outras visões.                               |

### `report_custom_report_runs` — uma linha por execução de relatório personalizado

O registro de cada vez que alguém rodou SQL em Relatórios › Personalizados: Executar, cada download
de Excel ou CSV e cada Testar. Guarda quem, quando, quantas linhas e quanto tempo, nunca as linhas
do resultado. Excluir um relatório mantém as execuções dele, com o nome que tinha.

| Coluna             | O que é                                                                                           |
| ------------------ | ------------------------------------------------------------------------------------------------- |
| `company`          | A empresa.                                                                                        |
| `report`           | O nome do relatório quando rodou, ou "Teste sem salvar" para um Testar de SQL ainda não salvo.    |
| `is_test`          | "Sim" para um Testar (as primeiras 100 linhas), "Não" para Executar e downloads.                  |
| `ran_by`           | Quem rodou.                                                                                       |
| `ran_at`           | Quando, no fuso da empresa.                                                                       |
| `outcome`          | "Concluído", "Recusado pelo banco" (a consulta tinha um erro ou lia o que não pode) ou "Tempo esgotado" (passou de 30 segundos). |
| `row_count`        | Quantas linhas vieram (0 quando não concluiu).                                                    |
| `is_truncated`     | "Sim" quando o resultado tinha mais linhas que o limite (10.000; 100 no Testar) e foi cortado.    |
| `duration_seconds` | Quanto tempo levou, em segundos, com milésimos.                                                   |
| `sql`              | A consulta como estava salva (ou testada) naquele momento; os valores escolhidos nos filtros não são guardados. |
| `run_id`, `report_id`, `ran_by_id`, `company_id` | Códigos para juntar com outras visões; `report_id` fica vazio num teste sem salvar ou depois de o relatório ser excluído. |

## Exemplos de perguntas

Cole o SQL no Power Query (Opções avançadas), numa consulta do LibreOffice Base ou em qualquer
programa de SQL. Troque as datas pelas do período que você quer.

**Por que as tarefas voltam: reaberturas por motivo em novembro de 2026**

```sql
SELECT COALESCE(reason, '(sem motivo)') AS motivo, COUNT(*) AS reaberturas,
       ROUND(AVG(hours_from_finish_to_reopen), 1) AS horas_depois_da_entrega_em_media
FROM report_task_reopenings
WHERE reopened_at >= '2026-11-01' AND reopened_at < '2026-12-01'
GROUP BY motivo
ORDER BY reaberturas DESC;
```

**Entregues sem o anexo exigido em novembro de 2026, por quem entregou**

```sql
SELECT moved_by AS quem, missing AS faltou, COUNT(DISTINCT task_id) AS tarefas
FROM report_column_rule_bypasses
WHERE is_delivery = 'Sim' AND moved_at >= '2026-11-01' AND moved_at < '2026-12-01'
GROUP BY quem, faltou
ORDER BY tarefas DESC;
```

**Horas planejadas na planning e horas gastas, por especificação**

```sql
SELECT task_number AS especificacao, planned_task_type AS tarefa,
       planned_hours AS planejadas, worked_hours AS gastas, created_task_numbers AS criadas
FROM report_planned_estimates
ORDER BY task_number, planned_task_type;
```

**Tarefas entregues por cliente em novembro de 2026**

```sql
SELECT client, COUNT(*) AS entregues
FROM report_tasks
WHERE delivered_at >= '2026-11-01' AND delivered_at < '2026-12-01'
GROUP BY client
ORDER BY entregues DESC;
```

**Horas por cliente no mês**

O tempo trabalhado ainda não é registrado no Project RR (chega com o cronômetro). Até lá, a
melhor estimativa é a estimativa de cada tarefa entregue, ou o esforço padrão do seu tipo quando
ela não tem (as contínuas não têm nenhuma das duas):

```sql
SELECT client, SUM(COALESCE(estimate_hours, type_standard_effort_hours)) AS horas_estimadas,
       COUNT(*) AS tarefas
FROM report_tasks
WHERE delivered_at >= '2026-11-01' AND delivered_at < '2026-12-01'
GROUP BY client
ORDER BY horas_estimadas DESC;
```

**Tarefas abertas de cada pessoa**

```sql
SELECT person, COUNT(*) AS abertas
FROM report_task_assignees
WHERE is_delivered = 'Não'
GROUP BY person
ORDER BY abertas DESC;
```

**Tarefas atrasadas (prazo passou e não foram entregues)**

O "agora" do servidor está em UTC; para São Paulo tire 3 horas:

```sql
SELECT task_number, title, board, assignees, desired_due_at
FROM report_tasks
WHERE is_delivered = 'Não' AND desired_due_at < CURRENT_TIMESTAMP AT TIME ZONE 'America/Sao_Paulo'
ORDER BY desired_due_at;
```

**Quantas vezes cada tarefa foi reaberta**

```sql
SELECT task_number, task_title, COUNT(*) AS reaberturas
FROM report_task_history
WHERE action = 'Reabriu'
GROUP BY task_number, task_title
ORDER BY reaberturas DESC;
```

**Quanto tempo do pedido até a entrega, por tipo (em dias)**

```sql
SELECT task_type, ROUND(AVG(EXTRACT(EPOCH FROM (delivered_at - created_at))) / 86400, 1) AS dias_em_media
FROM report_tasks
WHERE delivered_at IS NOT NULL
GROUP BY task_type;
```

**Comentários por pessoa no mês**

```sql
SELECT author, COUNT(*) AS comentarios
FROM report_comments
WHERE written_at >= '2026-11-01' AND written_at < '2026-12-01'
GROUP BY author
ORDER BY comentarios DESC;
```

**Tarefas de um projeto com as pessoas e os comentários (juntando visões)**

```sql
SELECT t.task_number, t.title, t.assignees, c.author, c.written_at, c.comment_text
FROM report_tasks AS t
LEFT JOIN report_comments AS c ON c.task_id = t.task_id
WHERE t.project = 'Site novo'
ORDER BY t.task_number, c.written_at;
```

**Horas previstas de cada pessoa na semana, e quem está de férias em dezembro**

```sql
SELECT person, weekly_work_hours FROM report_weekly_work_hours
WHERE is_active_person = 'Sim' ORDER BY person;

SELECT person, starts_on, ends_on, work_hours_off, note
FROM report_time_off
WHERE starts_on <= '2026-12-31' AND ends_on >= '2026-12-01'
ORDER BY starts_on;
```

**Horas que faltaram em novembro de 2026, por pessoa, sem contar férias e feriados**

```sql
SELECT person, SUM(required_hours) AS horas_pedidas, SUM(worked_hours) AS horas_registradas,
       SUM(missing_hours) AS horas_que_faltaram,
       COUNT(*) FILTER (WHERE day_type = 'Férias') AS dias_de_ferias
FROM report_daily_hours
WHERE worked_on BETWEEN '2026-11-01' AND '2026-11-30' AND is_active_person = 'Sim'
GROUP BY person
ORDER BY horas_que_faltaram DESC;
```

## Para quem administra o banco

### Criar o usuário das planilhas

O comando cria ou atualiza um papel PostgreSQL com SELECT apenas nas visões `report_*` (47). Requer um
superusuário do PostgreSQL (normalmente `postgres`): só ele pode dar ao papel o limite de arquivos
temporários (veja [Limites](#limites)). Não use a conta de execução do aplicativo. As senhas abaixo
são exemplos, forneça valores reais pelo ambiente:

```powershell
$env:DATABASE_URL = 'postgresql://administrador:senha@servidor:5432/rr?sslmode=verify-full'
$env:REPORT_READER_PASSWORD = 'uma-senha-longa-e-aleatoria'
pnpm report-reader
```

`REPORT_READER_PASSWORD` exige 12 caracteres. `REPORT_READER_USER` é opcional (padrão
`rr_report_reader`). Não existe `REPORT_READER_HOST`: restrinja rede e TLS em `pg_hba.conf`
(exemplo em [deployment.md](deployment.md#network-access-and-tls)).
Executar novamente troca a senha e atualiza os grants e os limites. O comando recusa assumir um papel
existente que não tenha sido criado por ele. O SQL de grants fica em
`packages/db/sql/report-reader.sql`; o CLI cria o papel e preenche o identificador com segurança.

Não há acesso às tabelas que guardam senhas/tokens. Visões usam privilégios do seu dono,
normalmente `rr_migrator`, que deve continuar existindo. As funções de calendário/cronômetro
são somente leitura, com search_path fixo; o papel das planilhas não pode criar objetos nem
alterar dados, inclusive se mudar seu default de transação somente leitura.

O mesmo papel roda os **relatórios personalizados** do aplicativo (Empresa › Relatórios ›
Personalizados). Para ligá-los, dê à API a URL desse papel em `REPORT_READER_DATABASE_URL`:

```powershell
$env:REPORT_READER_DATABASE_URL = 'postgresql://rr_report_reader:senha@servidor:5432/rr?sslmode=verify-full'
```

Nunca use ali o usuário do aplicativo: a API confere antes de cada execução e recusa um papel com
mais poderes que o das planilhas. Os limites (só leitura, uma consulta, 30 segundos, 10.000 linhas)
estão em [`docs/reports.md`](reports.md#personalizados-custom-sql-reports).

### Limites

Uma planilha pesada ou um relatório personalizado mal escrito não deve encher a memória ou o disco
de um servidor pequeno (2 CPUs, 4 GB) nem ocupar todas as conexões. `pnpm report-reader` dá ao
papel das planilhas (constantes em `packages/db/src/report-reader.ts`):

| Limite                                       | Valor | O que faz                                                                                |
| -------------------------------------------- | ----- | ---------------------------------------------------------------------------------------- |
| `CONNECTION LIMIT`                           | 10    | Conexões ao mesmo tempo; os relatórios personalizados usam até 4 por processo da API     |
| `statement_timeout`                          | 60 s  | Uma consulta que passa disso para                                                        |
| `work_mem`                                   | 16 MB | Memória de cada ordenação ou junção antes de usar o disco                                |
| `temp_file_limit`                            | 1 GB  | Disco de arquivos temporários por sessão; a consulta que passa disso para                |
| `idle_in_transaction_session_timeout`        | 10 min | Fecha a sessão que deixou uma transação aberta e parada, que atrasaria a limpeza do banco |

Um papel criado antes desses limites não os tem: rode `pnpm report-reader` de novo. Os relatórios
personalizados recusam um papel sem `temp_file_limit` (`reader_too_powerful`).

O que eles não seguram, porque o PostgreSQL não oferece como:

- **`work_mem` é um ajuste de cada sessão.** Só um superusuário muda `temp_file_limit`, mas
  qualquer papel pode aumentar o próprio `work_mem` e o próprio `statement_timeout` (`SET`
  numa conexão de planilha). Os relatórios personalizados fixam `work_mem` em cada execução e
  recusam, antes de rodar, SQL que cite `set_config` ou uma função que roda SQL escrito em texto
  (`query_to_xml`, `ts_stat`…); numa conexão direta de planilha isso não tem como ser impedido.
- **Nem toda memória passa por `work_mem`.** Funções como `repeat`, `string_agg` ou `array_agg`
  sobre muitas linhas montam valores grandes na memória. O tempo limite e o tamanho máximo do
  resultado dos relatórios personalizados (64 MB) seguram a maioria dos casos, não todos.

Por isso, dê a senha das planilhas e a permissão **Relatórios SQL** só a quem pode
ver tudo (veja o aviso em [Como as visões funcionam](#como-as-visões-funcionam)): o que sobra é um
risco de alguém de confiança travar o banco por engano, não de alguém de fora. No Linux, uma
consulta que passa da memória livre faz o kernel matar um processo do PostgreSQL, e o PostgreSQL
então reinicia e derruba todas as conexões. O PostgreSQL recomenda `vm.overcommit_memory = 2`
([Linux Memory Overcommit](https://www.postgresql.org/docs/current/kernel-resources.html#LINUX-MEMORY-OVERCOMMIT))
para que a consulta termine com "out of memory" em vez disso; o ajuste vale para todos os
programas do servidor, então teste depois que a API, o worker e a busca sobem e funcionam. Se o
uso de planilhas for pesado, uma réplica só de leitura para elas tira o risco do servidor principal.

### Fuso horário

`companies.timezone` define a zona. Instantes são `timestamptz(3)` em UTC; as visões convertem
com `AT TIME ZONE`, usando o banco de zonas nativo do PostgreSQL, inclusive horário de verão
histórico. `time_zone_offsets` permanece apenas por compatibilidade histórica. Datas de
calendário e horas da jornada continuam DATE/TIME. Não é necessário carregar tabelas MySQL.
A visão de férias/folgas usa `generate_series` e não tem mais o limite histórico de 1.000 dias.

### Para desenvolvedores

- As visões são criadas em migrações (a instalação inicial é `0000_baseline.sql`). Toda mudança de
  esquema que acrescente ou mude algo que as pessoas contariam atualiza a visão correspondente
  numa migração, no mesmo branch, e este documento.
- Uma migração não altera tabela, enum ou visão que outra migração ainda não lançada criou: a
  mudança vai na própria migração que criou (`migration-patches.regression.test.ts`; ver
  [development.md](development.md#migrations)).
- Uma visão nova precisa da sua linha `GRANT SELECT` em `packages/db/sql/report-reader.sql`
  (`report-reader.test.ts` falha sem ela) e da sua seção aqui.
- Os testes de `packages/db/src/report-views.test.ts` montam uma pequena empresa e leem cada
  visão como uma planilha lê.

### Tabelas sem visão

Algumas tabelas guardam preferências de cada pessoa, não coisas que se contam num relatório. Elas
não têm visão `report_*`, e o usuário das planilhas não as lê.

- `board_favourites`: os quadros que cada pessoa marcou com ★ no seletor de quadros (eles aparecem
  primeiro na lista). Uma linha por pessoa e quadro: `user_id`, `board_id` e `created_at` (UTC).
  As linhas somem junto com o quadro ou com a pessoa. Criada em `0016_board_favourites.sql`.

- `personal_task_priorities`: a ordem que cada pessoa deu às suas tarefas em Eu › Tarefas para mim
  › Por prioridade (a lista de prioridades pessoal do Runrun.it). Uma linha por pessoa e tarefa
  colocada: `user_id`, `task_id`, `position` (1 é a mais importante; nunca se repete para a mesma
  pessoa) e `saved_at` (UTC, quando a pessoa salvou essa ordem). Cada vez que a pessoa arrasta, a
  ordem inteira é trocada (evento `user.task_priorities_set`). Só entram tarefas que a pessoa vê;
  uma tarefa entregue ou sem a pessoa alocada continua na ordem. As linhas somem junto com a
  tarefa ou com a pessoa. Criada em `0006_personal_task_priorities.sql`.

- `recent_tasks`: as Tarefas recentes de cada pessoa, o relógio da barra do topo. Uma linha por
  pessoa e tarefa que ela abriu: `user_id`, `task_id` e `opened_at` (UTC, a última vez que abriu).
  Abrir de novo só muda `opened_at`; cada pessoa guarda no máximo as 30 mais recentes, e as mais
  antigas saem a cada abertura. "Limpar tudo" apaga as linhas da pessoa. É anotação sobre uma
  pessoa, não história da tarefa: não passa por comando e não grava evento (gravar um evento por
  abertura encheria `events`, que é permanente, sem dizer nada da tarefa). **Privada**: só a
  própria pessoa a lê, nem administradores; por isso não tem visão e o usuário das planilhas não
  tem acesso a ela. As linhas somem junto com a tarefa ou com a pessoa. Criada em
  `0022_recent_tasks.sql`.

- `board_column_rules`, `required_attachment_extensions` e `board_column_rule_task_types`: as
  Regras de colunas, lidas por pessoas em `report_column_rules`. `board_column_rules` tem uma linha
  por regra (`board_id`, `stage_id`, `requirement` = `attachment_extension`,
  `is_for_every_task_type`); `required_attachment_extensions`, as extensões de cada regra
  (`rule_id`, `extension` como ".sql"); `board_column_rule_task_types`, os tipos de uma regra que
  não vale para todos (`rule_id`, `task_type_id`). Somem com o quadro ou a coluna. Criadas em
  `0040_column_rules.sql`.

Outras guardam o que o aplicativo precisa para funcionar e também não têm visão:

- `deleted_tasks`: uma linha por tarefa apagada de vez, para que seu número nunca seja dado de
  novo. `task_id` (o código da tarefa apagada, o mesmo de `events.entity_id`), `company_id`,
  `number`, `title` (o título quando foi apagada) e `deleted_at` (UTC). O que aconteceu com ela
  está em `report_task_history`. Criada em `0017_integrity.sql`.
- `events_task_board_idx`: um índice (não uma coluna) dos eventos que põem uma tarefa num quadro
  ou a tiram dele (`task.created`, `task.imported`, `task.moved`, `task.deleted`), pelos quadros
  que cada um cita. Com ele os Gráficos do sprint acham as tarefas que já passaram por um quadro
  sem ler todos os eventos da empresa. Não muda nada no que as planilhas leem. Criado em
  `0013_events_task_board_index.sql`.
- `events_task_chart_idx`: um índice (não uma coluna) dos eventos de tarefa que os Gráficos do
  sprint leem (criada, importada, mudou de etapa ou de quadro, apagada, e as edições que mudam a
  estimativa ou o título), por tarefa e ordem. Deixa de fora os salvamentos de descrição, que
  numa tarefa longa são a maior parte do seu histórico. Não muda nada no que as planilhas leem.
  Criado em `0014_sprint_chart_events_index.sql`.
- `events_activity_log_idx`: um índice (não uma coluna) dos eventos que o Log de atividades
  lista, por empresa e data. Com ele cada página do log e o seu total leem só esses eventos, e
  não todo o histórico das tarefas. Não muda nada no que as planilhas leem. Criado em
  `0018_activity_log.sql`, refeito em `0020_permission_reach.sql`, com os motivos de
  justificativa, e em `0023_backups.sql`, com os backups.
- `task_assignees_user_task_idx`, `task_followers_user_task_idx`, `tasks_id_stage_idx` e
  `tasks_created_by_stage_idx`: índices (não colunas) com que o Eu acha as tarefas abertas de uma
  pessoa (para mim, que criei, que sigo) sem ler do disco cada tarefa já entregue que ela teve.
  Guardam a etapa ao lado do código da tarefa e do criador. Não mudam nada no que as planilhas
  leem. Criados em `0010_eu_open_task_indexes.sql`.
- `events_task_moves_idx` e `tasks_stage_work_idx`: dois índices (não colunas) para Equipes.
  O primeiro guarda só as mudanças de etapa (`task.moved`), por tarefa e data, e dá a última de
  cada tarefa sem ler o resto do seu histórico; o segundo guarda, por etapa, o que as contagens de
  Equipes precisam de cada tarefa (empresa, quadro, número, urgência, prazo e estimativa), e assim
  as tarefas abertas são achadas pelas suas etapas sem ler a tabela inteira. Não mudam nada no que
  as planilhas leem. Criados em `0011_equipes_open_work_indexes.sql`.
- `tasks_project_totals_idx`: um índice (não uma coluna) para Todos os clientes e Todos os
  projetos. Guarda, por projeto, o que os totais de uma página somam de cada tarefa (etapa,
  estimativa) e o que a visibilidade confere (empresa, quadro, código), e assim os totais saem do
  índice sem ler do disco as tarefas dos projetos da página, espalhadas pela tabela inteira. Não
  muda nada no que as planilhas leem. Criado em `0012_project_client_totals_index.sql`.
- `tasks_company_table_idx` e `tasks_company_title_idx`: dois índices (não colunas) para Empresa ›
  Tarefas. O primeiro guarda as tarefas da empresa pelo número, com o que a lista confere e ordena
  de cada uma (quadro, etapa, projeto, tarefa principal, criador, tipo, urgência e estimativa); o
  segundo, pelo título. Assim cada página e a sua contagem são lidas dos índices, sem ler da tabela
  cada tarefa que a pessoa vê. Não mudam nada no que as planilhas leem. Criados em
  `0013_tasks_list_indexes.sql`.
- `tasks.created_from_task_number`: o número da tarefa de onde esta foi criada. Fica quando
  aquela tarefa é apagada (`created_from_task_id` fica vazio). Aparece em `report_tasks`.
- `tasks.entered_stage_at` (UTC): quando a tarefa entrou na etapa em que está (ao ser criada, ou
  na última vez que veio de outra etapa); numa etapa de entregues, quando foi entregue. As colunas
  de entregues do quadro listam as mais novas primeiro, uma página por vez, com o índice
  `tasks_stage_entered_idx`; `tasks_board_stage_idx` conta as tarefas de cada coluna e
  `tasks_stage_order_idx` dá a primeira página de cada coluna na ordem do quadro (migração
  `0004_board_load_indexes.sql`). Para as
  tarefas que já existiam, `0025_stage_entered.sql` preencheu com a última mudança para essa
  etapa, ou com a criação; as importadas já entregues ficaram com a data de criação, e uma nova
  importação dá a data de encerramento do Runrun.it às tarefas que cria ou muda de etapa. Por isso `report_tasks.delivered_at`
  continua lendo os eventos (e `runrunit_closed_at`), e não esta coluna.
- `tasks.runrunit_started_at` e `tasks.runrunit_closed_at` (UTC): para uma tarefa importada, o
  `start_date` e o `close_date` do Runrun.it: quando o trabalho nela começou lá e quando foi
  fechada (entregue ou abortada). Vazias nas tarefas criadas aqui, e nas importadas antes de
  `0036_sprint_dates.sql` até a próxima importação (`pnpm import:runrunit -- --only=tasks`, que
  lê o cache e só preenche o que mudou, com um evento `task.imported` por tarefa). Os eventos da
  importação têm a data em que ela rodou; os Gráficos do sprint leem a vida da tarefa importada
  destas datas. Aparecem em `report_tasks` (`runrunit_started_at`, e `delivered_at` das que
  vieram entregues).
- `permission_profiles`: os perfis de permissão (spec §23). `name`, `description` e
  `built_in_role` (o papel para o qual um dos quatro perfis da empresa foi feito: `admin`,
  `manager`, `member`, `guest`; vazio nos perfis que a empresa criou). Aparece em
  `report_permission_profiles`. Criada em `0019_permission_profiles.sql`. `has_reaches` diz se as
  permissões do perfil já têm alcance; é `false` só num perfil gravado antes dos alcances, até a
  API convertê-lo ao iniciar (criado em `0020_permission_reach.sql`; não aparece nas visões, pois é
  controle interno da conversão). A conversão não toca o Administrador (P.O.) nem os perfis só de
  leitura dos robôs: se foram gravados antes dos alcances, ficam `false` para sempre, sem efeito.
- `permission_profile_grants`: uma linha por permissão ligada num perfil: `profile_id`,
  `permission_key` (a chave do catálogo, como `tasks.create`), `reach` (o alcance: `own`, `team`,
  `all` ou `administered`; vazio numa permissão sem alcances e numa gravada antes deles, que
  alcança o máximo da chave; criado em `0020_permission_reach.sql`, e `report_permission_profiles`
  o mostra em palavras) e `created_at` (UTC). O Administrador (P.O.) não tem linhas: tem todas,
  sempre.
- `users.profile_id`: o perfil da pessoa; nunca vazio. Aparece como `profile` em `report_people`.
  Ser administrador é ter o perfil Administrador (P.O.), nunca só `users.role = 'admin'`. O
  `role` acompanha o perfil: `admin` só no Administrador; num perfil que vem com a empresa, o
  `built_in_role` dele; num perfil da empresa, o papel que a pessoa tinha, e `member` para quem
  era `admin`. A API, ao iniciar, corrige as linhas em que os dois discordam, cada uma com um
  evento `user.profile_assigned` do Sistema.
- Meu perfil, em `users` (criadas em `0037_my_profile.sql`, todas opcionais): `time_zone` (o
  fuso dela; vazio quer dizer o da empresa), `avatar_file_key` (a foto: o nome do arquivo na
  pasta de arquivos, `RR_FILES_DIR`, como `attachments.file_key`) e `avatar_content_type`
  (`image/png`, `image/jpeg`, `image/webp` ou `image/gif`). `report_people` mostra o fuso e se há foto. Cada
  mudança fica num evento `user.updated` (a foto, em `user.photo_changed`; a senha, em
  `user.password_changed`, sem a senha). `0037_my_profile.sql` criou também `job_title`,
  `phone_number`, `birth_date` e `works_here_since` (Cargo, Telefone, Data de nascimento, Na
  empresa desde); `0038_remove_profile_details.sql` os tirou no mesmo dia, a pedido do usuário.
  Eventos `user.updated` antigos ainda podem ter `jobTitle`, `phoneNumber`, `birthDate` e
  `worksHereSince`: o histórico não muda.
- `users.is_password_change_required` (criada em `0003_password_change_required.sql`): `true`
  depois que um administrador deu uma senha temporária à pessoa em Configurações › Usuários ›
  Acesso (evento `user.password_reset`, sem a senha), e para quem acabou de ser criado em
  Adicionar usuário, cuja senha inicial é obrigatória (evento `user.created`); volta a `false` quando ela escolhe a sua
  (`user.password_changed`). Enquanto for `true`, a sessão dela só serve para trocar a senha. Não
  aparece em nenhuma visão `report_*`: é um estado da conta, não algo que se conta numa planilha.
- `users.is_setup_account` (criada em `0004_setup_account.sql`): `true` só no usuário `admin`
  que o `install.sh` cria (evento `user.setup_account_marked`), no máximo um por empresa (índice
  único parcial `users_setup_account_unique`). Ele só cadastra pessoas e é a única pessoa que se
  exclui de vez: Configurações › Usuários › Excluir apaga a linha e as dele (sessões, jornada,
  folgas, equipes, notificações) e grava `user.deleted`; os eventos antigos ficam. `report_people`
  mostra a coluna `is_setup_account`.
- `time_entries`: os períodos de tempo (spec §15, §24), lidos em `report_time_entries`.
  `source` (`timer`, `manual` ou `imported`), `started_at` e `ended_at` (UTC; vazios fora do
  cronômetro), `worked_on` (o dia, no fuso da empresa), `duration_seconds` (negativo num ajuste
  que tira tempo, ou no tempo importado que o Runrun.it lista como tirado), `stage_id`, `note`. `running_user_id` é calculada: o id da pessoa enquanto o
  cronômetro dela está ligado, com uma chave única, de modo que cada pessoa tem no máximo um
  cronômetro ligado. As linhas somem junto com a tarefa. Criada em `0024_time_entries.sql`.
- `error_groups`: um erro diferente por linha (o registro de erros), lido em `report_errors`.
  `fingerprint` (SHA-256 da empresa, do tipo, da mensagem, da primeira linha do rastro e da rota:
  o que faz dois erros serem "o mesmo"), `kind` (`server_error`, `browser_error`,
  `unhandled_rejection`, `render_error`, `api_failure`, `manual_report`), `message`, `top_frame`,
  `route`, `status` (`open`, `resolved`, `ignored`; cada mudança fica no evento
  `error_group.updated`), `first_seen_at` e `last_seen_at` (UTC), `occurrence_count`,
  `user_count`. Criada em `0026_error_registry.sql`.
- `error_occurrences`: cada vez que um erro aconteceu: `group_id`, `user_id` (vazio sem login),
  `occurred_at` (UTC), `message`, `stack` (o rastro do código), `path` (a tela ou o endereço, sem
  o que vem depois de `?`), `method` e `status_code` (nas chamadas ao servidor), `request_id`
  (para achar o pedido no log do servidor), `user_agent` (o navegador), `app_build` (a versão do
  aplicativo web, `RR_BUILD`) e `note` (o que a pessoa escreveu em "Reportar problema"). Só as 50
  mais recentes de cada erro ficam; as mais antigas são apagadas quando chegam novas (o total
  continua em `occurrence_count`). Nunca guarda o corpo de um pedido, senhas, tokens nem cookies.
- `error_group_users`: quem já encontrou cada erro (`group_id`, `user_id`, `created_at`), para
  `user_count` contar cada pessoa uma vez só.
- `events.task_id`: coluna calculada a partir do conteúdo do evento: a tarefa de que fala um
  evento de comentário, anexo, notificação ou tempo (vazia nos outros). Serve para o histórico de uma
  tarefa achar esses eventos depois que o comentário ou o anexo foi apagado.
- `boards.is_locked`: o quadro foi bloqueado (Quadros › ⋯ › Bloquear) e não aceita tarefas nem
  colunas novas. Aparece em `report_boards`. Criada em `0022_board_lock.sql`.
- `boards.sprint_starts_on` e `boards.sprint_ends_on` (datas, sem hora, no fuso da empresa): o
  primeiro e o último dia do sprint, definidos em Quadros › ⋯ › Configurações › Geral; quem muda fica no
  evento `board.updated`. O Runrun.it não tem datas de sprint, então os quadros importados começam
  sem elas. Aparecem em `report_boards`. Criadas em `0036_sprint_dates.sql`.
- `board_stages.is_organized_automatically`: "Automático" de Organizar coluna. Ligado, toda tarefa
  que entra na coluna (criada nela ou movida para ela de outra coluna ou quadro) vai para o seu
  lugar na ordem do quadro (`board_organize_order`), logo acima da primeira tarefa que vem depois
  na ordem; mover dentro da coluna continua livre. Aparece em `report_boards`
  (`automatically_organized_stages`). Criada em `0007_board_organize_order.sql`.
- `board_organize_order`: a ordem de Organizar coluna de cada quadro, um item por linha:
  `board_id`, `place` (1 é o primeiro), `is_urgent` (o item das tarefas urgentes) ou
  `task_type_id` (um tipo; sempre um dos dois), `set_by` e `set_at` (UTC). As linhas somem com o
  quadro. Aparece em `report_board_organize_order`. Criada em `0007_board_organize_order.sql`.
- `teams.is_locked`: a equipe foi bloqueada (Configurações › Equipes › Bloquear): os quadros dela
  não aceitam tarefas nem colunas novas, e nenhum quadro novo entra nela. Aparece em
  `report_teams`. Criada em `0022_board_lock.sql`.
- `board_teams`: as equipes que veem cada quadro (Quadros › ⋯ › Configurações › Geral › Acesso),
  uma linha por quadro e equipe: `board_id`, `team_id`, `company_id` e `created_at` (UTC, quando o quadro foi
  aberto à equipe). Um quadro pode ter nenhuma, uma ou várias. Substitui `boards.team_id`, que saiu
  em `0029_board_teams.sql` depois de copiada para cá. As linhas somem com o quadro. Aparece em
  `report_boards` (`teams`), `report_board_teams` e `report_teams` (`board_count`).
- `task_followers`: quem segue cada tarefa (Seguidores), uma linha por tarefa e pessoa: `task_id`,
  `user_id`, `created_at` (UTC, quando começou a seguir) e `can_edit` (1 quando a pessoa pode
  editar a tarefa sem ver o quadro: "pode editar", dado por quem criou a tarefa, um administrador
  do quadro ou da empresa; quem dá e quem tira fica nos eventos `task.follower_edit_granted` e
  `task.follower_edit_revoked`). Qualquer pessoa ativa da empresa pode seguir; quem segue vê a
  tarefa mesmo sem ver o quadro dela. As linhas somem com a tarefa. Aparece em
  `report_task_followers`. Criada em `0030_task_followers.sql`; `can_edit` em
  `0032_task_follower_edit.sql`.
- `user_work_schedules`: a jornada de cada pessoa, uma linha por pessoa e dia da semana: `user_id`,
  `weekday` (`monday` … `sunday`), `work_minutes` (a carga horária do dia em minutos, 0 numa
  folga), `starts_at` e `ends_at` (o turno, horas do dia da empresa), `lunch_starts_at` e
  `lunch_ends_at` (o almoço, dentro do turno), `created_at` e `updated_at` (UTC). Quem não tem
  linhas tem a jornada padrão; salvar a jornada grava os sete dias de uma vez (evento
  `user.work_schedule_set`). Lida em `report_work_schedules` e `report_weekly_work_hours`.
  Criada em `0033_work_schedules.sql`.
- `user_time_off`: as férias e folgas, uma linha por período: `user_id`, `starts_on` e `ends_on`
  (o primeiro e o último dia, incluídos; no máximo um ano), `note` (opcional), `created_at` e
  `updated_at` (UTC). Eventos `user.time_off_added`, `_updated` e `_removed`. Lida em
  `report_time_off`. Criada em `0033_work_schedules.sql`.
- `company_email_settings`: o servidor de e-mail (SMTP) da empresa (Configurações › E-mail, só
  administradores), uma linha por empresa; sem linha, nada foi salvo e o sistema não envia e-mail.
  `is_enabled` (Ativado), `smtp_host`, `smtp_port`, `smtp_security` (`none`, `starttls` ou
  `ssl_tls`), `smtp_username` (vazio: o servidor aceita sem login), `smtp_password_encrypted` (a
  senha **criptografada** com AES-256-GCM e a chave `RR_SECRETS_KEY` do servidor, nunca a senha
  em si; vazia sem senha), `sender_name` e `sender_address` (o Remetente, como
  "RR <nao-responda@empresa.com>"), `reply_to_address` (Responder para; vazio: as respostas vão
  ao remetente), `created_at` e `updated_at` (UTC). Cada mudança fica no evento
  `company.email_settings_saved`, que diz só se a senha mudou (`password`: `unchanged`, `changed`
  ou `removed`), nunca o valor. **De propósito sem visão `report_*`**: guarda um segredo, e o
  usuário das planilhas não a lê. Criada em `0039_email_settings.sql`.
- `company_backup_settings`: os backups da empresa (Configurações › Backup, só administradores),
  uma linha por empresa; sem linha, nada foi salvo e nenhum backup roda. `is_enabled` (Ligado; só
  liga com uma chave salva), `schedule_week_days` (os dias, por nome: `monday` … `sunday`; pelo
  menos um), `schedule_time_of_day` (a hora, no fuso da empresa), `keep_backup_count` (quantos
  backups bons o servidor guarda, de 1 a 365; os mais antigos são apagados), `includes_database` e
  `includes_files` (o que entra: o banco, os arquivos enviados, ou os dois; nunca nenhum),
  `public_key` (a chave pública age, `age1…`, com que os backups novos são criptografados; vazia
  até ser salva), `last_scheduled_slot_at` (UTC: o último horário da agenda para o qual um backup
  começou, para cada horário rodar uma vez só, e um horário perdido com o worker parado rodar uma
  vez quando ele volta), `installation_id` (o servidor em que os backups rodam: o identificador
  do arquivo `.installation-id` da pasta de backups dele, gravado quando os backups são ligados
  ou no primeiro backup; vazio até lá. Num banco restaurado ou copiado para outro servidor, ele é
  o do servidor de origem, e lá os backups ficam pausados, sem gravar nos destinos do servidor de
  origem, até um administrador apertar Ativar backups neste servidor; o mesmo vale para uma pasta
  de backups refeita ou movida sem esse arquivo), `created_at` e
  `updated_at` (UTC). Cada mudança fica no evento `backup.settings_saved`, que diz se a chave
  mudou (`publicKey`: `unchanged`, `added` quando não havia chave, `changed` ou `removed`); Ativar
  backups neste servidor fica no evento `backup.installation_adopted`. Sem visão `report_*`: é
  controle do próprio aplicativo, mostrado na aba Backup. Criada em `0023_backups.sql`.
- `backup_destinations`: para onde cada backup pronto é copiado, um armazenamento compatível com S3
  ou um servidor SFTP, no máximo um de cada tipo por empresa. `kind` (`s3` ou `sftp`), `name` (o
  nome dado pelo administrador), `is_enabled` (desligado, o destino fica salvo mas não recebe
  cópias); no S3, `s3_endpoint` (o endereço do serviço), `s3_region`, `s3_bucket`, `s3_prefix` (a
  pasta dentro do bucket; vazio: a raiz) e `s3_access_key_id`; no SFTP, `sftp_host`, `sftp_port`,
  `sftp_username`, `sftp_folder` (vazio: a pasta do próprio login), `sftp_authentication`
  (`password` ou `private_key`) e `sftp_host_key_sha256` (a impressão digital da chave do servidor,
  `SHA256:…` como o `ssh-keygen -l` mostra, fixada ao salvar: se o servidor mostrar outra chave, a
  cópia falha). Uma regra do banco deixa preenchidas só as colunas do tipo do destino.
  `secret_encrypted` guarda o segredo **criptografado** com AES-256-GCM e a chave `RR_SECRETS_KEY`
  do servidor (a chave secreta do S3, ou a senha ou a chave privada do SFTP), nunca o segredo em si;
  vazio sem segredo. `created_at` e `updated_at` (UTC). Cada mudança fica nos eventos
  `backup.destination_saved` e `backup.destination_removed`, que dizem só se o segredo mudou
  (`secret`), nunca o valor. **De propósito sem visão `report_*`**: guarda um segredo, e o usuário
  das planilhas não a lê. Criada em `0023_backups.sql`.
- `backup_runs`: cada backup, um por linha. `trigger` (`schedule`: pela agenda; `manual`: Fazer
  backup agora), `requested_by_id` (quem pediu; vazio num backup da agenda, ou se a pessoa foi
  excluída), `status` (`queued` na fila, `running` fazendo, `succeeded` pronto, `failed` falhou; no
  máximo um `running` por empresa), `lease_until` (UTC: até quando o worker segura o backup que
  está fazendo; passado esse horário, o backup conta como interrompido), `started_at` e
  `finished_at` (UTC), `includes_database` e `includes_files` (o que entrou), `public_key` (a
  chave pública com que foi criptografado: backups antigos podem precisar de uma chave antiga),
  `file_name` (`axion-flow-backup-AAAA-MM-DD-HHmm.tar`, no fuso da empresa), `size_bytes`,
  `sha256` (o SHA-256 do arquivo, em hexadecimal), `error_code` (por que falhou, um código como
  `not_enough_space` ou `authentication_failed`; a lista está em
  `packages/shared/src/schemas/backups.ts`) e `error_message` (uma frase curta em inglês, para o
  log), `deleted_at` (UTC), `deleted_by_id` (quem excluiu; vazio quando saiu pela regra de manter
  os últimos) e `delete_reason` (`by_hand`: Excluir; `retention`: mais antigo que os que ficam
  guardados; `not_on_this_server`: num banco restaurado de outro servidor, Ativar backups neste
  servidor não achou aqui um arquivo com o nome e o tamanho dele, ou o backup nem terminou: é do
  servidor de origem, e sai da lista, do espaço usado e do "!"; o worker nunca apaga um arquivo
  por ele) quando o arquivo saiu do servidor, `created_at` (UTC, quando
  entrou na fila) e
  `updated_at`. Os passos ficam nos eventos `backup.requested`, `backup.started`,
  `backup.succeeded`, `backup.failed`, `backup.deleted` e `backup.downloaded` (quem baixou, já que
  um backup tem todos os dados da empresa). Quando um backup é restaurado pela tela, o evento
  `backup.restored` diz de quando ele é e o que voltou (banco, arquivos ou os dois). Sem visão `report_*`: é controle do próprio
  aplicativo, mostrado na aba Backup. Criada em `0023_backups.sql`.
- `backup_copies`: a cópia de cada backup para cada destino, uma linha por backup e destino:
  `run_id`, `destination_id`, `status` (`pending` esperando ou entre tentativas, `succeeded`
  copiado, `failed` desistiu depois das tentativas), `attempt_count` (quantas tentativas já
  houve), `next_attempt_at` (UTC, quando é a próxima tentativa), `finished_at` (UTC), `error_code`
  e `error_message` (como em `backup_runs`). As linhas somem junto com o destino; o backup fica.
  Cada tentativa fica nos eventos `backup.copy_succeeded` e `backup.copy_failed`. Sem visão
  `report_*`: é controle do próprio aplicativo, mostrado na aba Backup. Criada em
  `0023_backups.sql`.
- `project_viewers` e `project_viewer_teams`: as pessoas e as equipes escolhidas para ver um
  projeto "Apenas usuários selecionados" (`projects.is_visible_to_everyone` = 0), uma linha por
  projeto e pessoa (`project_id`, `user_id`) ou equipe (`project_id`, `team_id`), com `company_id`
  e `created_at` (UTC). Além delas, quem gerencia projetos (perfil com "Clientes e projetos" e os
  administradores) vê todos. Quem muda fica no evento `project.updated` (`viewerUserIds`,
  `viewerTeamIds`). Uma equipe apagada sai da lista dos projetos. Aparecem em `report_projects`
  (`chosen_people`, `chosen_teams`) e `report_project_viewers`. Criadas em
  `0041_project_viewers.sql`.
- `user_api_credentials`: as credenciais privadas de API do Meu perfil, uma linha por pessoa
  (`user_id`, chave primária; `company_id`). `app_key` é único globalmente; `user_token_hash`
  também é único globalmente (SHA-256, comparação exata do token, com maiúsculas e minúsculas).
  `user_token_encrypted` guarda o token com AES-256-GCM e `RR_SECRETS_KEY`; `created_at` é UTC.
  A primeira abertura do perfil emite o par pelo comando e evento `user.api_credentials_created`,
  com payload vazio. A chave, o token, seu hash e o texto criptografado nunca entram no histórico.
  A pessoa recebe o mesmo par nas próximas visitas, até clicar em **Gerar novas credenciais**.
  `POST /me/api-credentials/regenerate` exige a sessão da própria pessoa e troca os dois valores
  atomicamente, invalidando o par anterior. O evento `user.api_credentials_regenerated` tem payload
  vazio, sem segredos; `created_at` passa a indicar a emissão do par atual. A troca é imediata,
  independente do Salvar do perfil. Requisições simultâneas travam a linha do
  usuário e índices únicos impedem duplicatas até entre empresas. Sem `RR_SECRETS_KEY`, a API
  recusa a emissão/leitura, sem gravar nada. Preserve a chave do servidor com os backups para
  conseguir ler os tokens existentes. Criada em `0044_user_api_credentials.sql`.
- Uma equipe apagada (Configurações › Equipes › Apagar, só quando nenhum quadro dela tem tarefas)
  some de `report_teams` e de `report_board_teams`; os quadros dela continuam, sem ela. Fica o evento `team.deleted` em
  `events`, com o nome da equipe, as pessoas e os quadros que eram dela.
- Um quadro apagado (Quadros › ⋯ › Apagar, só quando não tem tarefas) some de `report_boards`
  com suas colunas e membros. Fica o evento `board.deleted` em `events`, com o nome do quadro, das
  equipes, das colunas e das pessoas que estavam nele.

### Índices da busca

`tasks.title_search` e `description_search` são tsvector gerados e armazenados, com índices GIN.
A configuração portuguesa usa unaccent e stemming; uma configuração simple adicional preserva
palavras como "de". Colunas armazenadas `title_folded`/`description_folded` com GIN pg_trgm
mantêm buscas parciais e termos curtos, incluindo "pix". Números de tarefa usam igualdade e o
índice único da empresa. Nenhuma dessas colunas muda as colunas das visões de planilhas.
Textos normais usam ICU `rr_ci` sem diferenciar maiúsculas/acentos; posições usam ordenação C.
LIKE/regex trabalham com texto determinístico normalizado, devido à restrição do PostgreSQL 17.

Identificadores (`id`, todas as colunas `…_id` e as demais `char(26)`, que guardam ULIDs, e
`events.actor_id`) usam a ordenação C desde a migração `0012_ids_collate_c`: comparam os bytes.
Um ULID é sempre maiúsculo, então nada muda para quem lê, e junções e agrupamentos por id ficam
de 3 a 6 vezes mais rápidos que pela ICU. Numa planilha, um id digitado em minúsculas não encontra
mais a linha; use o id como a visão o mostra (ou `upper(...)`). A API converte ids recebidos para
maiúsculas. Nomes, títulos, e-mails e usuários continuam em `rr_ci`.

### Integrações: bots e webhooks (arquivo MySQL `0055_bot_users_webhooks`; PostgreSQL `0000_baseline`)

`users.is_bot` identifica contas de integração. Não têm senha, não entram com sessão do navegador,
não escrevem pela API e não entram nas listas de pessoas ou na capacidade do sprint.
`permission_profiles.is_read_only` identifica o perfil fixo Somente leitura, sem permissões de
escrita. `user_api_credentials` continua guardando um único par por conta, com token criptografado;
nenhuma nova tabela de credenciais foi criada.

`report_people.is_bot` distingue "Sim"/"Não"; a visão mantém bots para inventário de contas.
Para contar pessoas use `is_bot = 'Não'`. `report_permission_profiles.is_read_only` mostra
"Sim"/"Não"; `people` e `people_count` excluem bots e `bot_count` conta as integrações separadamente.
`report_work_schedules`, `report_weekly_work_hours` e `report_sprint_capacity` excluem bots.

| Visão/coluna | Significado |
| --- | --- |
| `report_webhooks.webhook`, `bot` | Nome do destino e conta responsável. Uma linha por configuração. |
| `is_active`, `event_type_count` | "Sim"/"Não" e quantidade de tipos assinados. |
| `created_at_utc`, `updated_at_utc` | Datas explicitamente em UTC. |
| `webhook_id`, `bot_user_id`, `company_id` | Identificadores para relacionar consultas. |
| `report_webhook_deliveries.webhook`, `bot`, `event_type` | Destino, responsável e evento. Uma linha por entrega lógica. |
| `status` | `queued`, `sending`, `succeeded`, `failed` ou `skipped`. |
| `attempts`, `cycle_attempts` | Tentativas totais e do ciclo atual. Reenviar preserva o total. |
| `last_status_code`, `last_error` | Código HTTP e motivo controlado; nunca texto devolvido pelo receptor. |
| `next_attempt_at_utc`, `completed_at_utc` | Próxima tentativa e conclusão em UTC; conclusão vazia enquanto pendente. |
| `created_at_utc`, `updated_at_utc` | Criação e última mudança em UTC. |
| `delivery_id`, `webhook_id`, `event_id`, `company_id` | Identificadores estáveis para relacionar consultas. |

As duas novas visões omitem URL, segredo de assinatura e credenciais. `pnpm report-reader`
concede SELECT nelas; o leitor continua sem acesso às tabelas base. `webhooks` guarda o segredo
com AES-256-GCM e a chave `RR_SECRETS_KEY`. `webhook_deliveries` guarda a fila, tentativas e
lease de 30 segundos; a unicidade `(webhook_id, event_id)` impede duplicação ao reprocessar o outbox.
Mudanças de configuração registram apenas o hash da URL no histórico, nunca seus parâmetros.


### Consultas MCP e busca paginada

O passo 4 não altera tabelas, visões ou permissões do leitor de planilhas. O servidor MCP consulta
as mesmas rotas GET da API como um bot; não usa o usuário SQL de relatórios nem permite SQL livre.
`GET /api/v1/search/tasks` acrescenta paginação por cursor às fases existentes de busca por número,
título e descrição, sempre com a política de visibilidade central. Nada foi materializado no banco.


### Pergunte ao histórico

`GET /api/v1/ask?q=...` é uma consulta autenticada. Os trechos vêm da projeção de busca descrita abaixo.
A busca usa os índices existentes de título e descrição e confirma a visibilidade das tarefas
antes de montar o cartão. Projetos restritos não aparecem no contexto de uma tarefa visível.
O cartão devolve no máximo cinco tarefas relacionadas e nunca uma contagem de tarefas ocultas.

A criação vem de `tasks.created_at`, preservada pelo importador; início e entrega nativos são
reconstruídos dos eventos de criação/movimento e dos tipos históricos das colunas. A primeira
entrada em uma coluna que conta tempo é o início; a última entrada em uma coluna concluída,
sem ser abortada, é a entrega. As datas originais `runrunit_started_at` e `runrunit_closed_at`
são consideradas junto com os eventos nativos, sem atribuir ao importador a autoria da entrega.
Não há autor inventado quando o histórico não o registrou. As datas aparecem no fuso da empresa.
A linha do tempo e as horas do cartão consultam as mesmas rotas e permissões da própria tarefa.
As visões `report_*` e os privilégios do leitor de planilhas permanecem os mesmos.

### Índice de busca local

A busca tem três tabelas técnicas (na cadeia antiga, `0002_task_search`), fora das visões de
planilhas e sem acesso do leitor de relatórios às tabelas-base:

| Tabela | Finalidade e campos principais |
| --- | --- |
| `task_search_chunks` | Uma linha por tarefa/trecho: `chunk_number`, texto visível `content`, `content_folded` gerado (minúsculas, sem acentos, com índice trigram), `comment_id` (o comentário de onde vem o trecho; vazio para título e descrição), SHA-256 `content_hash`, `model_name`, `model_version`, `content_search` gerado e `embedding vector(384)` com HNSW/cosseno. |
| `task_search_state` | Fila reconstruível: maior `requested_seq`, último `indexed_seq`, impressão `source_hash`, versão do índice, datas UTC com milissegundos, tentativas e próxima tentativa. |
| `task_search_reindex` | Checkpoint por versão: último identificador, quantidade percorrida e conclusão da varredura. |

Os trechos têm 220 palavras, com sobreposição de 40. Título, descrição limpa e os comentários
escritos por pessoas entram no índice (desde a migração 0005); comentários de bots de integração,
atributos HTML e scripts não entram. Cada comentário vira trechos próprios, e apagar o comentário
apaga esses trechos na mesma transação. Impressões, versões e identificadores usam collation C.
Não são novos dados de negócio: estas tabelas podem
ser reconstruídas pelo comando, sem produzir milhares de eventos de histórico da tarefa.
A chave estrangeira remove trechos/estado na mesma transação de exclusão da tarefa.

A consulta usa colunas/indexadores armazenados e nunca seleciona `tasks.description` para
produzir resultados ou trechos. A autorização continua exclusivamente em `visibility.ts`;
perder acesso não depende da fila de indexação. `pnpm search:reindex` retoma o checkpoint;
`--restart` refaz a varredura e a projeção. Datas e autoria do cartão continuam vindo dos eventos.

No PostgreSQL nativo do Windows sem a extensão, a coluna vetorial e o índice HNSW ficam ausentes,
e a mesma tabela guarda os trechos de texto. Depois de instalar `vector`, o proprietário executa
`SELECT rr_enable_task_vectors()` e roda a reindexação; não é necessário apagar os dados de negócio.
Não se deve fazer `SELECT *` pelo esquema vetorial do Drizzle nessa alternativa sem a coluna;
o repositório de busca usa explicitamente as colunas disponíveis.
