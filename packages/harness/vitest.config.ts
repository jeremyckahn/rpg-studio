import { defineConfig } from 'vitest/config'

import { sourceResolve, sourceSsr, workspaceServerDeps } from '../../tooling/vite.ts'

export default defineConfig({
  resolve: sourceResolve,
  ssr: sourceSsr,
  test: {
    name: '@rpgstudio/harness',
    include: ['test/**/*.test.ts'],
    server: { deps: workspaceServerDeps },
  },
})
