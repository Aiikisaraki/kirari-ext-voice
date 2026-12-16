"use strict";

// Estimate internal quiet intervals only. Never infer mood from rate, volume or silence.
function describeVoice({ samples, sampleRate }, text, result) {
    const frame = Math.round(sampleRate * 0.02);
    const levels = [];
    for (let i = 0; i + frame <= samples.length; i += frame) {
        let energy = 0;
        for (let j = i; j < i + frame; j++) energy += samples[j] * samples[j];
        levels.push(Math.sqrt(energy / frame));
    }
    const threshold = Math.max(0.006, Math.max(...levels) * 0.055);
    let start = -1, end = -1, pauses = 0, pauseMs = 0, voiced = 0;
    for (let i = 0; i < levels.length; i++) {
        if (levels[i] < threshold) continue;
        if (start < 0) start = i;
        if (end >= 0 && i - end - 1 >= 20) {
            pauses++;
            pauseMs += (i - end - 1) * 20;
        }
        voiced++;
        end = i;
    }
    const span = (end - start + 1) * 20;
    if (voiced < 25 || span < 1000 || (result && result.event !== "<|Speech|>")) return;
    const cues = { durationMs: levels.length * 20, pauses, pauseMs };
    const chars = text.match(/\p{Script=Han}/gu)?.length || 0;
    if (span >= 2000 && chars >= 5 && chars >= (text.match(/[\p{L}\p{N}]/gu)?.length || 0) * 0.8)
        cues.hanPerSecond = Math.round(chars * 10000 / span) / 10;
    const tag = /^<\|(HAPPY|SAD|ANGRY|FEARFUL|DISGUSTED|SURPRISED|NEUTRAL)\|>$/.exec(result?.emotion);
    if (tag && voiced >= 50 && span >= 1500) cues.emotion = tag[1].toLowerCase();
    return cues;
}
module.exports = { describeVoice };
