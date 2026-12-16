"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { encodeSilk } = require("../lib/silk.cjs");
const { decode } = require("silk-wasm");

test("22050 Hz PCM resamples to playable SILK", async () => {
    const samples = Float32Array.from({ length: 22050 }, (_, i) => Math.sin(i / 8) * 0.3);
    const audio = await encodeSilk(samples, 22050);
    assert.match(audio.dataUrl, /^data:audio\/silk;base64,/);
    const bytes = Buffer.from(audio.dataUrl.split(",")[1], "base64");
    const result = await decode(bytes, 24000);
    assert.ok(result.data.some(v => v !== 0));
    assert.ok(Math.abs(audio.durationMs - 1000) <= 60);
    await assert.rejects(encodeSilk(samples, 0));
});
