import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const read = file => readFileSync(file, 'utf8').replaceAll('\r\n','\n');
const options = { bundle:true, format:'esm', target:'es2022', platform:'browser', minify:true, legalComments:'inline' };
const client = await build({ ...options, entryPoints:['client/passkeys.mjs'], write:false });
const html = 'text/html; charset=utf-8';
const css = 'text/css; charset=utf-8';
const assets = {
  '/':[html, read('public/index.html')],
  '/style.css':[css, read('public/style.css')],
  '/profile-photo.jpg':['image/jpeg', readFileSync('public/profile-photo.jpg').toString('base64')],
  '/passkeys.css':[css, read('public/passkeys.css')],
  '/passkeys.js':['text/javascript; charset=utf-8', client.outputFiles[0].text],
};
if (existsSync('public/report.html')) {
  assets['/keys.png'] = ['image/png',readFileSync('evidence/keys.png').toString('base64')];
  assets['/report'] = [html, read('public/report.html')];
  assets['/report.css'] = [css, read('public/report.css')];
}
for (const dir of ['dist/server','dist/.openai','dist/drizzle']) mkdirSync(dir,{recursive:true});
for (const file of ['.openai/hosting.json', ...readdirSync('drizzle').filter(f=>f.endsWith('.sql')).map(f=>'drizzle/'+f)]) {
  writeFileSync('dist/'+file,read(file));
}
await build({ ...options, entryPoints:['server/entry.mjs'], outfile:'dist/server/index.js',
  define:{ __STATIC_ASSETS__:JSON.stringify(assets) } });

