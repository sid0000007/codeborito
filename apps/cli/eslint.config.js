import base from '@app/config/eslint';

export default [
  // .pack holds the assembled npm package (built panel and bundle).
  { ignores: ['.pack/**', 'dist/**'] },
  ...base,
  // Build scripts report progress on the console.
  { files: ['scripts/**'], rules: { 'no-console': 'off' } },
];
