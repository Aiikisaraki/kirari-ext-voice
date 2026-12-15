'use strict';
// 音色库目录与下载管理（迁到语音插件内，宿主只保留兼容入口/权限与打开目录）。
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const PACK_DIR = path.resolve(__dirname, '..');
const VOICES_DIR = path.join(PACK_DIR, 'voices');
const CATALOG_FILE = path.join(PACK_DIR, 'voices.catalog.json');
const activeDownloads = new Map();
let lastProgress = '';

function log() { console.error('[voice-libs]', ...arguments); }
function readCatalog() {
    try {
        const raw = JSON.parse(fs.readFileSync(CATALOG_FILE, 'utf8'));
        const libs = Array.isArray(raw?.libs) ? raw.libs : [];
        return libs.filter((l) => l && typeof l.id === 'string' && /^[a-zA-Z0-9._-]+$/.test(l.id)).map((l) => ({
            id: l.id,
            name: String(l.name || l.id),
            sizeBytes: Number(l.sizeBytes) || 0,
            archive: String(l.archive || ''),
            sources: (Array.isArray(l.sources) ? l.sources : []).map((s) => typeof s === 'string' ? s : String(s?.url || '')).filter(Boolean),
            license: String(l.license || ''),
            description: String(l.description || ''),
        }));
    } catch (e) {
        log('读取音色库清单失败：', e.message || e);
        return [];
    }
}

function dirSize(dir) {
    let total = 0;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, entry.name);
        total += entry.isDirectory() ? dirSize(p) : fs.statSync(p).size;
    }
    return total;
}

function scanInstalled() {
    const installed = new Set();
    if (!fs.existsSync(VOICES_DIR)) return installed;
    for (const entry of fs.readdirSync(VOICES_DIR, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name.startsWith('.tmp-')) continue;
        try {
            if (fs.readdirSync(path.join(VOICES_DIR, entry.name)).some((f) => f.endsWith('.onnx'))) installed.add(entry.name);
        } catch { /* 目录刚好被删 */ }
    }
    return installed;
}

function listLibs() {
    const catalog = readCatalog();
    const installed = scanInstalled();
    const out = [];
    for (const lib of catalog) {
        const isInstalled = installed.has(lib.id);
        installed.delete(lib.id);
        out.push({
            ...lib,
            installed: isInstalled,
            ...(isInstalled ? { installedBytes: dirSize(path.join(VOICES_DIR, lib.id)) } : {}),
        });
    }
    for (const id of installed) {
        out.push({
            id, name: id + '（手动放置）', sizeBytes: 0, archive: '', sources: [], license: '',
            description: '本地手动放入的音色库', installed: true, manual: true,
            installedBytes: dirSize(path.join(VOICES_DIR, id)),
        });
    }
    return out;
}

async function downloadLib(libId) {
    const id = String(libId || '');
    if (!/^[a-zA-Z0-9._-]+$/.test(id)) return { ok: false, error: '非法的库 id' };
    if (activeDownloads.has(id)) return { ok: false, error: '这个音色库已经在下载中了' };
    const lib = readCatalog().find((item) => item.id === id);
    if (!lib) return { ok: false, error: '清单里没有这个音色库：' + id };
    const targetDir = path.join(VOICES_DIR, id);
    if (fs.existsSync(targetDir) && fs.readdirSync(targetDir).some((f) => f.endsWith('.onnx'))) {
        return { ok: false, error: '这个音色库已经安装了' };
    }
    fs.mkdirSync(VOICES_DIR, { recursive: true });
    const tmpArchive = path.join(VOICES_DIR, '.tmp-' + id + '-' + Date.now() + '.tar.bz2');
    const active = { cancelled: false };
    activeDownloads.set(id, active);
    lastProgress = '';
    try {
        let ok = false;
        let lastErr = '';
        for (const url of lib.sources) {
            if (active.cancelled) return { ok: false, error: '已取消' };
            try {
                lastProgress = '连接 ' + new URL(url).host + '…';
                const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(20000) });
                if (!res.ok || !res.body) throw new Error('HTTP ' + res.status);
                const total = Number(res.headers.get('content-length') || lib.sizeBytes);
                const chunks = [];
                let downloaded = 0;
                let lastPct = -1;
                const reader = res.body.getReader();
                for (;;) {
                    if (active.cancelled) { await reader.cancel(); return { ok: false, error: '已取消' }; }
                    const { done, value } = await reader.read();
                    if (done) break;
                    chunks.push(Buffer.from(value));
                    downloaded += value.byteLength;
                    if (total > 0) {
                        const pct = Math.floor((downloaded / total) * 100);
                        if (pct !== lastPct) {
                            lastPct = pct;
                            lastProgress = '下载 ' + pct + '%（' + (downloaded / 1024 / 1024).toFixed(1) + 'MB）';
                        }
                    }
                }
                const buf = Buffer.concat(chunks);
                if (buf.length < 1024 * 1024) throw new Error('下载不完整（' + buf.length + ' 字节）');
                if (buf.toString('ascii', 0, 3) !== 'BZh') throw new Error('不是合法的 tar.bz2 文件');
                fs.writeFileSync(tmpArchive, buf);
                ok = true;
                break;
            } catch (e) {
                lastErr = e instanceof Error ? e.message : String(e);
                log('下载源失败：', lastErr);
            }
        }
        if (!ok) return { ok: false, error: '下载失败：' + lastErr };
        lastProgress = '解压中…';
        const tmpExtract = path.join(VOICES_DIR, '.tmp-' + id + '-x');
        fs.rmSync(tmpExtract, { recursive: true, force: true });
        fs.mkdirSync(tmpExtract, { recursive: true });
        const code = await new Promise((resolve) => {
            const ex = spawn('tar', ['-xjf', tmpArchive, '-C', tmpExtract], { windowsHide: true });
            ex.on('close', (c) => resolve(c ?? -1));
            ex.on('error', () => resolve(-1));
        });
        if (code !== 0) {
            fs.rmSync(tmpExtract, { recursive: true, force: true });
            return { ok: false, error: '解压失败（exit ' + code + '）' };
        }
        const inner = fs.readdirSync(tmpExtract, { withFileTypes: true });
        const subDirs = inner.filter((e) => e.isDirectory());
        const sourceDir = subDirs.length === 1 ? path.join(tmpExtract, subDirs[0].name) : tmpExtract;
        if (!fs.readdirSync(sourceDir).some((f) => f.endsWith('.onnx'))) {
            fs.rmSync(tmpExtract, { recursive: true, force: true });
            return { ok: false, error: '解压后没找到 .onnx 模型文件' };
        }
        fs.rmSync(targetDir, { recursive: true, force: true });
        fs.renameSync(sourceDir, targetDir);
        fs.rmSync(tmpExtract, { recursive: true, force: true });
        fs.rmSync(tmpArchive, { force: true });
        lastProgress = '完成';
        return { ok: true };
    } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
    } finally {
        activeDownloads.delete(id);
        try { fs.rmSync(tmpArchive, { force: true }); } catch { /* 已清理 */ }
    }
}

function removeLib(libId) {
    const id = String(libId || '');
    if (!/^[a-zA-Z0-9._-]+$/.test(id)) return { ok: false, error: '非法的库 id' };
    const target = path.join(VOICES_DIR, id);
    if (!fs.existsSync(target)) return { ok: false, error: '这个音色库不存在' };
    fs.rmSync(target, { recursive: true, force: true });
    return { ok: true };
}

function progress() { return lastProgress; }
function cancelDownload(libId) {
    const active = activeDownloads.get(String(libId || ''));
    if (!active) return false;
    active.cancelled = true;
    return true;
}

module.exports = { listLibs, downloadLib, removeLib, progress, cancelDownload, readCatalog, VOICES_DIR };
