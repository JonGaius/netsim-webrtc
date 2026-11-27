import { defineConfig } from 'vite'


// pnpm dev   → the demo (demo/index.html)
// pnpm build → the library (dist/index.js)
export default defineConfig(({ command }) =>
  command === 'serve'
    ? { root: 'demo', plugins: [] }
    : {
        plugins: [],
        build: {
          lib: { entry: 'src/index.ts', formats: ['es'], fileName: 'index' },
          rollupOptions: { external: [] },
        },
      },
)
