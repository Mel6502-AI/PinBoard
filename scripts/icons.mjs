import { readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";

// Use the existing PinBoard pin at every size. Mobile systems mask the square.
const mark = (await readFile("src/brand/pinboard-favicon.svg", "utf8")).match(/ d="([^"]+)"/)[1];
export function icon(size, framed = false) {
  const tile = framed ? 824 : 1024;
  const inset = (1024 - tile) / 2;
  const scale = framed ? 38 : 42;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="c" x2="0.32" y2="1"><stop stop-color="#ff814b"/><stop offset=".55" stop-color="#f45421"/><stop offset="1" stop-color="#dd3911"/></linearGradient>
    <linearGradient id="p" x2="0" y2="1"><stop stop-color="white"/><stop offset="1" stop-color="#fff5e6"/></linearGradient>
    <filter id="lift" x="-25%" y="-25%" width="150%" height="155%"><feGaussianBlur stdDeviation="16"/></filter>
  </defs>
  ${framed ? '<rect x="102" y="120" width="820" height="824" rx="186" filter="url(#lift)" fill="#2f100b" opacity=".24"/>' : ""}
  <rect x="${inset}" y="${inset}" width="${tile}" height="${tile}" rx="${framed ? 186 : 0}" fill="url(#c)"/>
  <path d="${mark}" transform="translate(512 534) scale(${scale}) translate(-8 -8)" fill="#af2814" opacity=".28"/>
  <path d="${mark}" transform="translate(512 511) scale(${scale}) translate(-8 -8)" fill="url(#p)"/>
  </svg>`;
  return sharp(Buffer.from(svg)).resize(size).png().toBuffer();
}

export async function desktopIcon(file, mac) {
  const sizes = [16, 32, 48, 64, 128, 256, ...(mac ? [512, 1024] : [])];
  const images = await Promise.all(sizes.map(size => icon(size, true)));
  if (mac) {
    const tags = ["icp4", "icp5", null, "icp6", "ic07", "ic08", "ic09", "ic10"];
    const entries = [];
    function add(tag, index) {
      const head = Buffer.alloc(8);
      head.write(tag);
      head.writeUInt32BE(8 + images[index].length, 4);
      entries.push(head, images[index]);
    }
    tags.forEach((tag, i) => { if (tag) add(tag, i); });
    for (const [tag, index] of [["ic11", 1], ["ic12", 3], ["ic13", 5], ["ic14", 6]]) add(tag, index);
    const data = Buffer.concat([Buffer.from("icns    "), ...entries]);
    data.writeUInt32BE(data.length, 4);
    await writeFile(file, data);
  } else {
    const head = Buffer.alloc(6 + 16 * images.length);
    head.writeUInt16LE(1, 2);
    head.writeUInt16LE(images.length, 4);
    let offset = head.length;
    images.forEach((image, i) => {
      const start = 6 + 16 * i;
      head[start] = head[start + 1] = sizes[i] % 256;
      head.writeUInt16LE(1, start + 4);
      head.writeUInt16LE(32, start + 6);
      head.writeUInt32LE(image.length, start + 8);
      head.writeUInt32LE(offset, start + 12);
      offset += image.length;
    });
    await writeFile(file, Buffer.concat([head, ...images]));
  }
}
