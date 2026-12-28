// A small SDK-only Android build. The release key lives outside the repository.
import { execFileSync } from "node:child_process";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { icon } from "../../scripts/icons.mjs";

const { ANDROID_HOME: sdk, JAVA_HOME: jdk, PINBOARD_SIGNING: signing } = process.env;
if (!sdk || !jdk || !signing) throw new Error("Set ANDROID_HOME, JAVA_HOME and PINBOARD_SIGNING. See docs/development.md.");
const tools = join(sdk, "build-tools", "36.0.0");
const android = join(sdk, "platforms", "android-36.1", "android.jar");
const out = resolve("dist/android");
const output = resolve("dist/release/PinBoard-Android.apk");
const classes = join(out, "classes");
const apk = join(out, "app-unsigned.apk");
const manifest = "mobile/android/AndroidManifest.xml";
const { version } = JSON.parse(await readFile("package.json", "utf8"));
if (!(await readFile(manifest, "utf8")).includes('android:versionName="' + version + '"')) throw new Error("Update the Android version.");
const run = (name, args, cwd) => execFileSync(name, args, { stdio: "inherit", cwd });
const sdkTool = (name, args) => run(join(tools, name), args);
await rm(out, { force: true, recursive: true });
await mkdir(classes, { recursive: true });
await mkdir("dist/release", { recursive: true });
for (const [scale, size] of [["mdpi", 48], ["hdpi", 72], ["xhdpi", 96], ["xxhdpi", 144], ["xxxhdpi", 192]]) {
  const dir = join(out, "res/mipmap-" + scale);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "ic_launcher.png"), await icon(size));
}
sdkTool("aapt2", ["compile", "--dir", join(out, "res"), "-o", join(out, "res.zip")]);
sdkTool("aapt2", ["link", "-I", android, "--manifest", manifest, "-A", "dist/phone/pinboard-mobile",
  "-o", apk, join(out, "res.zip")]);
run(join(jdk, "bin/javac"), ["--release", "17", "-encoding", "UTF-8", "-classpath", android, "-d", classes, "mobile/android/MainActivity.java"]);
const files = (await readdir(classes, { recursive: true })).filter(file => file.endsWith(".class"));
sdkTool("d8", ["--release", "--lib", android, "--min-api", "26", "--output", out, ...files.map(path => join(classes, path))]);
run("zip", ["-q", apk, "classes.dex"], out);
const aligned = join(out, "app-aligned.apk");
sdkTool("zipalign", ["-f", "4", apk, aligned]);
sdkTool("apksigner", ["sign", "--ks", join(signing, "release.p12"), "--ks-key-alias", "pinboard",
  "--ks-pass", "file:" + join(signing, "password"), "--v4-signing-enabled", "false", "--out", output, aligned]);
sdkTool("apksigner", ["verify", "--verbose", "--print-certs", output]);
sdkTool("zipalign", ["-c", "4", output]);
console.log("Built", output);
