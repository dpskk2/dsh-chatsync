// Builds lib/client.js, the browser bundle, from the ordered files in src/client/.
// The bundle is one factory registered through the host module loader:
// 00-loader-head.js and 99-loader-tail.js hold that shell verbatim, and every other
// file is a run of statements inside the factory, kept at column 0 so it can be
// parsed and formatted on its own. The build concatenates them in file-name order,
// indenting the statements by four spaces; it has no dependencies.
// --check compares the result with the committed bundle, ignoring line endings.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const source = path.join(root, 'src', 'client');
const target = path.join(root, 'lib', 'client.js');
const uiLocaleDir = path.join(root, 'locale', 'ui');
const banner =
  '// 由 scripts/build-client.mjs 从 src/client/ 生成；请修改 src/client/ 后运行 node scripts/build-client.mjs。\n';
const shell = new Set(['00-loader-head.js', '99-loader-tail.js']);
const lf = text => text.replace(/\r\n/g, '\n');

// Browser UI text lives in locale/ui/<language>.json. It is inlined into the
// bundle so the first paint already has the active language; the same files
// are the review surface for translators.
const localeOrder = ['zh', 'en', 'ru'];
const localeRank = name => {
  const index = localeOrder.indexOf(name);
  return index === -1 ? localeOrder.length : index;
};
const localeFiles = fs
  .readdirSync(uiLocaleDir)
  .filter(name => name.endsWith('.json'))
  .sort((a, b) => localeRank(a.slice(0, -5)) - localeRank(b.slice(0, -5)) || a.localeCompare(b));
if (!localeFiles.includes('zh.json') || !localeFiles.includes('en.json'))
  throw new Error('locale/ui/ 缺少 zh.json 或 en.json（DSH 语言服务要求两者作为基线）');
const catalogs = {};
for (const file of localeFiles) {
  const id = file.slice(0, -5);
  let parsed;
  try {
    parsed = JSON.parse(lf(fs.readFileSync(path.join(uiLocaleDir, file), 'utf8')));
  } catch (error) {
    throw new Error(`locale/ui/${file} 不是有效 JSON：${error.message}`);
  }
  catalogs[id] = parsed;
}
const baselineKeys = Object.keys(catalogs.zh).sort();
for (const [id, catalog] of Object.entries(catalogs)) {
  const keys = Object.keys(catalog).sort();
  if (keys.join('\n') !== baselineKeys.join('\n'))
    throw new Error(`locale/ui/${id}.json 的键与 zh.json 不一致；三种语言必须保持同键`);
  for (const key of keys)
    if (typeof catalog[key] !== 'string' || catalog[key].trim() === '')
      throw new Error(`locale/ui/${id}.json 的 ${key} 必须是非空字符串`);
}
const catalogSource = 'const CATALOG = ' + JSON.stringify(catalogs, null, 2) + ';\n';
const catalogBlock = catalogSource
  .split('\n')
  .map(line => (line ? '    ' + line : line))
  .join('\n');

function indent(name, text) {
  return text
    .split('\n')
    .map((line, i) => {
      // The indent would be added inside the string, changing its value.
      if ((line.replace(/\\./g, '').match(/`/g) || []).length % 2)
        throw new Error(`${name}:${i + 1} 含跨行模板字符串，构建会改变其内容；请改为单行或拼接`);
      return line ? '    ' + line : line;
    })
    .join('\n');
}

const parts = fs
  .readdirSync(source)
  .filter(name => name.endsWith('.js'))
  .sort();
for (const name of shell) if (!parts.includes(name)) throw new Error('src/client/ 缺少 ' + name);
if (parts[0] !== '00-loader-head.js' || parts.at(-1) !== '99-loader-tail.js')
  throw new Error('模块外壳必须是第一个和最后一个文件');
const output =
  banner +
  parts
    .map(name => {
      const text = lf(fs.readFileSync(path.join(source, name), 'utf8'));
      if (shell.has(name)) return text;
      return (name === '01-module-setup.js' ? catalogBlock + '\n' : '') + indent(name, text);
    })
    .join('');

if (process.argv.includes('--check')) {
  const current = fs.existsSync(target) ? lf(fs.readFileSync(target, 'utf8')) : null;
  if (current !== output) {
    console.error('lib/client.js 与 src/client/ 不一致：请运行 node scripts/build-client.mjs 重新生成后一并提交。');
    process.exit(1);
  }
  console.log(`lib/client.js 与 src/client/ 一致（${parts.length} 个源文件，${localeFiles.length} 种界面语言）`);
} else {
  fs.writeFileSync(target, output);
  console.log(`已由 ${parts.length} 个源文件和 ${localeFiles.length} 种界面语言生成 lib/client.js`);
}
