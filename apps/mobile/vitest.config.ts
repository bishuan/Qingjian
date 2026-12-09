import { defineConfig } from 'vitest/config'

// Unit tests cover the App's platform-independent logic (no React Native runtime).
export default defineConfig({
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
})
