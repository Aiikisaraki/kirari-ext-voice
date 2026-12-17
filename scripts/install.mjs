#!/usr/bin/env node
// 一键安装语音扩展包。
//
// 用法：
//   node scripts/install.mjs                      # 装到本机 ~/.kirari/extensions/（桌宠端或核心版本机）
//   node scripts/install.mjs --docker <容器名>    # 装进 Docker 容器的 /data/extensions/（核心版容器）
//   node scripts/install.mjs --target <目录>      # 装到指定 Kirari 数据根目录（高级用法）
//
// 做的事：
//   1. 按目标平台准备 node_modules（容器是 Linux；sherpa-onnx 原生库按平台装）
//   2. 打包 manifest + package.json + bin + node_modules
//   3. 落位到目标 extensions/<pack-id>/（已存在则询问覆盖）
//   4. --docker 模式：docker cp 进容器 + 重启，并打印验证命令
//   5. 本机模式装完跑 selftest

import updater from "./pack-update.cjs";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as readline from "node:readline";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const PACK_ID = "com.akisaki.voice.aishell3";

// ── 参数 ──
const die = (msg) => { console.error("[install] X", msg); process.exit(1); };
const args = process.argv.slice(2);
let mode = "local";
let dockerContainer = null;
let targetRoot = null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--docker") {
    mode = "docker";
    dockerContainer = args[++i] || null;
    if (!dockerContainer) die("--docker 需要容器名");
  } else if (args[i] === "--target") {
    targetRoot = args[++i] || null;
    if (!targetRoot || targetRoot.startsWith("--")) die("--target 需要指定数据目录");
  } else if (args[i] === "--help" || args[i] === "-h") {
    console.log("用法见文件头注释");
    process.exit(0);
  }
}

// ── 工具 ──
const log = (...a) => console.log("[install]", ...a);

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (ans) => { rl.close(); resolve(/^y(es)?$/i.test(ans.trim())); });
  });
}

/** sherpa-onnx 平台目录名。 */
function platformDir(platform, arch) {
  if (platform === "win32" && arch === "x64") return "sherpa-onnx-win-x64";
  if (platform === "linux" && arch === "x64") return "sherpa-onnx-linux-x64";
  if (platform === "linux" && arch === "arm64") return "sherpa-onnx-linux-arm64";
  if (platform === "darwin") return arch === "arm64" ? "sherpa-onnx-darwin-arm64" : "sherpa-onnx-darwin-x64";
  return "sherpa-onnx-" + platform + "-" + arch;
}

/** 当前 node_modules 的原生库平台是否匹配目标。 */
function nodeModulesMatches(targetPlatform) {
  const dir = path.join(ROOT, "node_modules");
  if (!fs.existsSync(dir)) return false;
  return ["@ffmpeg-installer/ffmpeg", "@ffmpeg-installer/" + targetPlatform + "-" + process.arch, "silk-wasm", "sherpa-onnx-node", platformDir(targetPlatform, process.arch)]
    .every(name => fs.existsSync(path.join(dir, name, "package.json")));
}

/** 准备依赖。container=true 时强制按 linux/x64 目标重装。 */
function prepareNodeModules(targetPlatform, forContainer, cwd = ROOT) {
  const nm = path.join(ROOT, "node_modules");
  if (fs.existsSync(nm) && !forContainer && nodeModulesMatches(targetPlatform)) {
    log("node_modules 平台匹配，跳过重装");
    return;
  }
  if (forContainer) {
    log("容器模式：按 linux/x64 目标重装依赖…");
    const r = spawnSync("npm", ["install", "--omit=dev", "--no-audit", "--no-fund",
      "--no-bin-links", "--os=linux", "--cpu=x64", "--target_platform=linux", "--target_arch=x64"], { cwd, stdio: "inherit", shell: true });
    if (r.status !== 0) throw Error("npm install（Linux 目标）失败");
    return;
  }
  log("安装依赖…");
  const r = spawnSync("npm", ["install", "--omit=dev", "--no-audit", "--no-fund"],
    { cwd: ROOT, stdio: "inherit", shell: true });
  if (r.status !== 0) die("npm install 失败");
}

function buildArchive(cwd) {
  const out = path.join(os.tmpdir(), "kirari-voice-pack-" + Date.now() + ".tar.gz");
  log("打包 -> " + out);
  const r = spawnSync("tar", ["-czf", out, "manifest.json", "package.json", "voices.catalog.json", "bin", "lib", "node_modules"],
    { cwd, stdio: "inherit" });
  if (r.status !== 0) throw Error("打包失败");
  return out;
}

// ── 本机安装 ──
async function installLocal(extensionsRoot) {
  const home = path.dirname(extensionsRoot);
  const dest = path.join(extensionsRoot, PACK_ID);
  if (args.includes("--rollback")) {
    log("已回滚至", updater.updatePack(home, PACK_ID));
    return;
  }
  if (fs.existsSync(dest) && !await ask("目标已存在 " + dest + "，覆盖？[y/N] ")) die("已取消");
  prepareNodeModules(process.platform, false);
  updater.updatePack(home, PACK_ID, stage => {
    for (const item of ["manifest.json", "package.json", "voices.catalog.json", "bin", "lib", "node_modules"]) {
      fs.cpSync(path.join(ROOT, item), path.join(stage, item), { recursive: true });
    }
    const r = spawnSync(process.execPath, ["scripts/selftest.mjs", "--runtime-only"], {
      env: { ...process.env, KIRARI_TEST_PACK: stage }, cwd: ROOT, stdio: "inherit", timeout: 60000 });
    if (r.status !== 0) throw Error("运行时自测未通过，原安装未改动");
  });
  log("已安装到 " + dest);
  console.log("");
  log("完成。重启 Kirari 后生效，设置里会出现「语音」页。");
}

// ── 容器安装 ──
function installDocker(container) {
  const probe = spawnSync("docker", ["version", "--format", "ok"], { shell: true, encoding: "utf-8" });
  if (probe.status !== 0) die("docker 不可用：" + (probe.stderr || "daemon 未启动？"));
  const inspect = spawnSync("docker", ["inspect", "-f", "{{" + "." + "State" + "." + "Running}}", container], { shell: true, encoding: "utf-8" });
  if (inspect.status !== 0) die("容器不存在：" + container);
  if (!String(inspect.stdout).includes("true")) die("容器未在运行：" + container);

  // 容器内数据根
  const envOut = spawnSync("docker", ["exec", container, "sh", "-c", "echo $PET_API_DATA_DIR"], { encoding: "utf-8" });
  const dataRoot = String(envOut.stdout).trim() || "/data";
  const dest = dataRoot + "/extensions/" + PACK_ID;
  log("容器数据根 = " + dataRoot + "；目标 = " + dest);

  const stage = fs.mkdtempSync(path.join(os.tmpdir(), "kirari-linux-"));
  let archive;
  try {
    for (const name of ["manifest.json","package.json","voices.catalog.json","bin","lib"])
      fs.cpSync(path.join(ROOT,name), path.join(stage,name), {recursive:true});
    prepareNodeModules("linux", true, stage);
    archive = buildArchive(stage);
  } finally { fs.rmSync(stage, {recursive:true,force:true}); }

  log("docker cp -> 容器…");
  const cp = spawnSync("docker", ["cp", archive, container + ":/tmp/voice-pack.tar.gz"], { stdio: "inherit", shell: true });
  if (cp.status !== 0) die("docker cp 失败");

  log("容器内安装（脚本会校验 manifest 与平台）…");
  const untar = spawnSync("docker", ["exec", container, "node", "/app/scripts/ext-install.cjs", "install", "/tmp/voice-pack.tar.gz"],
    { stdio: "inherit", shell: true });
  if (untar.status !== 0) die("容器内安装失败");

  log("确认包状态…");
  spawnSync("docker", ["exec", container, "node", "/app/scripts/ext-install.cjs", "status", PACK_ID],
    { stdio: "inherit", shell: true });

  log("重启容器…");
  const restart = spawnSync("docker", ["restart", container], { stdio: "inherit", shell: true });
  if (restart.status !== 0) die("docker restart 失败");

  console.log("");
  log("完成。验证：");
  console.log("  docker logs " + container + " 2>&1 | grep ext");
  console.log("  curl -H \"X-Admin-Token: xxx\" http://localhost:9089/api/extensions/voices");
  console.log("");
  log("音色库（30MB）用 HTTP 端点下载，或 docker cp 进 voices/。");
}

// ── 入口 ──
if (mode === "docker") {
  if (args.includes("--rollback")) die("容器回滚请使用 Core 的 ext-install.cjs rollback");
  installDocker(dockerContainer);
} else {
  const envHome = process.env.KIRARI_HOME;
  const root = targetRoot || envHome || path.join(os.homedir(), ".kirari");
  log("目标 extensions 根 = " + path.join(root, "extensions"));
  await installLocal(path.join(root, "extensions"));
}
