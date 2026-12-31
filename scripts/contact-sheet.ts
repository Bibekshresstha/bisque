/** Tiles pictures into one sheet for a quick look: tsx scripts/contact-sheet.ts out.jpg a.jpg b.jpg … */
import sharp from 'sharp';

const [out, ...files] = process.argv.slice(2);
const cell = 300;
const columns = Math.min(5, files.length);
const tiles = await Promise.all(
  files.map(async (file, i) => ({
    input: await sharp(file).resize(cell, Math.round(cell * 1.25), { fit: 'contain', background: '#ffffff' }).toBuffer(),
    left: (i % columns) * cell,
    top: Math.floor(i / columns) * Math.round(cell * 1.25),
  })),
);
await sharp({ create: { width: columns * cell, height: Math.ceil(files.length / columns) * Math.round(cell * 1.25), channels: 3, background: '#ffffff' } })
  .composite(tiles)
  .jpeg({ quality: 80 })
  .toFile(out);
