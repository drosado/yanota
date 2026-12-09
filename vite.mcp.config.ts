// Builds the MCP server (src/mcp/) into one Node script, dist-mcp/yanota-mcp.mjs, with its dependencies bundled.
import { defineConfig } from 'vite';

export default defineConfig({
  define: { __SOURCE_REVISION__: JSON.stringify('') },
  publicDir: false,
  ssr: { noExternal: true },
  build: {
    ssr: 'src/mcp/main.ts',
    outDir: 'dist-mcp',
    emptyOutDir: true,
    target: 'node22',
    rollupOptions: { output: { entryFileNames: 'yanota-mcp.mjs' } },
  },
});
