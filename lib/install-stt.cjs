"use strict";
// Explicit model setup only. Never download weights on receipt of a private message.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { createHash } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const name = "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17";
const sha256 = "7d1efa2138a65b0b488df37f8b89e3d91a60676e416f515b952358d83dfd347e";
const dest = path.join(__dirname, "..", "models", "sensevoice");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "kirari-asr-"));
try {
    const archive = process.argv[2] ? path.resolve(process.argv[2]) : path.join(temp, name + ".tar.bz2");
    if (!process.argv[2]) execFileSync("curl", ["-fL", "--retry", "2", "--max-time", "900", "-o", archive,
        "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/" + name + ".tar.bz2"], { stdio: "inherit" });
    if (createHash("sha256").update(fs.readFileSync(archive)).digest("hex") !== sha256) throw Error("识别模型校验失败");
    execFileSync("tar", ["-xf", archive, "-C", temp]);
    const source = path.join(temp, name);
    fs.mkdirSync(dest, { recursive: true });
    for (const file of ["model.int8.onnx", "tokens.txt"]) {
        fs.copyFileSync(path.join(source, file), path.join(dest, file));
    }
    console.log("SenseVoice 已安装", dest);
} finally { fs.rmSync(temp, { recursive: true, force: true }); }
