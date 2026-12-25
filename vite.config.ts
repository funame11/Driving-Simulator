import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// ふつうは1つのHTMLにまとめて出力する。サーバーがなくても、そのまま開いて遊べる。
// --mode web では、公開サイト用に画像やデータを別のファイルに分ける。使う場所のぶんだけを読み込むので、早く始まる。
export default defineConfig(({ mode }) => {
  const web = mode === 'web';
  return {
    base: './',
    assetsInclude: ['**/*.bin'],
    plugins: web ? [] : [viteSingleFile()],
    build: { target: 'es2022', chunkSizeWarningLimit: 4000, ...(web && { assetsInlineLimit: 0 }) },
  };
});
