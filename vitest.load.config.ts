// `pnpm test:load`: only the load tests (*.load.*.test.ts), one file at a time, so their time
// budgets measure the code and not the rest of the suite (see LOAD_TESTS in vitest.config.ts).
import { testConfig } from './vitest.config.js';

export default testConfig({ loadTestsOnly: true });
