// Komplexitätsgrenzen (make complexity): nur diese Regeln, ohne Typinformation, das Gate muss dafür nichts kompilieren.
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

const MAX_CYCLOMATIC_COMPLEXITY = 10;
const MAX_NESTING_DEPTH = 3;

export default defineConfig(
  { ignores: ['dist/', 'node_modules/', 'coverage/'] },
  {
    files: ['**/*.{ts,js,mjs}'],
    languageOptions: { parser: tseslint.parser },
    rules: {
      complexity: ['error', MAX_CYCLOMATIC_COMPLEXITY],
      'max-depth': ['error', MAX_NESTING_DEPTH],
    },
  },
);
