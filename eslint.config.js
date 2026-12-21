import tseslint from '@typescript-eslint/eslint-plugin';
import tsparser from '@typescript-eslint/parser';
import reactHooks from 'eslint-plugin-react-hooks';

export default [
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: {
      parser: tsparser,
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
      },
    },
    plugins: {
      '@typescript-eslint': tseslint,
      'react-hooks': reactHooks,
    },
    rules: {
      ...tseslint.configs.recommended.rules,
      '@typescript-eslint/no-unused-vars': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-require-imports': 'off',
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    // Preserve the seven vendored WHD headers verbatim. Only their documented
    // ts-nocheck comments qualify. The index.ts wrapper follows the normal rules.
    files: ['apps/desktop/src/main/doom/whd/{adpcm,extra_patches,huffman,mus,names,wad,whd_gen}.ts'],
    rules: {
      '@typescript-eslint/ban-ts-comment': ['error', {
        'ts-nocheck': { descriptionFormat: '^: vendored from esp32-doom tools/whd,' },
      }],
    },
  },
  {
    ignores: ['**/dist/**', '**/out/**', '**/release/**', '**/node_modules/**', 'inav-configurator/**', 'betaflight-configurator/**', 'MissionPlanner-ref/**'],
  },
];