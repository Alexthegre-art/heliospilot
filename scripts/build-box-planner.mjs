import { build } from 'vite'

await build({
  configFile: false,
  build: {
    target: 'node22',
    outDir: 'dist-box',
    lib: { entry: 'server/box-planner.ts', formats: ['es'], fileName: () => 'heating-planner.mjs' },
    rolldownOptions: { external: [/^node:/] },
  },
})
