import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// 1つのHTMLにまとめて出力する。サーバーがなくても、そのまま開いて遊べる。
export default defineConfig({
  base: './',
  assetsInclude: ['**/*.bin'],
  plugins: [viteSingleFile()],
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
});
