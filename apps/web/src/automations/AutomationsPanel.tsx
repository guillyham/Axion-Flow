// Configurações do quadro › Automações (spec §22, changed 2026-11-28; plan delivery 1, W7): the
// board's chain rules per trigger task type and its column rules. It is one tab of the board's
// Configurações modal (BoardSettingsDialog.tsx; owner choice B3, 2026-12-03), which the gear on
// the board and the new-task form open on this tab. Types' short names (the [TAG] of a
// follow-up's title) are the whole company's, so they are set in Configurações › Tipos instead.
// A board with rules but no column to deliver to gets a warning on top (NoDeliveryStageWarning).
//
// Three tabs of its own, each laid out like Eu › Automações (owner request 2026-12-03): the rules
// on the left, the editor of the open one on the right. Tarefas seguintes (the chain rules) and
// Regras de colunas (what a task needs to enter a column), user request 2026-11-29; and Criar em
// outro quadro (rules that create a task on another board, docs/design/automations/
// cross-board-chain.md, 2026-12-03). All stay mounted, so unsaved changes survive a look at
// another tab. "Copiar de outro quadro…" brings the first two kinds from another board;
// cross-board rules name this board's columns, so they stay.
import type { BoardDetailResponse, ChainRuleResponse, TaskTypeResponse } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LoadingPlaceholder } from '../components/LoadingPlaceholder.js';
import { TabList } from '../components/TabList.js';
import { boardChainRulesQuery, taskTypesQuery } from '../queries.js';
import { ChainRulesEditor } from './ChainRulesEditor.js';
import { ColumnRulesEditor } from './ColumnRulesEditor.js';
import { CopyAutomationsDialog } from './CopyAutomationsDialog.js';
import { CrossBoardRules } from './cross-board/CrossBoardRules.js';
import { lacksDeliveryStage } from './deliveryStage.js';
import { NoDeliveryStageWarning } from './NoDeliveryStageWarning.js';

export function AutomationsPanel({
  board,
  onUnsavedRulesChange,
}: {
  board: BoardDetailResponse;
  onUnsavedRulesChange: (hasUnsaved: boolean) => void;
}) {
  const { t } = useTranslation();
  const rules = useQuery(boardChainRulesQuery(board.id));
  const types = useQuery(taskTypesQuery);
  const error = rules.error ?? types.error;

  if (error) {
    return (
      <p className="error-text" role="alert">
        {t('app.error')}
      </p>
    );
  }
  if (!rules.data || !types.data) return <LoadingPlaceholder />;
  return (
    <AutomationTabs
      board={board}
      rules={rules.data}
      types={types.data}
      onUnsavedRulesChange={onUnsavedRulesChange}
    />
  );
}

const TABS = ['chain', 'columns', 'crossBoard'] as const;
type Tab = (typeof TABS)[number];

function AutomationTabs({
  board,
  rules,
  types,
  onUnsavedRulesChange,
}: {
  board: BoardDetailResponse;
  rules: ChainRuleResponse[];
  types: TaskTypeResponse[];
  onUnsavedRulesChange: (hasUnsaved: boolean) => void;
}) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>('chain');
  const [hasUnsavedChain, setHasUnsavedChain] = useState(false);
  const [hasUnsavedColumns, setHasUnsavedColumns] = useState(false);
  const [hasUnsavedCrossBoard, setHasUnsavedCrossBoard] = useState(false);
  // A copy brings only chain and column rules, so only their unsaved changes stand in its way.
  const hasUnsaved = hasUnsavedChain || hasUnsavedColumns;
  const [isCopying, setIsCopying] = useState(false);
  // A copy replaces the saved rules, so both editors start again from them.
  const [copies, setCopies] = useState(0);
  const idBase = useId();
  const tabId = (which: Tab) => `${idBase}-tab-${which}`;
  const panelId = (which: Tab) => `${idBase}-panel-${which}`;

  useEffect(() => {
    onUnsavedRulesChange(hasUnsaved || hasUnsavedCrossBoard);
  }, [hasUnsaved, hasUnsavedCrossBoard, onUnsavedRulesChange]);

  return (
    <>
      <div className="automations__bar">
        <TabList
          tabs={TABS}
          current={tab}
          onChange={setTab}
          label={t('automations.tabsLabel')}
          labelOf={(which) => t(`automations.tabs.${which}`)}
          tabId={tabId}
          panelId={panelId}
          className="automations__tabs"
          tabClassName="automations__tab"
        />
        <button
          type="button"
          className="button button--outline automations__copy"
          disabled={hasUnsaved}
          title={hasUnsaved ? t('automations.copy.saveFirst') : undefined}
          onClick={() => setIsCopying(true)}
        >
          {t('automations.copy.open')}
        </button>
      </div>
      <div
        role="tabpanel"
        id={panelId('chain')}
        aria-labelledby={tabId('chain')}
        hidden={tab !== 'chain'}
      >
        {lacksDeliveryStage(board.stages, rules) && <NoDeliveryStageWarning />}
        <ChainRulesEditor
          key={copies}
          boardId={board.id}
          saved={rules}
          types={types}
          onUnsavedChange={setHasUnsavedChain}
        />
      </div>
      <div
        role="tabpanel"
        id={panelId('columns')}
        aria-labelledby={tabId('columns')}
        hidden={tab !== 'columns'}
      >
        <ColumnRulesEditor
          key={copies}
          board={board}
          types={types}
          onUnsavedChange={setHasUnsavedColumns}
        />
      </div>
      <div
        role="tabpanel"
        id={panelId('crossBoard')}
        aria-labelledby={tabId('crossBoard')}
        hidden={tab !== 'crossBoard'}
      >
        <CrossBoardRules board={board} types={types} onUnsavedChange={setHasUnsavedCrossBoard} />
      </div>
      {isCopying && (
        <CopyAutomationsDialog
          boardId={board.id}
          onCopied={() => setCopies((count) => count + 1)}
          onClose={() => setIsCopying(false)}
        />
      )}
    </>
  );
}
