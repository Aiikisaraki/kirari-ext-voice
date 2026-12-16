"use strict";

// VITS voices can output 22050 Hz, which SILK does not accept directly.
async function encodeSilk(samples, rate) {
    if (!samples?.length || !Number.isFinite(rate) || rate < 8000 || rate > 48000)
        throw new Error("无效的语音采样");
    const sampleRate = 24000;
    const count = Math.ceil(samples.length * sampleRate / rate);
    const pcm = Buffer.alloc(Math.ceil(count / 480) * 480 * 2);
    for (let i = 0; i < count; i++) {
        const pos = i * rate / sampleRate;
        const j = Math.floor(pos);
        const a = samples[j], b = samples[j + 1] ?? a;
        const value = a + (b - a) * (pos - j);
        pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, value)) * 32767), i * 2);
    }
    const { encode } = require("silk-wasm");
    const result = await encode(pcm, sampleRate);
    const bytes = Buffer.from(result.data);
    if (bytes.length <= 10 || !/^\x02?#!SILK_V3/.test(bytes.subarray(0, 10).toString("latin1")))
        throw new Error("SILK 编码失败");
    return { dataUrl: "data:audio/silk;base64," + bytes.toString("base64"),
        format: "silk", sampleRate, durationMs: result.duration };
}
module.exports = { encodeSilk };
