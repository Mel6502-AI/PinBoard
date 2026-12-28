import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";
import { icon } from "./icons.mjs";

const out = "dist/phone/pinboard-mobile";
const put = (name, value) => writeFile(join(out, name), value);
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await build({
  entryPoints: ["mobile/phone.tsx"], bundle: true, minify: true, jsx: "automatic",
  target: ["safari16", "chrome105"], outdir: out, legalComments: "inline",
  define: { "process.env.NODE_ENV": '"production"' },
});
for (const name of ["index.html", "phone.css", "manifest.webmanifest"]) await copyFile("mobile/" + name, join(out, name));
await copyFile("src/brand/pinboard-logo.svg", join(out, "logo.svg"));
await copyFile("node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2", join(out, "dm-sans.woff2"));
for (const size of [180, 192, 512]) await put(size === 180 ? "apple-touch-icon.png" : "icon-" + size + ".png", await icon(size));
const licenses = [];
for (const name of ["@fontsource-variable/dm-sans", "jsqr", "react", "react-dom", "lucide-react"]) {
  const root = join("node_modules", name);
  const license = (await readdir(root)).find(path => /^licen[sc]e(\..+)?$/i.test(path));
  licenses.push(name + "\n" + await readFile(join(root, license), "utf8"));
}
await put("notices.txt", licenses.join("\n\n"));
const files = (await readdir(out)).sort();
const hash = createHash("sha256");
for (const file of files) hash.update(file).update(await readFile(join(out, file)));
const shell = files.map(name => name === "index.html" ? "./" : name);
await put("sw.js", (await readFile("mobile/sw.js", "utf8"))
  .replace("__REVISION__", hash.digest("hex").slice(0, 16))
  .replace("__SHELL__", JSON.stringify(shell)));
console.log("Built phone app in", out);
