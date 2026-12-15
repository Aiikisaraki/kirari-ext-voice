'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { splitReady, createStreamManager } = require('../lib/streaming.cjs');

const chunkAudio = (text) => ({
    dataUrl: 'data:audio/wav;base64,UklGRg==',
    format: 'wav',
    sampleRate: 22050,
    durationMs: text.length * 10,
});

test('splitReady 按句切分并保留未完成尾巴', () => {
    assert.deepEqual(splitReady('你好。今天', false), { parts: ['你好。'], rest: '今天' });
    assert.deepEqual(splitReady('好！', true), { parts: ['好！'], rest: '' });
    assert.deepEqual(splitReady('没有标点', true), { parts: ['没有标点'], rest: '' });
    assert.deepEqual(splitReady('第一句；第二句\n第三', false), { parts: ['第一句；', '第二句'], rest: '第三' });
    assert.deepEqual(splitReady('', false), { parts: [], rest: '' });
});

test('streamChunk 按句增量返回，final 收尾并清理流', async () => {
    const seen = [];
    const manager = createStreamManager(async (text, opts) => { seen.push([text, opts]); return chunkAudio(text); });
    const first = await manager.push({ text: '你好。今天', voiceId: 'v1', speed: 1.2 });
    assert.equal(first.complete, false);
    assert.equal(first.chunks.length, 1);
    assert.equal(first.chunks[0].text, '你好。');
    assert.equal(first.chunks[0].seq, 1);
    assert.equal(first.chunks[0].sampleRate, 22050);
    assert.equal(first.buffered, 2);
    assert.deepEqual(first.chunks[0].dataUrl, chunkAudio('x').dataUrl);
    const second = await manager.push({ streamId: first.streamId, text: '天气不错！', final: true });
    assert.equal(second.complete, true);
    assert.deepEqual(second.chunks.map(c => c.text), ['今天天气不错！']);
    assert.equal(second.chunks[0].seq, 2);
    assert.equal(second.chunks[0].durationMs, 70);
    assert.equal(second.durationMs, 30 + 70);
    assert.equal(manager.active(), 0);
    assert.deepEqual(seen.map(item => item[0]), ['你好。', '今天天气不错！']);
});

test('不同流互不串话，cancel 清理状态', async () => {
    const manager = createStreamManager(async (text) => chunkAudio(text));
    const a = await manager.push({ text: 'A。' });
    const b = await manager.push({ text: 'B。' });
    assert.notEqual(a.streamId, b.streamId);
    await manager.push({ streamId: a.streamId, final: true });
    assert.equal(manager.active(), 1);
    assert.equal(manager.cancel(b.streamId), true);
    assert.equal(manager.active(), 0);
    assert.equal(manager.cancel(b.streamId), false);
});

test('合成失败时保留未完成的文本，重试不丢内容', async () => {
    let fail = true;
    const manager = createStreamManager(async (text) => {
        if (fail) throw new Error('synthesize failed');
        return chunkAudio(text);
    });
    const first = await manager.push({ text: '第一句。第二' }).catch(e => e);
    assert.match(first.message, /synthesize failed/);
    assert.ok(first.streamId);
    assert.equal(manager.active(), 1);
    fail = false;
    const retry = await manager.push({ streamId: first.streamId, text: '句。', final: true });
    assert.deepEqual(retry.chunks.map(c => c.text), ['第一句。', '第二句。']);
    assert.equal(manager.active(), 0);
});

test('流数量上限与无合成器保护', async () => {
    const manager = createStreamManager(async (text) => chunkAudio(text), { maxStreams: 1 });
    const first = await manager.push({ text: 'x' });
    await assert.rejects(() => manager.push({ text: 'y' }), /过多/);
    await manager.push({ streamId: first.streamId, final: true });
    assert.throws(() => createStreamManager(null), /requires synth/);
});
