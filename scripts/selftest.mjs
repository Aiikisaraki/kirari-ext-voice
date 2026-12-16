#!/usr/bin/env node
// 扩展包自测：不经过桌宠，直接按宿主协议跑一遍握手 → 列音色 → 合成。
// 用法：node scripts/selftest.mjs ["要念的文字"]

import * as fs from "node:fs";
import { spawn } from "node:child_process";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.resolve(process.env.KIRARI_TEST_PACK || path.join(HERE, ".."), "bin", "server.cjs");
const TEXT = process.argv[2] || "你好呀，我是绮莉。今天的天气看起来很舒服呢。";

const child = spawn(process.execPath, [SERVER], { stdio: ["pipe", "pipe", "pipe"] });
let buf = "";
const pending = new Map();
let seq = 0;

child.stdout.setEncoding("utf-8");
child.stderr.setEncoding("utf-8");
child.stderr.on("data", (c) => process.stderr.write("[server] " + c));
child.stdout.on("data", (chunk) => {
    buf += chunk;
    let i = buf.indexOf("\n");
    while (i >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) {
            const msg = JSON.parse(line);
            const r = pending.get(msg.id);
            if (r) {
                clearTimeout(r.timer);
                pending.delete(msg.id);
                msg.error ? r.reject(new Error(msg.error.message)) : r.resolve(msg.result);
            }
        }
        i = buf.indexOf("\n");
    }
});

function call(method, params) {
    const id = ++seq;
    return new Promise((resolve, reject) => {
        const request = { resolve, reject };
        pending.set(id, request);
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
        request.timer = setTimeout(() => {
            if (pending.has(id)) {
                pending.delete(id);
                reject(new Error("超时：" + method));
            }
        }, 30000);
    });
}

child.once("close", code => {
    for (const r of pending.values()) {
        clearTimeout(r.timer);
        r.reject(new Error("语音进程退出，代码 " + code));
    }
    pending.clear();
});

async function check() {
    const t0 = Date.now();
    await call("host.hello", { apiVersion: 1, hostName: "kirari-desktop", hostVersion: "selftest" });
    console.log("1) 握手 OK");

    const state = await call("service.call", { serviceId: "speech.stt", method: "status", params: { args: [] } });
    console.log("语音识别", state.mode, state.ready ? "已配置" : state.reason);
    const voices = await call("service.call", { serviceId: "speech.tts", method: "listVoices", params: { args: [] } });
    console.log("2) 音色 " + voices.voices.length + " 个：");
    for (const v of voices.voices.slice(0, 8)) console.log("   - " + v.id + " | " + v.label + " | " + (v.language || "?"));
    if (process.argv[2] === "--runtime-only") {
        console.log(voices.voices.length ? "仅验证协议，未合成" : "运行时握手正常，尚无可用音色，请在语音设置安装音色库");
        return;
    }
    if (!voices.voices.length) throw new Error("缺少可用音色库，请检查 voices/<id>/ 中的 .onnx 和 tokens.txt");

    // 优先挑中文音色
    const zh = process.env.KIRARI_TEST_VOICE ? voices.voices.find(v => v.id === process.env.KIRARI_TEST_VOICE) : voices.voices.find((v) => String(v.language || "").toLowerCase().startsWith("zh")) || voices.voices[0];
    if (!zh) throw new Error("未找到指定音色");
    const audio = await call("service.call", {
        serviceId: "speech.tts",
        method: "synthesize",
        params: { args: [{ text: TEXT, voiceId: zh.id, format: "wav" }] },
    });
    const b64 = String(audio.dataUrl || "").split(",")[1] || "";
    const bytes = Buffer.from(b64, "base64");
    if (bytes.length <= 44 || bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WAVE" || bytes.readUInt32LE(40) !== bytes.length - 44 || !(audio.durationMs > 0)) throw new Error("无效或空的 WAV");
    console.log("3) 合成 OK");
    console.log("   音色：" + zh.id);
    console.log("   时长：" + audio.durationMs + "ms");
    console.log("   音频：" + bytes.length + " 字节（WAV 头：" + bytes.toString("ascii", 0, 4) + "/" + bytes.toString("ascii", 8, 12) + "）");
    console.log("   耗时：" + (Date.now() - t0) + "ms");

    const silk = await call("service.call", {
        serviceId: "speech.tts", method: "synthesize",
        params: { args: [{ text: TEXT, voiceId: zh.id, format: "silk" }] },
    });
    if (silk.format !== "silk" || !silk.dataUrl.startsWith("data:audio/silk;base64,")) throw Error("未返回 SILK");
    const { decode } = await import("silk-wasm");
    const pcm = await decode(Buffer.from(silk.dataUrl.split(",")[1], "base64"), 24000);
    if (!pcm.data.length || !pcm.data.some(b => b !== 0) || !(pcm.duration > 0)) throw Error("SILK 解码失败");
    console.log("SILK 编解码 OK", pcm.duration, "ms");
    if (state.ready && state.mode === "local") {
        for (const sample of [audio, silk]) {
            const result = await call("service.call", {
                serviceId: "speech.stt", method: "transcribe", params: { args: [{ dataUrl: sample.dataUrl }] },
            });
            if (!result.text?.trim()) throw Error("本地识别返回空文本");
            console.log(sample.format, "本地回听", result.text);
        }
    }
    // 落盘一份给耳朵验收

    const out = process.env.KIRARI_TEST_WAV || path.join(HERE, "..", "selftest.wav");
    fs.writeFileSync(out, bytes);
    console.log("4) 已写出 " + out);

}

try {
    await check();
    await call("host.dispose", null);
} catch (err) {
    console.error(err.message);
    process.exitCode = 1;
} finally {
    child.stdin.end();
    setTimeout(() => child.kill(), 2000).unref();
}
