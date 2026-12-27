import { dirname } from 'node:path';

// Read from the sources: a type has no value that could be asked for

interface Exported {
  readonly name: string;

  /** Where it is declared; null for what comes from another package. */
  readonly file: string | null;
}

const libs = new URL('../../../../libs/', import.meta.url).pathname;
const pages = new URL('../../src/content/docs/', import.meta.url).pathname;

/** Options that stand on the page about their subject, and not in the reference. */
const elsewhere: Readonly<Record<string, string>> = {
  BunCookieOptions: 'request-and-response',
  BunSendFileOptions: 'http/sending-files',
  BunStaticAssetsOptions: 'http/sending-files',
};

const internal = /\/\*\*(?:(?!\*\/)[^])*@internal(?:(?!\*\/)[^])*\*\/\n[^\n]+/g;
const exportList = /export (?:type )?\{([^}]+)\} from '([^']+)'/g;

// A heading, or the first cell of a row, names what is exported
const heading = /^#{2,4} `(\w+)`$/gm;
const cell = /^\| `([A-Z][a-z]\w+)` /gm;

const fieldOfClass =
  /^(?: {2}public (?!override|constructor|abstract)(?:static |readonly |get |set )*| {4}public readonly )(?!readonly\b)(\w+)/gm;

const fieldOfInterface = /^ {2}(?:readonly )?(\w+)\??(?:<[^>]*>)?[:(]/gm;

const read = (path: string): Promise<string> => Bun.file(path).text();
const readPage = (page: string): Promise<string> => read(`${pages}${page}.md`);

const findAll = (text: string, pattern: RegExp): string[] =>
  [...text.matchAll(pattern)].map(([, name = '']) => name);

const listExports = async (folder: string): Promise<Exported[]> => {
  const index = `${libs}${folder}/src/index.ts`;
  const statements = [...(await read(index)).matchAll(exportList)];

  return statements.flatMap(([, names = '', from = '']) =>
    names
      .split(',')
      .map((name) => name.trim())
      .filter((name) => name !== '')
      .map((name) => ({
        name,
        file: from.startsWith('.') ? `${dirname(index)}/${from}` : null,
      })),
  );
};

/** Also what it takes from an interface beside it that the package does not export. */
const readMembers = (
  source: string,
  name: string,
  exported: ReadonlySet<string>,
): string[] => {
  const start = source.search(
    new RegExp(`^export (?:class|interface) ${name}\\b`, 'm'),
  );

  if (start === -1) return [];

  const body = source
    .slice(start, source.indexOf('\n}', start))
    .replaceAll(internal, '');

  const isInterface = body.startsWith('export interface');
  const own = findAll(body, isInterface ? fieldOfInterface : fieldOfClass);
  const parent = /^export interface \w+ extends (\w+)/.exec(body)?.[1];

  return parent === undefined || exported.has(parent)
    ? own
    : [...own, ...readMembers(source, parent, exported)];
};

/** The section of a name, up to the next heading of its level, or its line, with the head of the table. */
const cutPart = (text: string, name: string): string => {
  const title = new RegExp(`^(#{2,4}) \`${name}\`$`, 'm').exec(text);

  if (title === null) {
    const lines = text.split('\n');
    const row = lines.findIndex((line) => line.includes(`\`${name}\``));
    const rule = lines
      .slice(0, row)
      .findLastIndex((line) => line.startsWith('| -'));

    return lines[row]?.startsWith('|') === true
      ? `${lines[rule - 1]}\n${lines[row]}`
      : (lines[row] ?? '');
  }

  const rest = text.slice(title.index + title[0].length);
  const end = rest.search(new RegExp(`^#{2,${title[1]?.length ?? 2}} `, 'm'));

  return end === -1 ? rest : rest.slice(0, end);
};

const listWords = (text: string): ReadonlySet<string> =>
  new Set(
    findAll(text, /`([^`\n]+)`/g).flatMap((code) => code.match(/\w+/g) ?? []),
  );

describe.each([
  ['platform', 'reference/platform'],
  ['platform-ws', 'reference/platform-ws'],
  ['platform-socket.io', 'reference/platform-socket-io'],
])('Reference / public names of %s', (folder, page) => {
  let exported: Exported[];
  let text: string;

  beforeAll(async () => {
    exported = await listExports(folder);
    text = await readPage(page);
  });

  it('are in the package when the page has them', () => {
    const names = new Set(exported.map(({ name }) => name));
    const documented = [...findAll(text, heading), ...findAll(text, cell)];

    expect(documented.filter((name) => !names.has(name))).toEqual([]);
  });

  it('are on the page for all options and errors, with their members', async () => {
    const names = new Set(exported.map(({ name }) => name));
    const needed = exported.filter(({ name }) => /(?:Options|Error)$/.test(name));

    const missing = await Promise.all(
      needed.map(async ({ name, file }) => {
        const other = elsewhere[name];

        const words = listWords(
          other === undefined ? cutPart(text, name) : await readPage(other),
        );

        const members =
          file === null ? [] : readMembers(await read(file), name, names);

        const wanted = other === undefined ? [name, ...members] : members;

        // A section does not repeat the name in its heading
        const isThere = (word: string): boolean =>
          words.has(word) || (word === name && text.includes(`\`${name}\``));

        return wanted
          .filter((word) => !isThere(word))
          .map((word) => (word === name ? name : `${name}.${word}`));
      }),
    );

    expect(missing.flat()).toEqual([]);
  });
});
