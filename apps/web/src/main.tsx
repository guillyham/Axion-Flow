import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { installErrorCapture, reportApiFailure } from './errors/capture.js';
import { AppErrorBoundary } from './errors/ErrorScreen.js';
import { errorReporter } from './errors/reporter.js';
import { installSlowLoadReports } from './performance/slowLoads.js';
import './i18n/index.js';
import { createAppQueryClient } from './queryClient.js';
import { RestoringGate } from './restoring/RestoringGate.js';
import { createAppRouter } from './router.js';
import './styles/fonts.css';
import './styles/tokens.css';
import './styles/app.css';
import './styles/placeholders.css';
import './styles/task.css';
import './styles/mini-windows.css';
import './styles/task-time.css';
import './styles/estimate.css';
import './styles/task-files.css';
import './styles/image-comments.css';
import './styles/dialogs.css';
import './styles/new-task.css';
import './styles/rich-text.css';
import './styles/color-picker.css';
import './styles/automations.css';
import './styles/personal-automations.css';
import './styles/cross-board-automations.css';
import './styles/settings.css';
import './styles/settings-email.css';
import './styles/board.css';
import './styles/board-list.css';
import './styles/board-filters.css';
import './styles/kanban.css';
import './styles/topbar.css';
import './styles/setup-account.css';
import './styles/assistant.css';
import './styles/eu.css';
import './styles/perfis.css';
import './styles/toggle.css';
import './styles/panels.css';
import './styles/search-picker.css';
import './styles/chip-picker.css';
import './styles/board-settings.css';
import './styles/team-overview.css';
import './styles/projects.css';
import './styles/reports.css';
import './styles/errors.css';
import './styles/restoring.css';
import './styles/activity-log.css';
import './styles/notice.css';
import './styles/profile.css';
import './styles/api-wiki.css';

// Everything that goes wrong in the browser goes to the error registry (errors/), by itself.
installErrorCapture(errorReporter);
// And the loads people felt as slow go to the server's lag log.
installSlowLoadReports();
const reportFailedCall = (error: unknown) => {
  reportApiFailure(errorReporter, error);
};

const queryClient = createAppQueryClient(reportFailedCall);

const router = createAppRouter(queryClient);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <RestoringGate
          onOpenAgain={() => {
            void queryClient.invalidateQueries();
            void router.invalidate();
          }}
        >
          <RouterProvider router={router} />
        </RestoringGate>
      </QueryClientProvider>
    </AppErrorBoundary>
  </StrictMode>,
);
