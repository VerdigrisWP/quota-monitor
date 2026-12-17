import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

async function build() {
  await fs.mkdir(DIST, { recursive: true });

  // 1. Bundle frontend app into a single self-contained HTML file.
  const appBuild = await esbuild.build({
    entryPoints: [path.join(ROOT, 'src', 'app.ts')],
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    target: ['es2022'],
    minify: true,
  });

  const bundledJs = appBuild.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  const htmlTemplate = await fs.readFile(path.join(ROOT, 'src', 'app.html'), 'utf8');
  if (!htmlTemplate.includes('<!-- INLINE_SCRIPT -->')) {
    throw new Error('Missing <!-- INLINE_SCRIPT --> placeholder in src/app.html');
  }
  const finalHtml = htmlTemplate.replace(
    '<!-- INLINE_SCRIPT -->',
    () => `<script>${bundledJs}</script>`,
  );
  await fs.writeFile(path.join(DIST, 'app.html'), finalHtml, 'utf8');

  // 2. Bundle MCP server into standalone ESM executable.
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'src', 'server.ts')],
    outfile: path.join(DIST, 'server.mjs'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: ['node20'],
    banner: {
      js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
    },
  });

  const htmlStat = await fs.stat(path.join(DIST, 'app.html'));
  const serverStat = await fs.stat(path.join(DIST, 'server.mjs'));
  console.log(
    `Built quota-monitor: dist/app.html (${(htmlStat.size / 1024).toFixed(1)} KB), dist/server.mjs (${(serverStat.size / 1024).toFixed(1)} KB)`,
  );
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
