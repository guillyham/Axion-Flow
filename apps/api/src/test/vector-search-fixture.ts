// Synthetic-only fixture for vector relevance/load checks; never used by runtime startup.
import { boards, boardStages, type Db } from '@rr/db';
import { newId, type Actor } from '@rr/shared';
import { seedCompany, actorFor } from './helpers.js';
import type { SearchSql } from '../search/index-store.js';
export async function seedVectorSearch(db: Db, sql: SearchSql, count: number): Promise<Actor> {
  const { admin } = await seedCompany(db, { name: 'Synthetic vector benchmark' }),
    boardId = newId(),
    stageId = newId();
  await db
    .insert(boards)
    .values({ id: boardId, companyId: admin.companyId, name: 'Synthetic vector board' });
  await db
    .insert(boardStages)
    .values({ id: stageId, companyId: admin.companyId, boardId, name: 'Backlog', position: 'a0' });
  await sql.query(
    `INSERT INTO tasks(id,company_id,number,title,description,board_id,stage_id,position,created_at,updated_at)
 SELECT lpad(i::text,26,'0'),$1,i,
 CASE i%10 WHEN 0 THEN 'Autenticação federada SSO ' WHEN 1 THEN 'Emissão de NFS-e ' WHEN 2 THEN 'Otimizar consultas SQL ' WHEN 3 THEN 'Redefinição de senha ' WHEN 4 THEN 'Pagamentos Pix automático ' WHEN 5 THEN 'Imagens na descrição ' WHEN 6 THEN 'Calendário de feriados ' WHEN 7 THEN 'Notificações por email ' WHEN 8 THEN 'Quadros privados ' ELSE 'Relatório de horas por cliente ' END || i,
 CASE i%10 WHEN 0 THEN 'Identidade corporativa e entrada única sem digitar outra senha.' WHEN 1 THEN 'Enviar nota fiscal de serviço à prefeitura e tratar rejeições.' WHEN 2 THEN 'Reduzir latência de banco por índices e revisão de planos.' WHEN 3 THEN 'Recuperar acesso com ligação para troca de palavra-passe.' WHEN 4 THEN 'Cobrança bancária recorrente autorizada pelo cliente.' WHEN 5 THEN 'Colar captura de tela no texto e redimensionar anexos.' WHEN 6 THEN 'Dias sem expediente descontados da jornada esperada.' WHEN 7 THEN 'Avisar por correio eletrônico quando trabalho termina.' WHEN 8 THEN 'Controlar quem pode enxergar quadro restrito.' ELSE 'Baixar apontamentos de tempo em planilha Excel.' END || CASE WHEN i%20=0 THEN repeat(' Contexto sintético do produto com informação adicional para testar descrições extensas.',20) ELSE '' END,
 $2,$3,lpad(i::text,10,'0'),now(),now() FROM generate_series(1,$4::integer) i`,
    [admin.companyId, boardId, stageId, count],
  );
  return actorFor(admin);
}
