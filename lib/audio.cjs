"use strict";
const { spawn } = require("node:child_process");

function encodeWav(samples, sampleRate) {
    const n = samples.length;
    const buf = Buffer.alloc(44 + n * 2);
    buf.write("RIFF", 0, "ascii");
    buf.writeUInt32LE(36 + n * 2, 4);
    buf.write("WAVE", 8, "ascii");
    buf.write("fmt ", 12, "ascii");
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(sampleRate, 24);
    buf.writeUInt32LE(sampleRate * 2, 28);
    buf.writeUInt16LE(2, 32);
    buf.writeUInt16LE(16, 34);
    buf.write("data", 36, "ascii");
    buf.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) {
        let v = samples[i];
        if (v > 1) v = 1; else if (v < -1) v = -1;
        buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
    }
    return buf;
}

const rate = 16000;
const seconds = 60;

function unpackSilk(bytes) {
    // Check every length before allocating decoder output for untrusted input.
    let pos = bytes[0] === 2 ? 10 : 9;
    let frames = 0;
    while (pos < bytes.length) {
        const size = bytes.readInt16LE(pos);
        pos += 2;
        if (size === -1 && pos === bytes.length) break;
        if (size <= 0 || size > 1250 || pos + size > bytes.length || ++frames > seconds * 50) throw Error("SILK 帧无效或过长");
        pos += size;
    }
    if (!frames) throw Error("空语音");
    return require("silk-wasm").decode(bytes, rate).then(result => Buffer.from(result.data));
}

function unpackAudio(bytes, format) {
    return new Promise((resolve, reject) => {
        const child = spawn(require("@ffmpeg-installer/ffmpeg").path, [
            "-nostdin", "-loglevel", "error", "-protocol_whitelist", "pipe", "-f", format, "-i", "pipe:0",
            "-vn", "-ac", "1", "-ar", String(rate), "-t", String(seconds + 1), "-f", "s16le", "pipe:1",
        ], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"], timeout: 4000 });
        const chunks = [];
        let total = 0;
        child.stdout.on("data", chunk => {
            total += chunk.length;
            if (total > rate * 2 * seconds) child.kill();
            else chunks.push(chunk);
        });
        child.once("error", () => reject(Error("音频解码器不可用")));
        child.stdin.on("error", () => child.kill());
        child.once("close", code => {
            if (code !== 0 || total > rate * 2 * seconds) reject(Error("音频解码失败或超过 60 秒"));
            else resolve(Buffer.concat(chunks));
        });
        child.stdin.end(bytes);
    });
}

async function decodeAudio(dataUrl) {
    if (typeof dataUrl !== "string" || dataUrl.length > 7000000) throw Error("音频格式或大小无效");
    const prefix = /^data:audio\/(mpeg|wav|amr|silk);base64,/.exec(dataUrl);
    if (!prefix) throw Error("仅接受内联 WAV、MP3、AMR、SILK");
    const raw = dataUrl.slice(prefix[0].length);
    const bytes = Buffer.from(raw, "base64");
    const header = bytes.subarray(0, 12).toString("latin1");
    const type = /^\x02?#!SILK_V3/.test(header) ? "silk" : header.startsWith("#!AMR\n") ? "amr"
        : header.startsWith("RIFF") && header.endsWith("WAVE") ? "wav"
        : header.startsWith("ID3") || (bytes[0] === 255 && (bytes[1] & 224) === 224) ? "mpeg" : null;
    if (type !== prefix[1] || bytes.length > 5242880 || bytes.toString("base64") !== raw) throw Error("音频类型或大小无效");
    const pcm = type === "silk" ? await unpackSilk(bytes) : await unpackAudio(bytes, type === "mpeg" ? "mp3" : type);
    if (!pcm.length || pcm.length % 2 || pcm.length > rate * 2 * seconds) throw Error("音频为空或过长");
    const samples = new Float32Array(pcm.length / 2);
    for (let i = 0; i < samples.length; i++) samples[i] = pcm.readInt16LE(i * 2) / 32768;
    return { samples, sampleRate: rate };
}
module.exports = { encodeWav, decodeAudio };
