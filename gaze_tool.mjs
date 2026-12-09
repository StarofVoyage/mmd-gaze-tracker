/**
 * MMD Gaze Tracker — 让 MMD 模型的眼睛看向摄像机
 *
 * 用法:
 *   node gaze_tool_bundle.mjs --pmx 模型.pmx --vmd 舞蹈.vmd --out 输出.vmd
 *        [--eye auto|both|left|right]   眼睛骨骼模式（默认 auto）
 *        [--cam 0,13,-50] [--dist -36] [--rot 0,0,0]   静态镜头
 *        [--cam-vmd 镜头.vmd]           动态镜头（优先）
 *        [--start 0] [--end 2691]       帧范围
 *        [--limit 30]                   X/Y 最大角度
 *        [--damp on|off] [--damp-speed 90] [--damp-thresh 30]
 *        [--damp-win 10] [--damp-factor 0.1]
 */
import fs from 'node:fs';
import path from 'node:path';
import * as BABYLON from '@babylonjs/core';
import { RegisterPmxLoader } from 'babylon-mmd';
import * as MMDNS from 'mmd-parser';

const MMD = MMDNS.Parser ? MMDNS : MMDNS.default;

// ---------------- 参数 ----------------
const argv = process.argv.slice(2);
const arg = (name, def) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : def;
};

const PMX = arg('pmx', '');
const VMD = arg('vmd', '');
const OUT = arg('out', 'eyes_gaze.vmd');
const CAM_VMD = arg('cam-vmd', null);
const CAM_STATIC = arg('cam', '0,13,-50');
const CAM_DIST = Number(arg('dist', -36));
const CAM_ROT = arg('rot', '0,0,0').split(',').map(Number);
const EYE_MODE = arg('eye', 'auto');
const START = Number(arg('start', 0));
const END = Number(arg('end', 2691));
const LIMIT = Number(arg('limit', 30)) * Math.PI / 180;
const USE_DAMP = arg('damp', 'on') !== 'off';
const DAMP_SPEED = Number(arg('damp-speed', 90));
const DAMP_WIN = Number(arg('damp-win', 10));
const DAMP_THRESH = Number(arg('damp-thresh', 30)) * Math.PI / 180;
const DAMP_FACTOR = Number(arg('damp-factor', 0.1));

if (!PMX || !VMD) {
  console.error('必须提供 --pmx 和 --vmd');
  process.exit(1);
}

const ROOT = path.dirname(PMX).replace(/\\/g, '/') + '/';

// ---------------- XHR 桩（让 Babylon 能读本地文件）----------------
class LocalXHR extends EventTarget {
  constructor() { super(); this.readyState = 0; this.status = 0; this.responseType = ''; this.response = null; }
  open(m, u) { this._url = u; this.readyState = 1; }
  setRequestHeader() {} getResponseHeader() { return null; } getAllResponseHeaders() { return ''; } overrideMimeType() {} abort() {}
  send() {
    setTimeout(() => {
      try {
        let f = this._url;
        if (f.startsWith('data:')) {
          const b = Buffer.from(f.slice(f.indexOf(',') + 1), 'base64');
          this.response = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
        } else {
          if (!path.isAbsolute(f)) f = path.join(ROOT, f);
          f = f.split('?')[0].replace(/\//g, '\\');
          const b = fs.readFileSync(f);
          this.response = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
        }
        this.status = 200; this.readyState = 4;
        this.dispatchEvent(new Event('readystatechange'));
        this.dispatchEvent(new Event('load'));
      } catch {
        this.status = 404; this.readyState = 4;
        this.dispatchEvent(new Event('readystatechange'));
      }
    }, 0);
  }
}
globalThis.XMLHttpRequest = LocalXHR;

// ---------------- 加载模型 ----------------
const engine = new BABYLON.NullEngine({ renderWidth: 64, renderHeight: 64, textureSize: 256 });
const scene = new BABYLON.Scene(engine);
scene.activeCamera = new BABYLON.FreeCamera('cam', new BABYLON.Vector3(0, 0, 100), scene);
RegisterPmxLoader();

const pmxBuf = fs.readFileSync(PMX);
const dataUrl = 'data:application/octet-stream;base64,' + pmxBuf.toString('base64');
const loaded = await BABYLON.SceneLoader.ImportMeshAsync('', ROOT, dataUrl, scene, undefined, '.pmx');
const mesh = loaded.meshes.find(m => m.skeleton && m.skeleton.bones.length > 10);
if (!mesh) { console.error('导入失败：找不到骨骼网格'); process.exit(1); }
const bones = mesh.skeleton.bones;
const names = bones.map(b => b.name);
const restP = bones.map(b => b.position.clone());

const iHead = names.indexOf('頭');
if (iHead < 0) { console.error('模型没有「頭」骨骼'); process.exit(1); }

// ---------------- 眼睛骨骼选择 ----------------
const iBoth = names.indexOf('両目');
const iLeft = names.indexOf('左目');
const iRight = names.indexOf('右目');
let eyeIdx = [];
switch (EYE_MODE) {
  case 'left':
    if (iLeft < 0) { console.error('模型没有「左目」骨骼'); process.exit(1); }
    eyeIdx = [iLeft]; break;
  case 'right':
    if (iRight < 0) { console.error('模型没有「右目」骨骼'); process.exit(1); }
    eyeIdx = [iRight]; break;
  case 'both':
    if (iBoth < 0) { console.error('模型没有「両目」骨骼，请用 --eye left 或 --eye right'); process.exit(1); }
    eyeIdx = [iBoth]; break;
  default: // auto
    if (iBoth >= 0) eyeIdx = [iBoth];
    else if (iLeft >= 0 && iRight >= 0) eyeIdx = [iLeft, iRight];
    else if (iLeft >= 0) eyeIdx = [iLeft];
    else if (iRight >= 0) eyeIdx = [iRight];
    else { console.error('模型没有任何眼睛骨骼（両目/左目/右目）'); process.exit(1); }
}
const eyeNames = eyeIdx.map(i => names[i]);
console.log('模型骨骼:', bones.length);
console.log('眼睛模式:', EYE_MODE, '→ 使用:', eyeNames.join(' + '));

// ---------------- 舞蹈 ----------------
const parser = new MMD.Parser();
const vb = fs.readFileSync(VMD);
const vmd = parser.parseVmd(vb.buffer.slice(vb.byteOffset, vb.byteOffset + vb.byteLength), true);
const byBone = new Map();
for (const m of vmd.motions) {
  if (!byBone.has(m.boneName)) byBone.set(m.boneName, new Map());
  byBone.get(m.boneName).set(m.frameNum, m);
}
console.log('舞蹈骨骼种类:', byBone.size);

// ---------------- 镜头 ----------------
function readCameraVmd(file) {
  const b = fs.readFileSync(file);
  let p = 50;
  const nb = b.readUInt32LE(p); p += 4;
  p += nb * 111;
  const nm = b.readUInt32LE(p); p += 4;
  p += nm * 23;
  const nc = b.readUInt32LE(p); p += 4;
  const keys = [];
  for (let i = 0; i < nc; i++) {
    const frame = b.readUInt32LE(p); p += 4;
    const dist = b.readFloatLE(p); p += 4;
    const pos = [b.readFloatLE(p), b.readFloatLE(p + 4), b.readFloatLE(p + 8)]; p += 12;
    const rot = [b.readFloatLE(p), b.readFloatLE(p + 4), b.readFloatLE(p + 8)]; p += 12;
    const interp = b.subarray(p, p + 24); // X, Y, Z, 旋转, 距离, FOV 各 4 字节
    p += 24 + 4 + 1;
    keys.push({ frame, dist, pos, rot, interp });
  }
  keys.sort((a, b2) => a.frame - b2.frame);
  return keys;
}

let camKeys;
if (CAM_VMD) {
  camKeys = readCameraVmd(CAM_VMD);
  console.log('镜头动作关键帧:', camKeys.length);
} else {
  const [cx, cy, cz] = CAM_STATIC.split(',').map(Number);
  camKeys = [
    { frame: -1e9, dist: CAM_DIST, pos: [cx, cy, cz], rot: CAM_ROT },
    { frame: 1e9, dist: CAM_DIST, pos: [cx, cy, cz], rot: CAM_ROT },
  ];
  console.log('静态镜头: 目标点', CAM_STATIC, ' 距离', CAM_DIST, ' 角度', CAM_ROT.join(','));
}

const lerp = (a, b, t) => a + (b - a) * t;

// ---------------- MMD 的贝塞尔插值 ----------------
// VMD 的关键帧带一张插值表：每个通道 4 个数，含义是三次贝塞尔的两个控制点
// (0,0)-(x1,y1)-(x2,y2)-(127,127)。先二分法解出参数 s 使 x(s)=t，再取 y(s)。
// 算法与 babylon-mmd 的 BezierInterpolate 一致。
function bezierWeight(x1, x2, y1, y2, t) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  let c = 0.5;
  let s = 1 - t;
  let u = t;
  let sst3 = 0, stt3 = 0, ttt = 0;
  for (let i = 0; i < 15; i++) {
    const s2 = s * s, u2 = u * u;
    sst3 = 3 * s2 * u;
    stt3 = 3 * s * u2;
    ttt = u2 * u;
    const ft = sst3 * x1 + stt3 * x2 + ttt - t;
    if (Math.abs(ft) < 1e-5) break;
    c *= 0.5;
    u += ft < 0 ? c : -c;
    s = 1 - u;
  }
  return sst3 * y1 + stt3 * y2 + ttt;
}

// 从插值表里取某个通道的权重。base 是该通道的字节偏移，order 是 (x1,x2,y1,y2) 的相对下标。
// 骨骼表的通道内布局与镜头表不同，所以两种 order 分开写。
const CAM_ORDER = [0, 1, 2, 3];   // 镜头：x1,x2,y1,y2
const BONE_ORDER = [0, 8, 4, 12]; // 骨骼：x1@0 y1@4 x2@8 y2@12
function weightAt(bytes, base, order, t) {
  if (!bytes) return t;
  return bezierWeight(
    bytes[base + order[0]] / 127,
    bytes[base + order[1]] / 127,
    bytes[base + order[2]] / 127,
    bytes[base + order[3]] / 127,
    t,
  );
}

function camAt(f) {
  if (f <= camKeys[0].frame) return camKeys[0];
  if (f >= camKeys[camKeys.length - 1].frame) return camKeys[camKeys.length - 1];
  for (let i = 0; i < camKeys.length - 1; i++) {
    const lo = camKeys[i], hi = camKeys[i + 1];
    if (lo.frame <= f && hi.frame >= f) {
      const t = hi.frame === lo.frame ? 0 : (f - lo.frame) / (hi.frame - lo.frame);
      const it = lo.interp;
      const wRot = weightAt(it, 12, CAM_ORDER, t);
      const wDist = weightAt(it, 16, CAM_ORDER, t);
      return {
        dist: lerp(lo.dist, hi.dist, wDist),
        pos: [0, 1, 2].map(k => lerp(lo.pos[k], hi.pos[k], weightAt(it, k * 4, CAM_ORDER, t))),
        rot: [0, 1, 2].map(k => lerp(lo.rot[k], hi.rot[k], wRot)),
      };
    }
  }
  return camKeys[camKeys.length - 1];
}

// MMD 相机实际位置 = 目标点 + R * (0,0,距离)；输出转到 Babylon 右手空间（Z 取反）
function camWorld(f) {
  const c = camAt(f);
  const rx = c.rot[0] * Math.PI / 180, ry = c.rot[1] * Math.PI / 180, rz = c.rot[2] * Math.PI / 180;
  const cos = Math.cos, sin = Math.sin;
  // 先绕 Y
  let x1 = c.dist * sin(ry);
  let z1 = c.dist * cos(ry);
  let y1 = 0;
  // 再绕 X
  let y2 = y1 * cos(rx) - z1 * sin(rx);
  let z2 = y1 * sin(rx) + z1 * cos(rx);
  // 最后绕 Z
  let x3 = x1 * cos(rz) - y2 * sin(rz);
  let y3 = x1 * sin(rz) + y2 * cos(rz);
  return new BABYLON.Vector3(c.pos[0] + x3, c.pos[1] + y3, -(c.pos[2] + z2));
}

// ---------------- 骨骼应用 ----------------
function slerp(a, b, t) {
  let d = a[0]*b[0] + a[1]*b[1] + a[2]*b[2] + a[3]*b[3];
  let bb = b.slice();
  if (d < 0) { bb = bb.map(v => -v); d = -d; }
  if (d > 0.9995) { const q = a.map((v, i) => v + (bb[i] - v) * t); const n = Math.hypot(...q) || 1; return q.map(v => v / n); }
  const th = Math.acos(Math.max(-1, Math.min(1, d)));
  const s = Math.sin(th);
  const q = a.map((v, i) => v * Math.sin((1 - t) * th) / s + bb[i] * Math.sin(t * th) / s);
  const n = Math.hypot(...q) || 1;
  return q.map(v => v / n);
}
const boneFrameCache = new Map();
function keyAt(name, f) {
  const m = byBone.get(name);
  if (!m) return null;
  if (m.has(f)) return m.get(f);
  let ks = boneFrameCache.get(name);
  if (!ks) { ks = [...m.keys()].sort((a, b) => a - b); boneFrameCache.set(name, ks); }
  if (!ks.length) return null;
  if (f <= ks[0]) return m.get(ks[0]);
  if (f >= ks[ks.length - 1]) return m.get(ks[ks.length - 1]);
  let loI = 0, hiI = ks.length - 1;
  while (hiI - loI > 1) {
    const mid = (loI + hiI) >> 1;
    if (ks[mid] <= f) loI = mid; else hiI = mid;
  }
  const a = m.get(ks[loI]), b = m.get(ks[hiI]);
  const t = (f - ks[loI]) / (ks[hiI] - ks[loI]);
  const it = a.interpolation;
  const wRot = weightAt(it, 3 * 16, BONE_ORDER, t);
  return {
    rotation: slerp(a.rotation, b.rotation, wRot),
    position: [0, 1, 2].map(k => lerp(a.position[k], b.position[k], weightAt(it, k * 16, BONE_ORDER, t))),
  };
}
function applyFrame(f) {
  for (let i = 0; i < bones.length; i++) {
    const k = keyAt(bones[i].name, f);
    if (!k) continue;
    bones[i].position.set(restP[i].x + k.position[0], restP[i].y + k.position[1], restP[i].z + k.position[2]);
    bones[i].setRotationQuaternion(
      new BABYLON.Quaternion(k.rotation[0], k.rotation[1], k.rotation[2], k.rotation[3]),
      BABYLON.Space.LOCAL, mesh);
  }
  mesh.computeWorldMatrix(true);
}
function boneWorld(i) {
  const chain = [];
  let cur = bones[i];
  while (cur) { chain.unshift(cur); cur = cur.parent; }
  let m = BABYLON.Matrix.Identity();
  for (const bb of chain) m = bb.getLocalMatrix().multiply(m);
  return m;
}

// ---------------- 逐帧计算原始角度 ----------------
const raw = [];
let clamped = 0;
for (let f = START; f <= END; f++) {
  applyFrame(f);
  const camPos = camWorld(f);
  const perEye = [];
  for (const ei of eyeIdx) {
    const eyeM = boneWorld(ei);
    const ep = eyeM.getTranslation();
    const headM = boneWorld(iHead);
    const invHead = BABYLON.Matrix.Identity();
    headM.invertToRef(invHead);
    const dir = camPos.subtract(ep).normalize();
    const dl = BABYLON.Vector3.TransformNormal(dir, invHead).normalize();
    let yaw = Math.atan2(dl.x, dl.z);
    let pitch = Math.asin(Math.max(-1, Math.min(1, -dl.y)));
    if (Math.abs(yaw) > LIMIT || Math.abs(pitch) > LIMIT) clamped++;
    yaw = Math.max(-LIMIT, Math.min(LIMIT, yaw));
    pitch = Math.max(-LIMIT, Math.min(LIMIT, pitch));
    perEye.push({ i: ei, yaw, pitch });
  }
  raw.push({ f, perEye });
}
console.log('计算帧数:', raw.length, ' 触及上限:', clamped);

// ---------------- 阻尼 ----------------
const BASE_STEP = (DAMP_SPEED / 30) * Math.PI / 180;
const damped = [];
const state = eyeIdx.map(() => ({ yaw: 0, pitch: 0, init: false }));
for (let n = 0; n < raw.length; n++) {
  const r = raw[n];
  const out = [];
  for (let e = 0; e < r.perEye.length; e++) {
    const cur = r.perEye[e];
    const st = state[e];
    if (!st.init) { st.yaw = cur.yaw; st.pitch = cur.pitch; st.init = true; }
    let maxStep = BASE_STEP;
    if (USE_DAMP && n >= DAMP_WIN) {
      const prev = raw[n - DAMP_WIN].perEye[e];
      const over = Math.max(0, Math.max(Math.abs(cur.yaw - prev.yaw), Math.abs(cur.pitch - prev.pitch)) - DAMP_THRESH);
      maxStep = Math.max(BASE_STEP, (DAMP_THRESH + over * DAMP_FACTOR) / DAMP_WIN);
    }
    const dy = cur.yaw - st.yaw;
    const dp = cur.pitch - st.pitch;
    const step = Math.hypot(dy, dp);
    if (step > maxStep && step > 0) {
      const k = maxStep / step;
      st.yaw += dy * k;
      st.pitch += dp * k;
    } else {
      st.yaw = cur.yaw;
      st.pitch = cur.pitch;
    }
    out.push({ i: cur.i, yaw: st.yaw, pitch: st.pitch });
  }
  damped.push({ f: r.f, perEye: out });
}
console.log('阻尼:', USE_DAMP ? `开（${DAMP_SPEED}°/s 基线）` : '关');

// ---------------- 写 VMD ----------------
const SJIS = (arr) => Buffer.from(arr);
const NAME_BYTES = {
  '両目': [0x97, 0xbc, 0x96, 0xda],
  '左目': [0x8d, 0xb6, 0x96, 0xda],
  '右目': [0x89, 0x45, 0x96, 0xda],
};
const recs = [];
for (const fr of damped) {
  for (const e of fr.perEye) {
    const nm = eyeNames[eyeIdx.indexOf(e.i)];
    const q = BABYLON.Quaternion.RotationYawPitchRoll(e.yaw, e.pitch, 0);
    recs.push({ f: fr.f, name: nm, q });
  }
}

const buf = [];
buf.push(Buffer.from('Vocaloid Motion Data 0002'.padEnd(30, '\0'), 'ascii'));
const first = NAME_BYTES[eyeNames[0]];
buf.push(Buffer.concat([Buffer.from(first), Buffer.alloc(16, 0)]));
const cnt = Buffer.alloc(4); cnt.writeUInt32LE(recs.length); buf.push(cnt);
const ip = Buffer.alloc(64);
for (let i = 0; i < 16; i++) { ip[i*4] = 20; ip[i*4+1] = 20; ip[i*4+2] = 107; ip[i*4+3] = 107; }
for (const r of recs) {
  const nb = Buffer.alloc(15, 0);
  Buffer.from(NAME_BYTES[r.name]).copy(nb, 0);
  buf.push(nb);
  const fb = Buffer.alloc(4); fb.writeUInt32LE(r.f); buf.push(fb);
  buf.push(Buffer.alloc(12));
  const qb = Buffer.alloc(16);
  qb.writeFloatLE(-r.q.x, 0);
  qb.writeFloatLE(-r.q.y, 4);
  qb.writeFloatLE(r.q.z, 8);
  qb.writeFloatLE(r.q.w, 12);
  buf.push(qb);
  buf.push(ip);
}
buf.push(Buffer.alloc(20, 0));
fs.writeFileSync(OUT, Buffer.concat(buf));
console.log('写入:', OUT, fs.statSync(OUT).size, '字节,', recs.length, '条关键帧');
process.exit(0);
