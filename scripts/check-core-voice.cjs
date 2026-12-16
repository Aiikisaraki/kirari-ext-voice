"use strict";
// Run against a sibling Core checkout, without starting a bot or making network requests.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { ExtensionProcess, parseManifest } = require("../../kirari-core/src/extensions/host");
const { inbox, oneBotParts, qqParts } = require("../../kirari-core/src/bot/incomingMedia");
const { ReplyPlan, synthesizeReply } = require("../../kirari-core/src/bot/replyPlan");
const dir = path.resolve(__dirname, "..");
const proc = new ExtensionProcess({ dir, manifest: parseManifest(require("../manifest.json")) }, console, dir);
const stt = {
    status: () => proc.callService("speech.stt", "status", { args: [] }),
    transcribe: input => proc.callService("speech.stt", "transcribe", { args: [input] }),
};
const tts = { synthesize: input => proc.callService("speech.tts", "synthesize", { args: [input] }) };

async function run() {
    const state = await stt.status();
    assert.ok(state.ready && state.mode === "local", "需要本机 SenseVoice 模型");
    const file = fs.readFileSync(process.argv[2]);
    const parts = oneBotParts([{ type: "record", data: { file: "sample.amr" } }],
        async () => ({ base64: file.toString("base64") }));
    async function read(protocol, parts) {
        const plan = new ReplyPlan({ protocol, inbox: inbox(parts, () => true, stt), group: false, voice: true, quote: false });
        const [item] = JSON.parse(await plan.execute({ action: "inspect" })).incoming;
        assert.equal(item.recognition, "local");
        const result = await plan.execute({ action: "read", inputId: item.id });
        assert.ok(!result.startsWith("error"), result);
        const { text, cues } = JSON.parse(result);
        assert.ok(text?.trim());
        console.log(protocol, text, cues);
        plan.attachment();
        return text;
    }
    const text = await read("onebot", parts);
    const response = new ReplyPlan({ protocol: "qqofficial", group: false, quote: false, voice: true });
    let audio;
    for (const expression of ["gentle", "natural", "lively"]) {
        const decision = response.run({ action: "select", format: "voice", expression });
        assert.ok(!decision.startsWith("error"));
        const sample = await synthesizeReply(tts, text.slice(0, 25), "silk", response.speed);
        assert.ok(sample);
        console.log(expression, response.speed, sample.durationMs);
        if (expression === "natural") audio = sample;
    }
    assert.ok(audio?.dataUrl);
    await read("qqofficial", qqParts([{ content_type: "audio/silk", url: audio.dataUrl }]).parts);
}
run().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => proc.stop());
