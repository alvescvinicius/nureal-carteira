import { defineConfig } from 'vitest/config';

// Testes de unidade das partes puras (sem Angular): adaptadores, regras de período etc.
export default defineConfig({
  test: { include: ['src/**/*.spec.ts'], environment: 'node' },
});
