/** Reproducible same-origin export bundles; no CDN or conversion API. */
import { build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync, copyFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
const root = resolve(import.meta.dirname, '..');
const output = resolve(root, 'vendor/exports');
mkdirSync(output, { recursive: true });
const packages = { pdf: ['pdf-lib', 'export { PDFDocument } from "pdf-lib";'], office: ['docx', 'export * from "docx";'], sheet: ['exceljs', 'import ExcelJS from "exceljs"; export default ExcelJS;'], zip: ['jszip', 'import JSZip from "jszip"; export default JSZip;'], image: ['html-to-image', 'export { toCanvas } from "html-to-image";'], qr: ['qrcode', 'import QRCode from "qrcode"; export default QRCode;'] };
const notices = [];
const dependencies = new Map();
for (const [name, [pkg, contents]] of Object.entries(packages)) {
  const built = await build({ stdin: { contents, resolveDir: root, loader: 'js' }, bundle: true, platform: 'browser', format: 'esm', target: ['es2022'], minify: true, outfile: resolve(output, name + '.js'), legalComments: 'eof', metafile: true });
  for (const input of Object.keys(built.metafile.inputs).filter(p => p.includes('node_modules'))) {
    let folder = dirname(resolve(root, input));
    while (folder.startsWith(root) && !existsSync(resolve(folder, 'package.json'))) folder = dirname(folder);
    if (existsSync(resolve(folder, 'package.json'))) {
      const metadata = JSON.parse(readFileSync(resolve(folder, 'package.json')));
      dependencies.set(metadata.name + '@' + metadata.version, { ...metadata, folder });
    }
  }
  const meta = JSON.parse(readFileSync(resolve(root, 'node_modules', pkg, 'package.json')));
  notices.push(`${pkg} ${meta.version} — ${meta.license} — ${meta.homepage || JSON.stringify(meta.repository)}`);
  for (const file of ['LICENSE', 'LICENSE.md', 'LICENSE.markdown', 'LICENSE.txt']) {
    try { copyFileSync(resolve(root, 'node_modules', pkg, file), resolve(output, `${name}-${file}`)); break; } catch { /* alternate upstream license name */ }
  }
}
for (const [identity, dependency] of [...dependencies].sort(([a], [b]) => a.localeCompare(b))) {
  const candidates = ['LICENSE', 'LICENSE.md', 'LICENSE.markdown', 'LICENSE.txt', 'LICENSE-MIT', 'LICENSE-MIT.txt', 'license', 'license.md', 'COPYING', 'License.txt'];
  const file = candidates.map(n => resolve(dependency.folder, n)).find(existsSync);
  if (!file) throw new Error('Missing upstream license for bundled dependency: ' + identity);
  notices.push(`\n${'='.repeat(72)}\n${identity} — ${typeof dependency.license === 'string' ? dependency.license : JSON.stringify(dependency.license)}\n${readFileSync(file, 'utf8')}`);
}
writeFileSync(resolve(output, 'NOTICE.txt'), notices.join('\n') + '\n');
console.log('Built six pinned, browser-local export bundles.');
