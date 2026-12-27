import { ignores, nodeConfig } from '@app/config/eslint';

export default [
  ...nodeConfig,
  { ignores: [...ignores.ignores, 'playwright-report/**', 'test-results/**'] },
];
