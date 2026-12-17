"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { encodeWav, decodeAudio } = require("./audio.cjs");
const { encodeSilk } = require("./silk.cjs");
const root = path.join(__dirname, "..", "models", "sensevoice");
const model = path.join(root, "model.int8.onnx");
const tokens = path.join(root, "tokens.txt");
let options = {};
let recognizer;
let busy = false;
const requests = new Set();

function configure(values = {}) {
    for (const request of requests) request.abort();
    options = { ...values };
    if (options.sttMode && options.sttMode !== "local") recognizer = undefined;
}

function endpoint(kind) {
    try {
        const url = new URL(options[kind + "Endpoint"]);
        if (url.username || url.password || url.hash || url.search) return;
        if (url.protocol === "https:" || (url.protocol === "http:" &&
            ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) return url;
    } catch { /* invalid endpoint */ }
}

function status() {
    const mode = options.sttMode || "local";
    const ready = mode === "local" ? fs.existsSync(model) && fs.existsSync(tokens)
        : mode === "online" && !!endpoint("stt") && !!options.sttModel?.trim();
    return { mode, ready, reason: ready ? "" : mode === "off" ? "主人已关闭语音识别"
        : mode === "local" ? "尚未安装 SenseVoice 识别模型" : "在线识别配置不完整" };
}

async function post(kind, body) {
    const url = endpoint(kind);
    if (!url || !options[kind + "Model"]?.trim()) throw Error("在线语音地址或模型配置无效");
    const headers = {};
    const key = options[kind + "Key"]?.trim();
    if (key) headers.Authorization = "Bearer " + key;
    if (kind === "tts") headers["Content-Type"] = "application/json";
    const controller = new AbortController();
    requests.add(controller);
    const timer = setTimeout(() => controller.abort(), kind === "tts" ? 6500 : 9000);
    try {
        const response = await fetch(url, { method: "POST", redirect: "error", signal: controller.signal, headers, body });
        if (!response.ok || !response.body) throw Error();
        let size = 0;
        const chunks = [];
        for await (const chunk of response.body) {
            size += chunk.length;
            if (size > (kind === "tts" ? 5242880 : 131072)) throw Error();
            chunks.push(chunk);
        }
        return Buffer.concat(chunks);
    } catch { throw Error("在线语音请求失败，请检查服务配置、权限和响应格式"); }
    finally { clearTimeout(timer); requests.delete(controller); controller.abort(); }
}

async function transcribe(input) {
    const state = status();
    if (!state.ready) throw Error(state.reason);
    if (busy) throw Error("正在处理另一段语音");
    const snapshot = options;
    busy = true;
    try {
        const audio = await decodeAudio(input?.dataUrl);
        if (snapshot !== options) throw Error("语音设置已变更");
        let text, result;
        if (state.mode === "online") {
            const form = new FormData();
            form.append("model", options.sttModel);
            form.append("file", new Blob([encodeWav(audio.samples, audio.sampleRate)], { type: "audio/wav" }), "speech.wav");
            const bytes = await post("stt", form);
            try { text = JSON.parse(bytes.toString("utf8")).text; }
            catch { throw Error("识别服务未返回有效 JSON"); }
        } else {
            const { OfflineRecognizer } = require("sherpa-onnx-node");
            recognizer ??= new OfflineRecognizer({
                featConfig: { sampleRate: 16000, featureDim: 80 },
                modelConfig: { tokens, numThreads: 2, provider: "cpu", debug: 0,
                    senseVoice: { model, language: "auto", useInverseTextNormalization: 1 } },
            });
            const stream = recognizer.createStream();
            stream.acceptWaveform(audio);
            result = await recognizer.decodeAsync(stream);
            text = result.text;
        }
        if (snapshot !== options || typeof text !== "string" || !text.trim()) throw Error("未识别到有效语音");
        const cues = options.voiceCues === false ? undefined : require("./prosody.cjs").describeVoice(audio, text, result);
        return { text: text.trim(), ...(cues ? { cues } : {}) };
    } finally { busy = false; }
}

async function synthesize(input, format, speed) {
    if (!options.onlineVoice?.trim()) throw Error("请设置在线合成音色");
    const bytes = await post("tts", JSON.stringify({ model: options.ttsModel, voice: options.onlineVoice,
        input, response_format: "wav", ...([0.92, 1.06].includes(speed) ? { speed } : {}) }));
    const { samples, sampleRate } = await decodeAudio("data:audio/wav;base64," + bytes.toString("base64"));
    if (format === "silk") return encodeSilk(samples, sampleRate);
    return { dataUrl: "data:audio/wav;base64," + encodeWav(samples, sampleRate).toString("base64"),
        format: "wav", sampleRate, durationMs: Math.round(samples.length / 16) };
}

function health(serviceId, hasVoice) {
    if (serviceId === "speech.stt") {
        const { mode, ready } = status();
        if (mode === "off") return "disabled";
        if (mode === "online") return ready ? "online" : "incomplete";
        if (!ready) return "missing";
    } else if (options.ttsMode === "online") {
        return endpoint("tts") && options.ttsModel?.trim() && options.onlineVoice?.trim() ? "online" : "incomplete";
    } else if (!hasVoice()) return "missing";
    try { require.resolve("sherpa-onnx-node"); } catch { return "dependency"; }
    return "local";
}

module.exports = { health, configure, transcribe, status, synthesize,
    onlineTts: () => options.ttsMode === "online", defaultVoice: () => options.localVoice };
