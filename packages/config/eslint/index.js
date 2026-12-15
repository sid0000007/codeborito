import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export const ignores = {
  ignores: ['**/dist/**', '**/.next/**', '**/.turbo/**', '**/coverage/**', '**/drizzle/**'],
};

/** Shared rules for every TypeScript package. */
export const typescriptRules = {
  rules: {
    '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
    '@typescript-eslint/no-unused-vars': [
      'error',
      { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
    ],
    'no-console': 'warn',
  },
};

/** ESLint flat config for Node.js packages and apps. */
export const nodeConfig = tseslint.config(
  ignores,
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { languageOptions: { globals: { ...globals.node } } },
  typescriptRules,
);

export default nodeConfig;
