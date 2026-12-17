const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const id = require('../manifest.json').id;
function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice test-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  return dir;
}
function run(args, env = {}, input = '') {
  return spawnSync(process.execPath, args, {cwd: root, input, encoding:'utf8', timeout:15000, env:{...process.env, ...env}});
}
test('空音色库支持握手，合成自测明确失败', t => {
  const dir = tmp(t);
  fs.cpSync(path.join(root,'bin'), path.join(dir,'bin'), {recursive:true});
  fs.cpSync(path.join(root,'lib'), path.join(dir,'lib'), {recursive:true});
  const env = {KIRARI_TEST_PACK:dir};
  const probe = run(['scripts/selftest.mjs','--runtime-only'], env);
  assert.equal(probe.status, 0, probe.stderr);
  assert.match(probe.stdout, /尚无可用音色/);
  const full = run(['scripts/selftest.mjs'], env);
  assert.equal(full.status, 1);
  assert.match(full.stderr, /缺少可用音色库/);
});
test('本机安装携带清单，升级保留自备音色', {skip: !fs.existsSync(path.join(root,'node_modules/sherpa-onnx-node/package.json'))}, t => {
  const dir = tmp(t);
  const pack = path.join(dir,'extensions',id);
  const args = ['scripts/install.mjs','--target',dir];
  const first = run(args);
  assert.equal(first.status, 0, first.stderr);
  assert.ok(fs.existsSync(path.join(pack,'voices.catalog.json')));
  assert.match(first.stdout, /尚无可用音色/);
  fs.mkdirSync(path.join(pack,'voices'));
  const file = path.join(pack,'voices','personal.txt');
  fs.writeFileSync(file, 'keep');
  fs.writeFileSync(path.join(pack,'bin','legacy.txt'),'old');
  const update = run(args, {}, 'y\n');
  assert.equal(update.status, 0, update.stderr);
  assert.equal(fs.readFileSync(file,'utf8'),'keep');
  assert.equal(fs.existsSync(path.join(pack,'bin','legacy.txt')),false);
  const rollback = run([...args,'--rollback']);
  assert.equal(rollback.status,0,rollback.stderr);
  assert.equal(fs.readFileSync(path.join(pack,'bin','legacy.txt'),'utf8'),'old');
  assert.equal(fs.readFileSync(file,'utf8'),'keep');
});
test('AISHELL3 枚举 174 音色，实际合成非静音 WAV', {skip: !fs.existsSync(path.join(root,'voices/aishell3/model.onnx'))}, t => {
  const out = path.join(tmp(t),'test.wav');
  const r = run(['scripts/selftest.mjs','你好，绮莉。'], {KIRARI_TEST_PACK:root,KIRARI_TEST_WAV:out,KIRARI_TEST_VOICE:"aishell3:sid:0"});
  assert.equal(r.status,0,r.stderr);
  assert.match(r.stdout,/aishell3:sid:0/);
  assert.equal(fs.readFileSync(path.join(root,'voices/aishell3/speakers.txt'),'utf8').trim().split(/\r?\n/).length,174);
  assert.ok(fs.readFileSync(out).subarray(44).some(x=>x));
});

test('替换入口时发生文件占用，完整还原旧运行文件', t => {
  const home = tmp(t);
  const { updatePack } = require('../scripts/pack-update.cjs');
  const dest = path.join(home,'extensions',id);
  const prepare = stage => {
    fs.mkdirSync(path.join(stage,'bin'));
    fs.writeFileSync(path.join(stage,'bin','server.cjs'),'new');
    fs.copyFileSync(path.join(root,'manifest.json'),path.join(stage,'manifest.json'));
  };
  updatePack(home,id,prepare);
  fs.writeFileSync(path.join(dest,'bin','server.cjs'),'original');
  const rename = fs.renameSync;
  t.mock.method(fs,'renameSync',(from,to) => {
    if (path.basename(path.dirname(from)) === 'stage' && path.basename(from) === 'manifest.json')
      throw Error('file busy');
    return rename(from,to);
  });
  assert.throws(() => updatePack(home,id,prepare), /file busy/);
  assert.equal(fs.readFileSync(path.join(dest,'bin','server.cjs'),'utf8'),'original');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dest,'manifest.json'))).id,id);
});
