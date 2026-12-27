import sharp from 'sharp';

// Draws the icons that browsers and cards want as pictures: `bun tools/icons.ts`

const root = new URL('../', import.meta.url).pathname;
const seat = 'M0 0H64V64H0Z';
const part = 'M64 0H48V12A20 20 0 0 0 48 52V64H64Z';

const draw = (seatColor: string): Buffer =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="1024" height="1024"><path fill="${seatColor}" d="${seat}"/><path fill="#b4e4f5" d="${part}"/></svg>`,
  );

const save = async (path: string, size: number, seatColor = '#402b8a'): Promise<Buffer> => {
  const png = await sharp(draw(seatColor)).resize(size).png().toBuffer();

  if (path !== '') await Bun.write(`${root}${path}`, png);

  return png;
};

await save('public/apple-touch-icon.png', 180);
await save('public/icon-192.png', 192);
await save('public/icon-512.png', 512);

// An ICO is a list of pictures behind a short head: 6 bytes, then 16 for each
const sizes = [16, 32, 48];
const pictures = await Promise.all(sizes.map((size) => save('', size)));
const head = Buffer.alloc(6 + 16 * sizes.length);

head.writeUInt16LE(1, 2);
head.writeUInt16LE(sizes.length, 4);

let offset = head.length;

for (const [index, picture] of pictures.entries()) {
  const at = 6 + 16 * index;

  head.writeUInt8(sizes[index] ?? 0, at);
  head.writeUInt8(sizes[index] ?? 0, at + 1);
  head.writeUInt16LE(1, at + 4);
  head.writeUInt16LE(32, at + 6);
  head.writeUInt32LE(picture.length, at + 8);
  head.writeUInt32LE(offset, at + 12);
  offset += picture.length;
}

await Bun.write(`${root}public/favicon.ico`, Buffer.concat([head, ...pictures]));
