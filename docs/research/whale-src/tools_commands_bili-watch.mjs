import { HOME } from '../lib/paths.mjs'
import { downloadVideo } from '../lib/video-download.mjs'
import { segmentFrames } from '../lib/video-frames.mjs'
import { watchOptions } from '../lib/watch-options.mjs'
import { guardedFetch as fetch } from '../lib/traffic.mjs'
import { apiGet } from '../lib/bili-api.mjs'
// �� agent ��"��"��Ƶ��ȡֱ�� �� ���� �� ffmpeg ��֡ƴ��һ�žŹ��� �� ���ͼƬ·�����ٽ��� read_image ����
//
// �÷�: node bili-watch.mjs <BV��> [��x�У�Ĭ�� 3x3] [outDir]
//   ��: node bili-watch.mjs BV1iLYm6VET3            �� 3x3 �Ź���
//       node bili-watch.mjs BV1iLYm6VET3 4x4        �� 16 �񣬿��ø�ϸ
//
// ������ffmpeg������˳��� lib/ffmpeg.mjs��$FFMPEG �� PATH �� bin/ �� ~/.dsh/bili-whale/bin �� ������ӳ��
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from '../lib/capture.mjs'
import { requireFfmpeg } from '../lib/ffmpeg.mjs'
import { dshPath } from '../lib/paths.mjs'


let FFMPEG
try { FFMPEG = requireFfmpeg() } catch (e) { console.error(String(e.message)); process.exit(2) }
let parsed
try { parsed = watchOptions(process.argv.slice(2), dshPath('shots','video')) } catch(e) { console.error(e.message); process.exit(2) }
const {bvid,grid,outDir,tile:TILE} = parsed
if (!bvid) { console.error('�÷�: node bili-watch.mjs <BV��> [��x��] [outDir]'); process.exit(2) }
const [cols, rows] = grid.split('x').map(Number)
if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1 || cols * rows > 64) { console.error('���Ӹ�ʽӦ�� 3x3 ����'); process.exit(2) }
const N = cols * rows

const cred = JSON.parse(fs.readFileSync(path.join((HOME), '.bili-ai', 'credentials.json'), 'utf8'))
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const H = { 'user-agent': UA, referer: 'https://www.bilibili.com/', cookie: `SESSDATA=${cred.sessdata}; bili_jct=${cred.bili_jct}; buvid3=${cred.buvid3}` }

const view = await apiGet(`https://api.bilibili.com/x/web-interface/view?bvid=${bvid}`, H)
if (view.code !== 0) { console.error(`view ʧ�� code=${view.code} ${view.message}`); process.exit(3) }
const { title, owner } = { ...view.data, owner: view.data.owner?.name }
const cid = view.data.pages?.[0]?.cid ?? view.data.cid
const duration = Number(view.data.pages?.[0]?.duration ?? view.data.duration)
if (!Number.isFinite(duration) || duration <= 0) { console.error('��Ƶʱ����Ч'); process.exit(3) }
console.log(`����: ${title}`)
console.log(`UP: ${owner}   ʱ��: ${duration}s   cid=${cid}`)

// ����ʵ�⣨2026-10-14����html5 + qn=32 �ᱻѹ�� 360p������ quality=16������С��ȫ������
// �� platform=pc + qn=80 ���õ� 720p������ quality=64������������ͨ mp4 ֱ���������� dash��
const p = await apiGet(`https://api.bilibili.com/x/player/playurl?bvid=${bvid}&cid=${cid}&qn=80&fnval=1&platform=pc&high_quality=1`, H)
const url = p.data?.durl?.[0]?.url
if (!url) { console.error(`û�õ�ֱ����code=${p.code} ${p.message ?? ""}��������Щ��ƵҪ��¼��ֻ�� dash ��`); process.exit(4) }
const QN = { 16: '360P', 32: '480P', 64: '720P', 80: '1080P' }
console.log(`ʵ�ʻ���: ${QN[p.data.quality] ?? p.data.quality}`)

fs.mkdirSync(outDir, { recursive: true })
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const mp4 = path.join(outDir, `${bvid}-${stamp}.mp4`)
const sheet = path.join(outDir, `${bvid}-${stamp}-${cols}x${rows}.jpg`)

const tmp = path.join(outDir, '.frames-' + stamp)
fs.mkdirSync(tmp, {recursive:true})
const uniform = Array.from({length:N}, (_, i) => ((i + 0.5) * duration) / N)
let times = uniform
let segmented = false
if (!parsed.fullDownload) {
  try {
    await segmentFrames({ffmpeg:FFMPEG,url,times:uniform,directory:tmp,duration,uniform:process.argv.includes('--uniform')})
    segmented = true
    console.log('ȡ֡��ʽ: �ֶ�ֱȡ�����ǵ�һ�� P �� ' + N + ' ��ʱ��λ��')
  } catch {
    console.log('�ֶγ�֡δ��ɣ������������غ��֡')
  }
}
if (!segmented) {
  try {
    const result = await downloadVideo(p.data.durl[0], mp4, {headers:{'user-agent':UA,referer:'https://www.bilibili.com/'}})
    console.log('������: ' + mp4 + ' (' + (result.size / 1024 / 1024).toFixed(2) + ' MB)')
  } catch(error) {
    fs.rmSync(tmp,{recursive:true,force:true})
    console.error(error.message); process.exit(5)
  }

  // ���� ȡ֡��ʽ������"����仯��"���������˻صȼ����2026-10-14 �ο� K3 ��������
  // ����仯�� ffmpeg �� scene ����������������һ�Σ��� pts_time ץ�������ٴ��о����� N ����
  // �ô����ȼ����©��"ֻ����һ����Ĺؼ�����"������仯����Ȼ���ڳ����л�����
  function sceneTimes(file, th) {
    try {
      const out = execFileSync(FFMPEG, ['-hide_banner', '-i', file, '-vf',
        `select='gt(scene,${th})',metadata=print:file=-`, '-an', '-f', 'null', '-'],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 16 * 1024 * 1024, timeout: 600_000 })
      const ts = [...out.matchAll(/pts_time:([0-9.]+)/g)].map((m) => Number(m[1]))
      return [...new Set(ts)].filter((t) => t > 0.2)
    } catch { return [] }
  }
  const fmt = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`
  const pickEvenly = (list, n) =>
    n <= 1 ? [list[0]] : Array.from({ length: n }, (_, i) => list[Math.round((i * (list.length - 1)) / (n - 1))])

  let how = `�ȼ����ÿ ${(duration / N).toFixed(1)} ��һ֡��`
  if (!process.argv.includes('--uniform')) {
    // ��ֵ���ݣ�¼��/�����໭��仯ƽ����0.3 ��ֻ������� �� �𼶷ſ�
    let st = [], used = 0.3
    for (const th of [0.3, 0.15, 0.08]) { used = th; st = sceneTimes(mp4, th); if (st.length >= N) break }

    if (st.length > 0) {
      // �ؼ���ƣ�2026-10-14 �ȹ����βŶ�����
      //   �� ֻ��"�仯���������"����¡���ת��ȫ���ڿ�ͷ���ж� 50 ��һ֡û�У�������ֱ�Ӷ�
      //   �� ֻ���ȼ����©��"ֻ��һ����Ĺؼ�����"
      //   ? ��**�ȼ�����Ǽܱ�֤����**���ٰ�ÿ֡**������ �����������ı仯��**���������ͱ��ֵȼ����
      const half = duration / N / 2
      let snapped = 0
      times = uniform.map((u) => {
        const near = st.filter((s) => Math.abs(s - u) <= half)
        if (!near.length) return u
        snapped += 1
        return near.reduce((b, s) => (Math.abs(s - u) < Math.abs(b - u) ? s : b), near[0])
      })
      how = `�ȼ���Ǽܣ������ǣ�+ ��������仯�㣨��ֵ ${used} ��� ${st.length} ����${snapped}/${N} ֡�����˱仯�㣩`
    } else {
      how = `���ȼ������ֵ 0.08 Ҳδ����仯 �� ÿ ${(duration / N).toFixed(1)} ��һ֡��`
    }
  }
  console.log(`ȡ֡��ʽ: ${how}`)
  console.log(`ʱ���  : ${times.map((t, i) => `${i + 1}=${fmt(t)}`).join('  ')}`)

}

// ��֡��ÿ��ʱ������һ��ԭʼ�ֱ��ʣ���ƴͼ�������� SHEET �� SUBS �ɾ��ع���ͬһ��֡
try {
  if (!segmented) times.forEach((t, i) => {
    execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-ss', t.toFixed(2), '-i', mp4,
      '-frames:v', '1', '-pix_fmt', 'yuvj420p', '-q:v', '2', path.join(tmp, `f${String(i).padStart(2, '0')}.jpg`)], { stdio: 'inherit' })
  })
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-i', path.join(tmp, 'f%02d.jpg'), '-vf',
    `scale=${TILE}:-1,format=yuvj420p,tile=${cols}x${rows}`, '-frames:v', '1', sheet], { stdio: 'inherit' })
  if (!fs.existsSync(sheet)) throw new Error('�Ź���û����')
  console.log(`\nSHEET: ${sheet}`)
} catch (e) {
  fs.rmSync(tmp,{recursive:true,force:true}); console.error('ffmpeg ��֡ʧ�ܣ�' + e.message); process.exit(6)
}

// ��Ļ���棺�õ����桢ֻ���ײ���Ļ���ٷŴ�����ƴ N ����
// ���ݣ�2026-10-14 ʵ�⣩������"������"��Ƶ��Ļ����ȫ����Ϣ����ȫ�����Ź�������Ļѹ����
// ͬ��Ԥ����ֻ����Ļ����9 ����Ļ��ȫ�����塣�õ���ͬһ��֡��
const subs = path.join(outDir, `${bvid}-${stamp}-subs.jpg`)
try {
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-i', path.join(tmp, 'f%02d.jpg'), '-vf',
    `crop=iw:ih*0.17:0:ih*0.83,scale=1280:-1,format=yuvj420p,tile=1x${N}`, '-frames:v', '1', subs], { stdio: 'inherit' })
  if (fs.existsSync(subs)) console.log(`SUBS:  ${subs}\n��ͬһ��֡�ĵײ���Ļ�������� ${N} ����`)
} catch {
  console.log('����Ļ��������ʧ�ܣ����ԡ�����Ӱ�� SHEET��')
}
fs.rmSync(tmp, { recursive: true, force: true })
if (!segmented) console.log(`��ԭƬ����: ${mp4}���������س鲻���������ء��� --uniform ��ǿ�Ƶȼ����`)
console.log('����ʾ��������Ƶ���йٷ���Ļ������ `node bili.mjs subtitles <BV>` ��ʡҲ��׼����' +
  '��֡�Ǹ�"��Ļû�ٷ��졢��Ҫ������/����"������õģ�')

