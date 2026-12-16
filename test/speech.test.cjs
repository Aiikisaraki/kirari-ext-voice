"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { spawnSync } = require("node:child_process");
const { encodeSilk } = require("../lib/silk.cjs");
const { encodeWav, decodeAudio } = require("../lib/audio.cjs");
const speech = require("../lib/speech.cjs");
const samples = Float32Array.from({ length: 16000 }, (_, i) => Math.sin(i / 8) * 0.25);
const wav = encodeWav(samples, 16000);
const url = (type, bytes) => "data:audio/" + type + ";base64," + bytes.toString("base64");

test("WAV / MP3 / SILK / AMR-NB decode to 16 kHz mono with size and header checks", async () => {
    const mp3 = spawnSync(require("@ffmpeg-installer/ffmpeg").path,
        ["-loglevel", "error", "-i", "pipe:0", "-f", "mp3", "pipe:1"], { input: wav });
    assert.equal(mp3.status, 0);
    const silk = await encodeSilk(samples, 16000);
    for (const data of [url("wav", wav), url("mpeg", mp3.stdout), silk.dataUrl]) {
        const audio = await decodeAudio(data);
        assert.equal(audio.sampleRate, 16000);
        assert.ok(audio.samples.length >= 15000 && audio.samples.some(v => Math.abs(v) > 0.01));
    }
    const frame = Buffer.alloc(32);
    frame[0] = 0x3c;
    const amr = Buffer.concat([Buffer.from("#!AMR\n"), ...Array(50).fill(frame)]);
    assert.equal((await decodeAudio(url("amr", amr))).samples.length, 16000);
    for (const data of ["file:///other", url("silk", wav), url("wav", Buffer.alloc(5242881)),
        url("silk", Buffer.from("#!SILK_V3\x01"))]) await assert.rejects(decodeAudio(data));
});

test("online speech keeps keys and models separate, sends WAV, supports SILK replies and no fallback", async t => {
    const seen = [];
    const server = http.createServer(async (req, res) => {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        seen.push([req.url, req.headers.authorization, Buffer.concat(chunks)]);
        if (req.url === "/stt") res.end(JSON.stringify({ text: "听到了" }));
        else if (req.url === "/tts") res.end(wav);
        else { res.writeHead(302, { Location: "/stt" }); res.end(); }
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    t.after(() => { speech.configure(); server.close(); server.closeAllConnections(); });
    const base = "http://127.0.0.1:" + server.address().port;
    const settings = { sttMode: "online", sttEndpoint: base + "/stt", sttModel: "listen", sttKey: "a",
        ttsMode: "online", ttsEndpoint: base + "/tts", ttsModel: "speak", ttsKey: "b", onlineVoice: "demo" };
    speech.configure(settings);
    const input = await encodeSilk(samples, 16000);
    const transcript = await speech.transcribe(input);
    assert.equal(transcript.text, "听到了");
    assert.equal(transcript.cues?.emotion, undefined);
    const audio = await speech.synthesize("你好", "silk");
    assert.equal(audio.format, "silk");
    assert.deepEqual(seen.map(r => r.slice(0, 2)), [["/stt", "Bearer a"], ["/tts", "Bearer b"]]);
    assert.ok(seen[0][2].includes("RIFF") && seen[0][2].includes("listen"));
    assert.deepEqual(JSON.parse(seen[1][2]), { input: "你好", model: "speak", voice: "demo", response_format: "wav" });
    speech.configure({ ...settings, voiceCues: false });
    assert.deepEqual(await speech.transcribe(input), { text: "听到了" });
    await speech.synthesize("晚安", "wav", 0.92);
    assert.equal(JSON.parse(seen[3][2]).speed, 0.92);
    speech.configure({ ...settings, sttEndpoint: base + "/redirect" });
    await assert.rejects(speech.transcribe(input));
    speech.configure({ ...settings, sttMode: "off" });
    await assert.rejects(speech.transcribe(input), /关闭/);
    assert.equal(seen.length, 5);
    speech.configure({ sttMode: "online", sttEndpoint: "http://example.org", sttModel: "a" });
    assert.equal(speech.status().ready, false);
});

test("sidecar recognizes settings on hello and reload", () => {
    const request = (method, params, id) => JSON.stringify({ jsonrpc: "2.0", id, method, params });
    const status = id => request("service.call", { serviceId: "speech.stt", method: "status" }, id);
    const input = [request("host.hello", { settings: { "voice.options": { sttMode: "off" } } }, 1),
        status(2), request("settings.changed", { settingsId: "voice.options", values: { sttMode: "online" } }), status(3),
        request("host.dispose", {}, 4), ""].join("\n");
    const run = spawnSync(process.execPath, ["bin/server.cjs"], { input, encoding: "utf8", timeout: 5000 });
    const replies = run.stdout.trim().split("\n").map(x => JSON.parse(x).result);
    assert.equal(replies[1].mode, "off");
    assert.equal(replies[2].mode, "online");
    assert.equal(replies[2].ready, false);
});

test("语气标签仅取自语音模型，忽略首尾静音与非语音事件", () => {
    const { describeVoice } = require("../lib/prosody.cjs");
    const audio = { sampleRate: 16000, samples: new Float32Array(64000) };
    audio.samples.fill(0.2, 8000, 24000);
    audio.samples.fill(0.2, 32000, 56000);
    const text = "今天天气很好";
    const model = { event: "<|Speech|>", emotion: "<|HAPPY|>" };
    assert.deepEqual(describeVoice(audio, text, model), {
        durationMs: 4000, pauses: 1, pauseMs: 500, hanPerSecond: 2, emotion: "happy",
    });
    assert.equal(describeVoice(audio, text, { ...model, event: "<|Music|>" }), undefined);
    assert.equal(describeVoice(audio, "hello", undefined).hanPerSecond, undefined);
    assert.equal(describeVoice(audio, text, { ...model, emotion: "unknown" }).emotion, undefined);
    audio.samples.fill(0);
    assert.equal(describeVoice(audio, text, model), undefined);
});
