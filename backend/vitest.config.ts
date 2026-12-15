import { defineConfig } from 'vitest/config'
import path from 'path'
import { fileURLToPath } from 'node:url'

const configDir = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts'],
    setupFiles: ['./src/test/setup.ts'],
    fileParallelism: false,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/**/index.ts', 'src/server.ts', 'src/types/**', 'src/test/**'],
      thresholds: {
        statements: 60,
        branches: 40,
        functions: 60,
        lines: 60
      }
    }
  },
  resolve: {
    alias: {
      '~': path.resolve(configDir, 'src')
    }
  }
})
