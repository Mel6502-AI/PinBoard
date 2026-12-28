import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createReadStream, existsSync } from "node:fs";
import { chmod, copyFile, cp, mkdir, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { packager } from "@electron/packager";
import { build } from "esbuild";
import { desktopIcon } from "../scripts/icons.mjs";

const electron = "45.8.2";
const tunnel = "2026.12.2";
const digests = {
  "electron-v45.8.2-darwin-arm64.zip": "4b70082b29acbb746d1a0d4f20290ca7f988f2c07a29a2082b2b3b88bac79b1e",
  "electron-v45.8.2-darwin-x64.zip": "5f24b6b10fdc4c40ca1ff4927cc4f7f29a3743f63230a4970d10c282f5b8ab2f",
  "electron-v45.8.2-win32-x64.zip": "995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3",
  "cloudflared-darwin-arm64.tgz": "9a01239dc2fbdb1af4b7ea7230db612069ae2e6a2ca4466ee70e18b04b7156e3",
  "cloudflared-darwin-amd64.tgz": "f64432dc7b116f78f70853900cc2bb2fd8bc2d9b38acd704b23dcdce2cacfa97",
  "cloudflared-windows-amd64.exe": "6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264",
  "LICENSE-cloudflared": "58d1e17ffe5109a7ae296caafcadfdbe6a7d176f0bc4ab01e12a689b0499d8bd",
};
const { version } = JSON.parse(await readFile("package.json", "utf8"));
const work = resolve("dist/desktop");
const cache = resolve(process.env.PINBOARD_CACHE || join(work, "cache"));
const release = resolve("dist/release");
const targets = ["darwin-arm64", "darwin-x64", "win32-x64"];
const requested = process.argv.slice(2);
const run = (command, args) => execFileSync(command, args, { stdio: "inherit" });
await Promise.all([work, cache, release].map(dir => mkdir(dir, { recursive: true })));

async function obtain(name, url) {
  const file = join(cache, name);
  if (!existsSync(file)) {
    run("curl", ["-q", "-fsSL", "--retry", "3", "--proto", "=https", "-o", file + ".part", url]);
    await rename(file + ".part", file);
  }
  const sha = createHash("sha256");
  for await (const block of createReadStream(file)) sha.update(block);
  if (sha.digest("hex") !== digests[name]) throw new Error("Checksum mismatch for " + name);
  return file;
}

async function notices(inputs) {
  const dirs = new Set(["react", "react-dom", "lucide-react", "@fontsource-variable/dm-sans", "scheduler"]
    .map(name => "node_modules/" + name).filter(existsSync));
  for (const path of Object.keys(inputs)) {
    const match = path.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//);
    if (match) dirs.add(match[1]);
  }
  const entries = [];
  for (const dir of [...dirs].sort()) {
    const pkg = JSON.parse(await readFile(join(dir, "package.json"), "utf8"));
    const file = (await readdir(dir)).find(name => /^licen[sc]e(\..+)?$/i.test(name));
    const body = file ? await readFile(join(dir, file), "utf8") : String(pkg.license || pkg.homepage);
    entries.push(pkg.name + " " + pkg.version + "\n" + body);
  }
  return entries.join("\n\n");
}

// Stage from an explicit allowlist. Never copy the working directory, keys,
// classroom library, reports, development dependencies or environment files.
const source = join(work, "source");
await rm(source, { recursive: true, force: true });
await mkdir(source);
await cp("dist/client", join(source, "client"), { recursive: true });
await writeFile(join(source, "package.json"), JSON.stringify({ name: "PinBoard", productName: "PinBoard", version, main: "main.cjs" }));
const bundle = await build({
  entryPoints: ["desktop/main.cjs"], outfile: join(source, "main.cjs"),
  platform: "node", target: "node24", format: "cjs", external: ["electron"],
  bundle: true, metafile: true, legalComments: "inline",
});
const credits = join(work, "Third-party notices.txt");
await writeFile(credits, await notices(bundle.metafile.inputs));
const license = await obtain("LICENSE-cloudflared", "https://raw.githubusercontent.com/cloudflare/cloudflared/" + tunnel + "/LICENSE");
for (const target of requested.length ? requested : targets) {
  if (!targets.includes(target)) throw new Error("Unknown platform " + target);
  const [platform, arch] = target.split("-");
  const mac = platform === "darwin";
  const dir = join(work, "resources-" + target);
  await mkdir(dir, { recursive: true });
  const archive = "electron-v" + electron + "-" + target + ".zip";
  await obtain(archive, "https://github.com/electron/electron/releases/download/v" + electron + "/" + archive);
  const asset = mac ? "cloudflared-darwin-" + (arch === "arm64" ? arch : "amd64") + ".tgz" : "cloudflared-windows-amd64.exe";
  const helper = await obtain(asset, "https://github.com/cloudflare/cloudflared/releases/download/" + tunnel + "/" + asset);
  const binary = join(dir, "cloudflared" + (mac ? "" : ".exe"));
  if (mac) {
    run("tar", ["-xzf", helper, "-C", dir, "cloudflared"]);
    await chmod(binary, 0o755);
  } else await copyFile(helper, binary);
  const icon = join(dir, "PinBoard." + (mac ? "icns" : "ico"));
  await desktopIcon(icon, mac);
  const [out] = await packager({
    dir: source, out: work, name: "PinBoard", appVersion: version, platform, arch, icon,
    appBundleId: "com.melvynkui.pinboard", appCategoryType: "public.app-category.education",
    electronVersion: electron, electronZipDir: cache, overwrite: true, asar: true, prune: false,
    extraResource: [binary, license, credits], win32metadata: { CompanyName: "Mel6502-AI", ProductName: "PinBoard" },
  });
  if (mac) {
    const app = join(out, "PinBoard.app");
    run("codesign", ["--force", "--deep", "--sign", "-", app]);
    run("codesign", ["--verify", "--deep", "--strict", app]);
    const image = join(release, "PinBoard-mac-" + arch + ".dmg");
    const staging = join(work, "dmg-" + arch);
    await rm(staging, { force: true, recursive: true });
    await mkdir(staging);
    await symlink("/Applications", join(staging, "Applications"));
    run("ditto", [app, join(staging, "PinBoard.app")]);
    run("hdiutil", ["create", "-ov", "-format", "UDZO", "-fs", "HFS+", "-volname", "PinBoard", "-srcfolder", staging, image]);
    run("hdiutil", ["verify", image]);
    await rm(staging, { force: true, recursive: true });
  } else {
    const entries = await readdir(out, { recursive: true, withFileTypes: true });
    const fileList = join(dir, "remove.nsh");
    const commands = entries.map(entry => {
      const path = join(entry.parentPath, entry.name).slice(out.length + 1).replaceAll("/", "\\");
      return (entry.isDirectory() ? "RMDir" : "Delete") + ' "$INSTDIR\\' + path + '"';
    });
    await writeFile(fileList, commands.sort((a, b) => a.startsWith("Delete") === b.startsWith("Delete") ?
      b.length - a.length : a.startsWith("Delete") ? -1 : 1).join("\n"));
    run("makensis", ["-V2", "-DAPP=" + out, "-DICON=" + icon, "-DVERSION=" + version, "-DFILELIST=" + fileList,
      "-DOUTPUT=" + join(release, "PinBoard-Windows-x64.exe"), "desktop/windows.nsi"]);
  }
  console.log("Built PinBoard", version, target);
}
