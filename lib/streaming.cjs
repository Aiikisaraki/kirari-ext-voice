'use strict';
// 流式 TTS 的句子切分与状态机（纯逻辑，synth 由外部注入，便于单测）。
// 宿主把模型流式产出的文本片段不断送进来：凑够一个完整句子就立刻合成并返回音频块；
// final=true 时把剩余文本也合成完并清理该流。

const MAX_BUFFER = 4000;

function splitReady(buffer, force) {
    const parts = [];
    let rest = String(buffer || '');
    const re = /[。！？!?；;\n]+/g;
    let last = 0;
    let match;
    while ((match = re.exec(rest))) {
        const end = match.index + match[0].length;
        const text = rest.slice(last, end).trim();
        if (text) parts.push(text);
        last = end;
    }
    rest = rest.slice(last);
    if (force) {
        if (rest.trim()) parts.push(rest.trim());
        rest = '';
    } else if (rest.length > MAX_BUFFER) {
        // 长时间没有标点：按长度切块，避免缓冲无限增长。
        parts.push(rest.slice(0, MAX_BUFFER));
        rest = rest.slice(MAX_BUFFER);
    }
    return { parts, rest };
}

function createStreamManager(synth, opts = {}) {
    if (typeof synth !== 'function') throw new Error('stream manager requires synth function');
    const maxStreams = Number(opts.maxStreams) > 0 ? Number(opts.maxStreams) : 32;
    const streams = new Map();
    let counter = 0;

    async function push(req = {}) {
        let streamId = String(req.streamId || '').trim().slice(0, 120);
        if (!streamId) {
            if (streams.size >= maxStreams) throw new Error('同时进行的语音流过多');
            do { streamId = 'tts-' + Date.now().toString(36) + '-' + (++counter); } while (streams.has(streamId));
        }
        let st = streams.get(streamId);
        if (!st) {
            if (streams.size >= maxStreams) throw new Error('同时进行的语音流过多');
            st = {
                buffer: '', seq: 0, texts: [], durationMs: 0,
                voiceId: req.voiceId, speed: req.speed, format: req.format || 'wav',
            };
            streams.set(streamId, st);
        }
        if (typeof req.text === 'string' && req.text) st.buffer += req.text;
        const final = req.final === true;
        const { parts, rest } = splitReady(st.buffer, final);
        st.buffer = rest;
        const chunks = [];
        for (let i = 0; i < parts.length; i++) {
            const text = parts[i];
            let audio;
            try {
                audio = await synth(text, { voiceId: st.voiceId, speed: st.speed, format: st.format });
            } catch (e) {
                // 失败的这一段以及尚未合成的句子放回缓冲，不丢文本。
                st.buffer = [text, ...parts.slice(i + 1), st.buffer].join('');
                const error = e instanceof Error ? e : new Error(String(e));
                error.streamId = streamId;
                throw error;
            }
            if (!audio || !audio.dataUrl) continue;
            const durationMs = Number(audio.durationMs) || 0;
            st.durationMs += durationMs;
            st.texts.push(text);
            chunks.push({
                seq: ++st.seq, text,
                dataUrl: audio.dataUrl,
                format: audio.format || st.format,
                durationMs,
                ...(Number.isFinite(audio.sampleRate) ? { sampleRate: audio.sampleRate } : {}),
            });
        }
        const result = { streamId, chunks, complete: final, durationMs: st.durationMs, buffered: st.buffer.length };
        if (final) streams.delete(streamId);
        return result;
    }

    function cancel(streamId) {
        return streams.delete(String(streamId || ''));
    }

    function active() {
        return streams.size;
    }

    return { push, cancel, active };
}

module.exports = { splitReady, createStreamManager, MAX_BUFFER };
