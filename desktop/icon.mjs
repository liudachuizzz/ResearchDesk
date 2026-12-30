// Package our existing mark at native Windows icon sizes.
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { readFileSync, writeFileSync } from "node:fs";

const source = readFileSync(
  new URL("../public/logo.svg", import.meta.url),
  "utf8",
);
const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
const pieces = [header];
let offset = header.length;
for (const [index, size] of sizes.entries()) {
  const surface = createCanvas(size, size);
  const svg = source
    .replace(
      'viewBox="0 0 40 40"',
      'width="' + size + '" height="' + size + '" viewBox="0 0 56 56"',
    )
    .replace(
      "><path",
      '><rect x="1" y="1" width="54" height="54" rx="13" fill="#103d39"/><g transform="translate(8,6.5)"><path',
    )
    .replace("</svg>", "</g></svg>");
  surface
    .getContext("2d")
    .drawImage(await loadImage(Buffer.from(svg)), 0, 0, size, size);
  const png = surface.toBuffer("image/png");
  const at = 6 + index * 16;
  header[at] = header[at + 1] = size % 256;
  header.writeUInt16LE(1, at + 4);
  header.writeUInt16LE(32, at + 6);
  header.writeUInt32LE(png.length, at + 8);
  header.writeUInt32LE(offset, at + 12);
  offset += png.length;
  pieces.push(png);
}
writeFileSync(process.argv[2], Buffer.concat(pieces));
