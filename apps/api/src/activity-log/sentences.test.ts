// Every event type Configurações › Log de atividades lists becomes a pt-BR sentence: a key the web
// app translates (apps/web/src/i18n/pt-BR.json, `activityLog.description`) and its values, which
// are names, never ids. The samples are real payloads: each one passes the event catalogue.
import { readFileSync } from 'node:fs';
import {
  ACTIVITY_LOG_EVENT_TYPES,
  eventPayloads,
  newId,
  type ActivityLogEventType,
} from '@rr/shared';
import { describe, expect, test } from 'vitest';
import { describeActivity, namesNeededBy, type NameKind } from './sentences.js';

const ID = /[0-9A-HJKMNP-TV-Z]{26}/;
const pt = JSON.parse(
  readFileSync(new URL('../../../web/src/i18n/pt-BR.json', import.meta.url), 'utf8'),
) as { activityLog: { description: Record<string, string> } };

const userId = newId();
const boardId = newId();
const stageId = newId();
const teamId = newId();
const typeId = newId();
const profileId = newId();
const clientId = newId();
const ruleId = newId();
const imported = { source: 'runrunit', externalId: '42' } as const;
const stage = {
  name: 'Em revisão',
  position: 'a0',
  timeBehaviour: 'not_counting',
  isAborted: false,
  isOrganizedAutomatically: false,
  isFixed: false,
} as const;
const columnRule = {
  stageId,
  requirement: { kind: 'description_text', text: 'Critérios de aceite' },
  taskTypeIds: null,
} as const;
const boardAutomation = {
  name: 'Criar revisão',
  isEnabled: true,
  triggerStageId: stageId,
  taskTypeId: null,
  targetMode: 'fixed_board',
  targetNameStem: null,
  targetBoardId: boardId,
  createdTypeId: typeId,
  missingEstimatePolicy: 'create_and_warn',
  savedBy: userId,
} as const;
const taskType = {
  name: 'Revisão',
  color: null,
  isHidden: false,
  standardEffortMinutes: null,
  isDefault: false,
  shortName: 'REV',
  isChainable: true,
} as const;
const holiday = { name: 'Carnaval', holidayOn: '2027-02-08', isAnnual: false, userId: null };
const customReport = { name: 'Horas do mês', description: '', sql: 'select 1' };
const webhook = {
  name: 'Avisos do ERP',
  botUserId: userId,
  eventTypes: ['task.created'],
  isActive: true,
  destinationHash: 'a'.repeat(64),
};
const profile = { name: 'Financeiro', description: '', grants: ['reports.company'] };
const backupDestination = {
  name: 'NAS do escritório',
  isEnabled: true,
  s3Endpoint: null,
  s3Region: null,
  s3Bucket: null,
  s3Prefix: null,
  s3AccessKeyId: null,
  sftpHost: 'nas.example.test',
  sftpPort: 22,
  sftpUsername: 'backup',
  sftpFolder: null,
  sftpAuthentication: 'password',
  sftpHostKeySha256: null,
} as const;
const backupFileName = 'axion-flow-backup-2026-12-13-0230.tar';

/** One real payload for each listed type: the entity the event is about, and its payload. */
const SAMPLES: Record<ActivityLogEventType, { entityId: string; payload: unknown }> = {
  'user.created': {
    entityId: userId,
    payload: {
      after: {
        username: 'ana',
        email: null,
        name: 'Ana Souza',
        role: 'member',
        isActive: true,
        locale: 'pt-BR',
      },
    },
  },
  'user.updated': {
    entityId: userId,
    payload: { before: { isActive: true }, after: { isActive: false } },
  },
  'user.profile_assigned': {
    entityId: userId,
    payload: {
      before: { profileId: newId(), role: 'member' },
      after: { profileId, role: 'admin' },
    },
  },
  'user.password_reset': { entityId: userId, payload: {} },
  'user.password_set': { entityId: userId, payload: {} },
  'user.deleted': { entityId: userId, payload: { before: { username: 'admin', name: 'Admin' } } },
  'user.merged': {
    entityId: newId(),
    payload: {
      before: { username: 'pedro.pichioli', name: 'Pedro Pichioli Neto' },
      keptId: userId,
      moved: { 'task_comments.author_id': 59 },
      alreadyThere: {},
    },
  },
  'permission_profile.created': {
    entityId: profileId,
    payload: { after: { ...profile, builtInRole: null } },
  },
  'permission_profile.updated': {
    entityId: profileId,
    payload: { before: { grants: [] }, after: { grants: ['reports.company'] } },
  },
  'permission_profile.deleted': { entityId: profileId, payload: { before: profile } },
  'team.created': { entityId: teamId, payload: { after: { name: 'Suporte' } } },
  'team.updated': {
    entityId: teamId,
    payload: { before: { name: 'Suporte' }, after: { name: 'Suporte N1' } },
  },
  'team.member_added': { entityId: teamId, payload: { after: { userId, isManager: true } } },
  'team.member_removed': { entityId: teamId, payload: { before: { userId, isManager: false } } },
  'team.task_types_set': {
    entityId: teamId,
    payload: { before: { taskTypeIds: [] }, after: { taskTypeIds: [typeId] } },
  },
  'team.deleted': {
    entityId: teamId,
    payload: {
      before: { name: 'Suporte', isArchived: true, isLocked: false },
      snapshot: { members: [], boards: [] },
    },
  },
  'task.deleted': {
    entityId: newId(),
    payload: {
      number: 64246,
      boardId,
      snapshot: {
        title: 'Ajustar o relatório de vendas',
        boardName: 'Produto',
        stageName: 'Backlog',
        projectName: null,
        typeName: null,
        assignees: [],
        createdBy: null,
        createdAt: '2026-12-01T12:00:00.000Z',
        commentsDeleted: 0,
        attachmentsDeleted: 0,
      },
    },
  },
  'board.created': { entityId: boardId, payload: { after: { name: 'Especificação' } } },
  'board.updated': {
    entityId: boardId,
    payload: { before: { isLocked: false }, after: { isLocked: true } },
  },
  'board.team_added': { entityId: boardId, payload: { after: { teamId } } },
  'board.team_removed': { entityId: boardId, payload: { before: { teamId } } },
  'board.member_added': { entityId: boardId, payload: { after: { userId, isAdmin: true } } },
  'board.member_removed': { entityId: boardId, payload: { before: { userId, isAdmin: false } } },
  'board.deleted': {
    entityId: boardId,
    payload: {
      before: { name: 'Especificação', isLocked: false },
      snapshot: { teamNames: [], stages: ['Backlog'], members: [] },
    },
  },
  'board.stage_created': {
    entityId: boardId,
    payload: { stageId, after: { ...stage, name: 'Aguardando Estimativa' } },
  },
  'board.stage_updated': {
    entityId: boardId,
    payload: { stageId, before: { name: 'Revisão' }, after: { name: 'Em revisão' } },
  },
  'board.stage_removed': { entityId: boardId, payload: { stageId, before: stage } },
  'board.chain_rules_set': {
    entityId: boardId,
    payload: {
      before: [],
      after: [{ triggerTypeId: typeId, followups: [{ typeId, maxDurationMinutes: null }] }],
    },
  },
  'board.column_rule_created': { entityId: boardId, payload: { ruleId, after: columnRule } },
  'board.column_rule_updated': {
    entityId: boardId,
    payload: { ruleId, before: { taskTypeIds: null }, after: { taskTypeIds: [typeId] } },
  },
  'board.column_rule_deleted': { entityId: boardId, payload: { ruleId, before: columnRule } },
  'board.automation_created': {
    entityId: boardId,
    payload: { automationId: ruleId, after: boardAutomation },
  },
  'board.automation_updated': {
    entityId: boardId,
    payload: { automationId: ruleId, before: { isEnabled: true }, after: { isEnabled: false } },
  },
  'board.automation_deleted': {
    entityId: boardId,
    payload: { automationId: ruleId, before: boardAutomation },
  },
  'project.created': {
    entityId: newId(),
    payload: { after: { clientId, name: 'Portal', isClosed: false } },
  },
  'project.updated': {
    entityId: newId(),
    payload: { before: { isClosed: false }, after: { isClosed: true } },
  },
  'client.created': { entityId: clientId, payload: { after: { name: 'ACME', isActive: true } } },
  'client.updated': {
    entityId: clientId,
    payload: { before: { isActive: true }, after: { isActive: false } },
  },
  'task_type.created': { entityId: typeId, payload: { after: taskType } },
  'task_type.updated': {
    entityId: typeId,
    payload: { before: { isHidden: false }, after: { isHidden: true } },
  },
  'tag.created': {
    entityId: newId(),
    payload: { after: { name: 'Cliente VIP', color: null, isArchived: false } },
  },
  'tag.updated': {
    entityId: newId(),
    payload: { before: { name: 'VIP' }, after: { name: 'Cliente VIP' } },
  },
  'justification_reason.created': {
    entityId: newId(),
    payload: { after: { name: 'Atestado médico', position: 1, isArchived: false } },
  },
  'justification_reason.updated': {
    entityId: newId(),
    payload: { before: { isArchived: false }, after: { isArchived: true } },
  },
  'company.created': {
    entityId: newId(),
    payload: { after: { name: 'Empresa', timezone: 'America/Sao_Paulo' } },
  },
  'company.updated': {
    entityId: newId(),
    payload: { before: { name: 'Empresa ' }, after: { name: 'Empresa' } },
  },
  'company.holiday_added': { entityId: newId(), payload: { holidayId: newId(), after: holiday } },
  'company.holiday_updated': {
    entityId: newId(),
    payload: { holidayId: newId(), before: { isAnnual: false }, after: { isAnnual: true } },
  },
  'company.holiday_removed': {
    entityId: newId(),
    payload: { holidayId: newId(), before: holiday },
  },
  'company.email_settings_saved': {
    entityId: newId(),
    payload: {
      isFirstSave: false,
      before: { port: 25 },
      after: { port: 587 },
      password: 'unchanged',
    },
  },
  'backup.settings_saved': {
    entityId: newId(),
    payload: {
      isFirstSave: false,
      before: { keepBackupCount: 14 },
      after: { keepBackupCount: 30 },
      publicKey: 'unchanged',
    },
  },
  'backup.destination_saved': {
    entityId: newId(),
    payload: {
      destinationId: newId(),
      kind: 'sftp',
      name: backupDestination.name,
      isNew: true,
      before: {},
      after: backupDestination,
      secret: 'changed',
    },
  },
  'backup.destination_removed': {
    entityId: newId(),
    payload: { destinationId: newId(), kind: 'sftp', before: backupDestination },
  },
  'backup.requested': {
    entityId: newId(),
    payload: { includesDatabase: true, includesFiles: true },
  },
  'backup.deleted': {
    entityId: newId(),
    payload: { fileName: backupFileName, reason: 'by_hand' },
  },
  'backup.downloaded': { entityId: newId(), payload: { fileName: backupFileName } },
  'backup.installation_adopted': {
    entityId: newId(),
    payload: {
      installationId: newId(),
      previousInstallationId: newId(),
      runsNotOnThisServer: 3,
      runsInterrupted: 1,
    },
  },
  'backup.restored': {
    entityId: newId(),
    payload: {
      fileName: backupFileName,
      backupCreatedAt: '2026-12-16T13:20:00.000Z',
      includesDatabase: true,
      includesFiles: true,
      restoredByName: 'Ana',
      safetyBackupFileName: backupFileName,
    },
  },
  'webhook.created': { entityId: newId(), payload: { after: webhook } },
  'webhook.updated': {
    entityId: newId(),
    payload: { before: { isActive: true }, after: { isActive: false } },
  },
  'api_token.created': {
    entityId: newId(),
    payload: {
      after: {
        kind: 'service',
        userId: null,
        name: 'ERP',
        scopes: ['read:all'],
        explicitValue: false,
      },
    },
  },
  'api_token.revoked': { entityId: newId(), payload: { kind: 'service', userId: null } },
  'user.api_credentials_created': { entityId: userId, payload: {} },
  'user.api_credentials_regenerated': { entityId: userId, payload: {} },
  'custom_report.created': { entityId: newId(), payload: { after: customReport } },
  'custom_report.updated': {
    entityId: newId(),
    payload: { before: { description: '' }, after: { description: 'Para o fechamento' } },
  },
  'custom_report.deleted': { entityId: newId(), payload: { before: customReport } },
  'user.imported': {
    entityId: userId,
    payload: {
      ...imported,
      before: null,
      after: {
        username: 'bia',
        email: null,
        name: 'Bia Lima',
        role: 'member',
        isActive: true,
        locale: 'pt-BR',
      },
    },
  },
  'team.imported': {
    entityId: teamId,
    payload: { ...imported, before: null, after: { name: 'TI' } },
  },
  'client.imported': {
    entityId: clientId,
    payload: { ...imported, before: { name: 'Acme' }, after: { name: 'ACME' } },
  },
  'project.imported': {
    entityId: newId(),
    payload: { ...imported, before: null, after: { clientId, name: 'Portal', isClosed: false } },
  },
  'board.imported': {
    entityId: boardId,
    payload: { ...imported, before: null, after: { name: 'Especificação' } },
  },
  'board.stage_imported': {
    entityId: boardId,
    payload: { ...imported, stageId, before: null, after: stage },
  },
  'task_type.imported': {
    entityId: typeId,
    payload: { ...imported, before: null, after: taskType },
  },
};

/** Names as the database would give them: every id it is asked about has one. */
const knownNames = { name: (kind: NameKind, id: string) => `${kind} ${id.slice(-4)}` };
const lostNames = { name: () => null };

describe('activity log sentences', () => {
  test.each(ACTIVITY_LOG_EVENT_TYPES)('%s has a sentence with names, never ids', (type) => {
    const sample = SAMPLES[type];
    eventPayloads[type].parse(sample.payload);
    const event = { type, ...sample };

    const description = describeActivity(event, knownNames);

    expect(pt.activityLog.description[description.key], description.key).toEqual(
      expect.any(String),
    );
    for (const value of Object.values(description.values)) expect(String(value)).not.toMatch(ID);
    for (const reference of namesNeededBy(event)) {
      expect(Object.values(description.values)).toContain(
        knownNames.name(reference.kind, reference.id),
      );
    }
  });

  test('a name that is lost is null, for the screen to say so, never the id', () => {
    const event = { type: 'board.team_added' as const, ...SAMPLES['board.team_added'] };

    expect(describeActivity(event, lostNames)).toEqual({
      key: 'boardTeamAdded',
      values: { board: null, team: null },
    });
  });

  test('a deleted task reads as Runrun.it wrote it: its number and title', () => {
    const event = { type: 'task.deleted' as const, ...SAMPLES['task.deleted'] };

    expect(describeActivity(event, knownNames)).toEqual({
      key: 'taskDeleted',
      values: { number: 64246, title: 'Ajustar o relatório de vendas' },
    });
  });

  test.each([
    { publicKey: 'unchanged', key: 'backupSettingsSaved' },
    { publicKey: 'added', key: 'backupKeySet' },
    { publicKey: 'changed', key: 'backupKeyChanged' },
    { publicKey: 'removed', key: 'backupKeyRemoved' },
  ] as const)(
    'backup settings saved with the key $publicKey read as $key',
    ({ publicKey, key }) => {
      const sample = SAMPLES['backup.settings_saved'];
      const payload = { ...(sample.payload as object), publicKey };
      eventPayloads['backup.settings_saved'].parse(payload);

      const description = describeActivity(
        { type: 'backup.settings_saved', entityId: sample.entityId, payload },
        knownNames,
      );

      expect(description).toEqual({ key, values: {} });
      expect(pt.activityLog.description).toHaveProperty(key);
    },
  );

  test('a backup removed to keep only the newest says so, by its file name', () => {
    const payload = { fileName: backupFileName, reason: 'retention' };
    eventPayloads['backup.deleted'].parse(payload);

    const description = describeActivity(
      { type: 'backup.deleted', entityId: newId(), payload },
      knownNames,
    );

    expect(description).toEqual({
      key: 'backupDeletedByRetention',
      values: { name: backupFileName },
    });
    expect(pt.activityLog.description).toHaveProperty('backupDeletedByRetention');
  });

  test('a backup of the server the database came from leaves the list, by its file name', () => {
    const payload = { fileName: backupFileName, reason: 'not_on_this_server' };
    eventPayloads['backup.deleted'].parse(payload);

    const description = describeActivity(
      { type: 'backup.deleted', entityId: newId(), payload },
      knownNames,
    );

    expect(description).toEqual({
      key: 'backupNotOnThisServer',
      values: { name: backupFileName },
    });
    expect(pt.activityLog.description).toHaveProperty('backupNotOnThisServer');
  });

  test('turning backups on for a restored database says so', () => {
    const sample = SAMPLES['backup.installation_adopted'];

    const description = describeActivity(
      { type: 'backup.installation_adopted', entityId: sample.entityId, payload: sample.payload },
      knownNames,
    );

    expect(description).toEqual({ key: 'backupInstallationAdopted', values: {} });
    expect(pt.activityLog.description).toHaveProperty('backupInstallationAdopted');
  });

  test('a profile given to someone says which profile and who', () => {
    const event = { type: 'user.profile_assigned' as const, ...SAMPLES['user.profile_assigned'] };
    const names = { name: (kind: NameKind) => (kind === 'profile' ? 'Gestor' : 'Ana Souza') };

    expect(describeActivity(event, names)).toEqual({
      key: 'profileAssigned',
      values: { profile: 'Gestor', person: 'Ana Souza' },
    });
  });

  const names = { name: () => 'Financeiro' };
  const profileChange = (payload: object) => {
    const type = 'permission_profile.updated' as const;
    eventPayloads[type].parse(payload);
    return describeActivity({ type, entityId: profileId, payload }, names);
  };

  test('a profile whose reach alone changed says so, not that it was described again', () => {
    const description = profileChange({
      before: { reaches: { 'tasks.edit': 'all' } },
      after: { reaches: { 'tasks.edit': 'team' } },
    });

    expect(description).toEqual({
      key: 'profileReachesChanged',
      values: { profile: 'Financeiro' },
    });
  });

  const renamed = { before: { name: 'Finanças' }, after: { name: 'Financeiro' } };

  test.each([
    {
      also: 'its switches',
      before: { grants: ['tasks.create'] },
      after: { grants: ['tasks.create', 'tasks.reopen'] },
      key: 'profileRenamedAndGrantsChanged',
    },
    {
      also: 'how far they reach',
      before: { reaches: { 'tasks.edit': 'all' } },
      after: { reaches: { 'tasks.edit': 'team' } },
      key: 'profileRenamedAndReachesChanged',
    },
  ])('a profile renamed while changing $also says both', ({ before, after, key }) => {
    const description = profileChange({
      before: { ...renamed.before, ...before },
      after: { ...renamed.after, ...after },
    });

    expect(description).toEqual({ key, values: { from: 'Finanças', to: 'Financeiro' } });
    expect(pt.activityLog.description).toHaveProperty(key);
  });

  test('a profile renamed and described again says only that it was renamed', () => {
    const description = profileChange({
      before: { ...renamed.before, description: '' },
      after: { ...renamed.after, description: 'Cuida das contas' },
    });

    expect(description.key).toBe('profileRenamed');
  });

  test('a profile the system converted to reaches says so, whatever the conversion changed', () => {
    const replacedSwitch = profileChange({
      reason: 'reach_conversion',
      before: { grants: ['tasks.edit_others'], reaches: {} },
      after: { grants: ['tasks.edit'], reaches: { 'tasks.edit': 'all' } },
    });
    const reachAlone = profileChange({
      reason: 'reach_conversion',
      before: { reaches: {} },
      after: { reaches: { 'tasks.delete': 'all' } },
    });

    const converted = { key: 'profileConverted', values: { profile: 'Financeiro' } };
    expect(replacedSwitch).toEqual(converted);
    expect(reachAlone).toEqual(converted);
  });

  test('a stage created names the stage and the board, as Runrun.it did', () => {
    const event = { type: 'board.stage_created' as const, ...SAMPLES['board.stage_created'] };
    const names = { name: () => 'Especificação' };

    expect(describeActivity(event, names)).toEqual({
      key: 'stageCreated',
      values: { stage: 'Aguardando Estimativa', board: 'Especificação' },
    });
  });
});
