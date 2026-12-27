import { $, Glob } from 'bun';

import { Benchmark } from '../src/site/benchmark.ts';
import { Menu } from '../src/site/menu.ts';

// What a build cannot tell: `bun tools/check.ts` after `astro build`

const root = new URL('../', import.meta.url).pathname;
const dist = `${root}dist/`;
const longestPage = 40_000; // characters; tools cut longer ones
const problems: string[] = [];

const report = (where: string, what: string): void => {
  problems.push(`${where}: ${what}`);
};

const count = (text: string, pattern: RegExp): number => text.match(pattern)?.length ?? 0;

const checkTypes = async (): Promise<void> => {
  const result = await $`bunx tsc -p tsconfig.astro.json --pretty false --runExternalCode`
    .cwd(root)
    .nothrow()
    .quiet();

  const output = result.stdout.toString();

  if (result.exitCode !== 0 && !output.includes('error TS')) {
    report('types', `tsc has failed: ${result.stderr.toString()}${output}`);
  }

  for (const block of output.split(/\n(?=\S)/)) {
    const [place = '', message] = block.split('error TS');

    // Sources of packages, which the checker follows from our components
    if (message !== undefined && !place.includes('node_modules/')) report('types', block);
  }
};

const checkMarkdown = async (page: string): Promise<void> => {
  const twin = Bun.file(`${dist}${page}.md`);

  if (!(await twin.exists())) {
    report(page, 'has no Markdown copy');

    return;
  }

  const text = await twin.text();
  const prose = text.replaceAll(/^```[\s\S]*?^```$/gm, '').replaceAll(/`[^`\n]+`/g, '');

  if (text.length > longestPage) report(page, `has ${text.length} characters`);
  if (count(text, /^```/gm) % 2 !== 0) report(page, 'has an open code block');

  if (/\]\((?!https?:|mailto:|#)/.test(prose)) {
    report(page, 'has a relative link in its Markdown copy');
  }

  if (/<[A-Z][A-Za-z]+[ />]/.test(prose)) report(page, 'has a component left in its Markdown copy');
};

const checkPage = async (page: string): Promise<void> => {
  const file = page === 'index' ? 'index.html' : `${page}/index.html`;
  const source = await Bun.file(dist + file).text();
  const html = source.replaceAll(/ data-code="[^"]*"/g, ''); // what the copy button gives
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id);
  const repeated = ids.filter((id, index) => ids.indexOf(id) !== index);

  if (count(html, /<h1[ >]/g) !== 1) report(page, 'needs one h1');
  if (repeated.length > 0) report(page, `repeats the ids ${repeated.join(', ')}`);
  if (!html.includes('rel="canonical"')) report(page, 'names no canonical address');
  if (/<img(?![^>]*\balt=)/.test(html)) report(page, 'has a picture without a text');
  if (!(await Bun.file(`${dist}og/${page}.png`).exists())) report(page, 'has no picture for cards');

  await checkMarkdown(page);
};

const readShown = async (file: string, line: string): Promise<string[]> => {
  const text = await Bun.file(`${root}examples/${file}`).text();
  const region = /\bregion="([^"]+)"/.exec(line)?.[1];

  if (region === undefined) return text.split('\n');

  const [, after = ''] = text.split(`// #region ${region}\n`);
  const [part = ''] = after.split('// #endregion');

  return part.split('\n');
};

/** A marked line that is empty or missing has been left behind by a change of the example. */
const checkMarks = async (page: string, line: string): Promise<void> => {
  const file = /^```ts\b.*\bfile="([^"]+)"/.exec(line)?.[1];
  const marks = /\{([\d,-]+)\}/.exec(line)?.[1];

  if (file === undefined || marks === undefined) return;

  const shown = await readShown(file, line);
  const numbers = marks.split(',').flatMap((range) => range.split('-').map(Number));

  if (numbers.some((number) => (shown[number - 1] ?? '').trim() === '')) {
    report(page, `marks an empty line of ${file}`);
  }
};

const checkSource = async (page: string): Promise<void> => {
  const extension = (await Bun.file(`${root}src/content/docs/${page}.md`).exists()) ? 'md' : 'mdx';
  const text = await Bun.file(`${root}src/content/docs/${page}.${extension}`).text();
  const lines = text.split('\n');
  const loose = lines.findIndex((line) => /^```ts\b(?!.*\bfile=)/.test(line));

  if (loose !== -1) report(page, `line ${loose + 1}: code that is no file of examples/`);
  if (/^:::.*\n(?:.*\n)*?:::\n\n:::/m.test(text)) report(page, 'has two callouts in a row');

  await Promise.all(lines.map((line) => checkMarks(page, line)));

  let above = 0;

  // A "|" in code moves the cells, and nobody else notices
  for (const [index, line] of lines.entries()) {
    const cells = line.startsWith('|') ? line.replaceAll('\\|', '').split('|').length : 0;

    if (cells > 0 && above > 0 && cells !== above) {
      report(page, `line ${index + 1}: a cell too many or too few`);
    }

    above = cells;
  }

  const odd = lines.findIndex((line) => /[^ -~]/.test(line));

  if (odd !== -1) report(page, `line ${odd + 1}: a letter outside of ASCII`);
};

const written = Menu.groups
  .flatMap(({ pages }) => pages)
  .filter((page) => {
    if (Menu.isWritten(page)) return true;

    report(page, 'is in the menu, and nobody has written it');

    return false;
  });

const titles = new Map<string, string>();

const isWithin = (text: string, least: number, most: number): boolean =>
  text.length >= least && text.length <= most;

const checkSearch = async (page: string): Promise<void> => {
  const file = page === 'index' ? 'index.html' : `${page}/index.html`;
  const html = await Bun.file(dist + file).text();
  const title = /<title>([^<]*)/.exec(html)?.[1] ?? '';
  const text = /<meta name="description" content="([^"]*)"/.exec(html)?.[1] ?? '';

  // Search results cut longer ones, and guess for shorter ones
  const isFit = isWithin(title, 25, 70) && isWithin(text, 70, 160);

  if (!isFit) {
    report(page, `has a title of ${title.length} and a description of ${text.length} characters`);
  }

  for (const words of [title, text]) {
    const other = titles.get(words);

    if (other !== undefined) report(page, `says the same in search results as ${other}`);

    titles.set(words, page);
  }
};

const listed = new Set([Menu.landing, ...Menu.first, '404', ...written]);

for await (const file of new Glob('**/*.{md,mdx}').scan(`${root}src/content/docs`)) {
  const page = file.replace(/\.mdx?$/, '');

  if (!listed.has(page)) report(page, 'is not in the menu');
}

if (Benchmark.data.isSample && process.env['DOCS_URL'] !== undefined) {
  report('benchmarks', 'shows sample numbers: take in a real run with tools/benchmark.ts');
}

await checkTypes();

await Promise.all(
  [Menu.landing, ...Menu.first, ...written].flatMap((page) => [
    checkPage(page),
    checkSource(page),
    checkSearch(page),
  ]),
);

for (const problem of problems) console.error(problem);

process.exitCode = problems.length === 0 ? 0 : 1;
