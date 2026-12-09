# MMD Gaze Tracker

让 MikuMikuDance 模型的眼睛**自动看向摄像机**，逐帧生成 `両目` 骨骼关键帧。

A batch tool that bakes an eye-bone-only VMD so a PMX model looks at a static point or follows an animated MMD camera.

- 静态机位 / 动态镜头（读取镜头 VMD 逐帧追踪，按 VMD 插值表还原）
- 单眼 / 双眼模式（兼容没有 `両目` 的模型）
- 角度上限（避免眼球转得不像人）
- 角速度阻尼（快速转头时眼球有滞后感，而不是瞬间对齐）

![demo](docs/demo.gif)

---

## ⚠️ 使用前必读

### 第一步：先删掉时间轴上 `両目` / `左目` / `右目` 的旧关键帧

**三条都要删干净，再导入。**

MMD 导入动作数据只覆盖文件里「有」的通道：

```
导入动作数据 = 只覆盖文件里「有」的骨骼/表情
            ≠ 重置整个时间段
```

旧帧留着的话，本工具写的 `両目` 会和它们叠加；如果旧帧在 `左目`/`右目` 上，还会因为 `両目` 是它们的父级而**父子旋转相乘**，眼睛直接转过头。

### 三根眼睛骨骼的关系

| 骨骼 | 作用 |
|---|---|
| `両目` | 两眼共同方向（本工具默认写这个），是 `左目`/`右目` 的父级 |
| `左目` | 单独微调左眼 |
| `右目` | 单独微调右眼 |

### 载入顺序

```
① 舞蹈 → ② 眼神 → ③ 表情 → ④ 相机
```

每次重新载入舞蹈都会覆盖眼神，所以要先跳舞再跳眼神。

---

## 原理

VMD 没有 "look-at" 通道：骨骼关键帧只存位置、旋转和插值，摄像机是独立的一段轨道。所以「看镜头」只能烘成普通的骨骼旋转。

本工具：

1. 用 **babylon-mmd** 在 Node 里加载 PMX + VMD，逐帧推进骨骼层级，读出 `頭` 与眼睛骨骼的**世界矩阵**（拿到的是舞蹈在该帧真实产生的姿态）
2. 读摄像机 VMD 的 `frameNum / distance / position / rotation`，逐帧重建摄像机位置，所以能跟运镜，而不是用一个固定点近似
3. 每帧算「眼睛 → 摄像机」的方向，转到 `頭` 的局部空间，取 yaw/pitch（Z 滚转恒为 0），限幅，再按需限速
4. 生成只含眼睛骨骼的 VMD：`両目`，或没有 `両目` 的模型写 `左目`+`右目`

关键帧之间按 VMD 自带的贝塞尔插值表求值：摄像机每个通道 4 字节、骨骼每个通道 16 字节（X/Y/Z/旋转各自独立），解 `(0,0)-(x1,y1)-(x2,y2)-(127,127)` 三次贝塞尔，所以舞蹈和运镜的缓入缓出会被照原样还原。

> MMD 是左手坐标系，Babylon 是右手坐标系，四元数在 VMD 里存的顺序也不同（本工具读入和写回都做了 `x,y` 取反）。

因为输出只碰眼睛通道，它可以**叠加**在舞蹈动作上导入，而不是替换整条骨架动画。

---

## 安装

不想装依赖的话，直接到 [Releases](https://github.com/StarofVoyage/mmd-gaze-tracker/releases) 下载 `gaze_tool_bundle.mjs`（单文件，依赖已打包），只需要 Node.js 18+。

从源码构建：

```bash
npm install
npm run build
```

依赖：`@babylonjs/core`、`babylon-mmd`、`mmd-parser`、`esbuild`

---

## 用法

```bash
node gaze_tool_bundle.mjs \
  --pmx "模型.pmx" \
  --vmd "舞蹈.vmd" \
  --out "眼神.vmd" \
  --cam "0,8,-50" --dist -36 --rot "-10,0,0" \
  --eye auto \
  --start 0 --end 2691 \
  --limit 30 \
  --damp on --damp-speed 90 --damp-factor 0.1
```

### 参数

| 参数 | 说明 | 默认 |
|---|---|---|
| `--pmx` | 模型文件 | 必填 |
| `--vmd` | 舞蹈动作 | 必填 |
| `--out` | 输出 VMD | 必填 |
| `--eye` | `auto` / `both` / `left` / `right` | `auto` |
| `--cam` | 静态镜头目标点 `X,Y,Z`（MMD 坐标） | `0,13,-50` |
| `--dist` | 镜头距离（MMD 相机面板的「距離」） | `-36` |
| `--rot` | 镜头角度 `X,Y,Z`（度） | `0,0,0` |
| `--cam-vmd` | 镜头动作文件（动态镜头，优先于 `--cam`） | 无 |
| `--start` / `--end` | 帧范围 | `0` / `2691` |
| `--limit` | X/Y 最大旋转角（度） | `30` |
| `--damp` | 阻尼开关 | `on` |
| `--damp-speed` | 基线角速度（度/秒） | `90` |
| `--damp-thresh` | 触发阈值（度/窗口） | `30` |
| `--damp-win` | 窗口长度（帧） | `10` |
| `--damp-factor` | 超速部分保留比例 | `0.1` |

### 动态镜头（`--cam-vmd`）

相机自己在动的时候，用镜头动作文件代替 `--cam / --dist / --rot`。

**第一步：从 MMD 导出镜头动作**

```
MMD 菜单 → ファイル（文件） → カメラ動作の保存 / 保存镜头动作
保存成 camera.vmd（只含相机轨道，不含骨骼）
```

**第二步：把它交给工具**

```bash
node gaze_tool_bundle.mjs \
  --pmx "模型.pmx" \
  --vmd "舞蹈.vmd" \
  --cam-vmd "camera.vmd" \
  --out "眼神.vmd" \
  --start 0 --end 2691 --limit 30
```

工具会逐帧读出镜头关键帧（`frameNum` / `distance` / `position` / `rotation`），
按 VMD 里的贝塞尔插值表还原每一帧的相机位置，再让眼睛跟着这个位置转。

**注意**

- `--cam-vmd` 的优先级高于 `--cam`，两者同时给时以镜头文件为准
- 镜头文件里的相机「位置」是**目标点**，实际镜头位置 = 目标点 + 旋转 × (0,0,距离)
- 如果镜头关键帧很稀（几十帧一个），工具会用插值表还原中间帧，和 MMD 一致

**没有镜头文件时**（固定机位），用：

```bash
--cam "0,8,-50" --dist -36 --rot "-10,0,0"
```

`--cam` 填的是 MMD 相机面板里的「位置」三个数，`--dist` 是「距離」，`--rot` 是「角度 XYZ」。

### `--eye` 模式

| 模式 | 行为 |
|---|---|
| `auto` | 有 `両目` 用 `両目`；没有则同时写 `左目`+`右目` |
| `both` | 强制 `両目`（旧帧已删干净的前提下使用） |
| `left` / `right` | 只写单眼 |

---

## 坐标说明

```
MMD       左手坐标系，模型朝 -Z，相机在 Z 负方向
Babylon   右手坐标系，Z 取反

MMD 相机实际位置 = 目标点 + 旋转 × (0, 0, 距离)
```

- 读 VMD 四元数：`(x,y,z,w)` → `(-x,-y,z,w)`
- 写回 VMD：同样取反
- **MMD 面板显示的 Y 角符号与文件数值相反** —— 以 MMD 面板为准

---

## 阻尼模型

```
10 帧窗口内转动 ≤ 30°   → 完全跟随
      超过 30° 的部分    → 速度降到 10%
      永不低于 90°/秒     → 回正不拖沓
      不积累欠账          → 转头停止后立即对齐
```

---

## 关于 babylon-mmd

「眼睛该朝哪转」取决于每一帧头部在世界空间里的朝向。这个值不在 PMX/VMD 文件里，只有还原了 MMD 骨骼算法的运行时才给得出。

[babylon-mmd](https://github.com/noname0310/babylon-mmd) 就是这样一个运行时：加载 PMX 后能直接读出每根骨骼的世界矩阵。它配合 [Babylon.js](https://www.babylonjs.com/) 提供，纯 JavaScript，所以工具能在 Node 里无头运行。

```
工具本身不做渲染
Babylon 在这里只承担骨骼计算
```

---

## 已知限制

- 需要 Node.js（命令行为主，没有图形界面）
- 物理演算（头发/裙子）不参与计算
- 模型必须有 `頭` 骨骼
- 不处理 IK、附加变形（只按骨骼旋转计算）
- 只产出生理上正确的注视方向，不产出演出的眼神：不眨眼、不扫视、不带表情

---

## English

### Overview

MMD leaves `両目`/`左目`/`右目` unanimated unless the author keys them by hand. This tool bakes those keys: give it a model, a dance and (optionally) a camera motion, and it writes a VMD that contains eye-bone rotation only.

```bash
npm install && npm run build

node gaze_tool_bundle.mjs \
  --pmx model.pmx --vmd dance.vmd --out gaze.vmd \
  --cam-vmd camera.vmd \
  --eye auto --limit 30 --damp on
```

**Before you import:** delete every existing keyframe on `両目`, `左目` and `右目` in the timeline. MMD's "import motion" only overwrites the channels a file contains — it does not clear the time range. Leftover keys add to the baked gaze, and because `両目` is the parent of `左目`/`右目`, leftover child keys multiply with it and the eyes overshoot.

### How it works

VMD has no look-at channel — a bone keyframe stores position, rotation and interpolation only, and the camera sits in a separate track. So a gaze has to be baked as ordinary bone rotation.

1. Load the PMX and the dance VMD with [babylon-mmd](https://github.com/noname0310/babylon-mmd) and step the skeleton frame by frame, so the head and the eye bone sit in the pose the dance actually produces at that frame.
2. Read the camera track (`frameNum`, `distance`, `position`, `rotation`) and rebuild the camera position per frame, so a moving camera is followed instead of being approximated by a single fixed point.
3. Per frame, take the direction from the eye bone to the camera, express it in the head's local space, reduce it to yaw/pitch (roll pinned to 0), clamp it, and optionally limit how fast it may change.
4. Write a VMD holding keyframes for the eye bone only: `両目`, or `左目`/`右目` on models that lack `両目`.

Both the camera track and the dance are evaluated through the Bezier interpolation table stored in each keyframe (4 bytes per channel for camera, 16 for bones), so ease-in/ease-out in the source motion is preserved.

Because the output touches eye channels only, it can be imported on top of a dance motion instead of replacing it.

### Why not just do X?

**Why not add a look-at constraint in Blender with MMD Tools?**
You can: put a Damped Track constraint on the eye bone, aim it at the camera, bake it, export with [MMD Tools](https://github.com/MMD-Blender/blender_mmd_tools). It works, but it is a manual cross-application pipeline, has to be redone whenever the camera changes, and MMD Tools' VMD exporter walks the whole animated armature rather than emitting an eye-only file. This tool is one batch command for the same result, and its output stays separable from the dance.

**Why not use MMDAgent-EX's LookAt plugin?**
[MMDAgent-EX](https://github.com/mmdagent-ex/MMDAgent-EX) aims `頭` and `両目` at a target with rate limits and angular limits, but it is a runtime behaviour inside a C++ dialogue engine, its target is a screen-space point taken from the mouse, and nothing is written back to a VMD. If you render or edit in MMD rather than run MMDAgent, the rotation has to be baked.

**Why not use babylon-mmd's built-in look-at?**
There isn't one. babylon-mmd is a loader and runtime: it gives you the skeleton and the transforms, and the aiming math is yours to write. This tool is that missing step plus the VMD serialization.

**Does this replace an animator?**
No. It produces a geometrically correct gaze, not an acted one — no blinks, no saccades, no expressions, no IK, no physics.

### Related projects

- [babylon-mmd](https://github.com/noname0310/babylon-mmd) — PMX/VMD runtime this tool is built on.
- [three-vrm](https://github.com/pixiv/three-vrm) — rigged eye look-at with per-axis range limits, runtime-only, VRM rather than PMX/VMD.
- [MMDAgent-EX](https://github.com/mmdagent-ex/MMDAgent-EX) — runtime head-and-eye look-at with rate limiting; no VMD output.
- [VMDPhysicsBake](https://github.com/yyc-git/VMDPhysicsBake) — bakes physics bones from a PMX plus a dance VMD, same shape of pipeline.
- [vmd_sizing](https://github.com/miu200521358/vmd_sizing) — re-bakes existing motion for a target model.
- [hbr_mmd_tools](https://github.com/skys-mission/hbr_mmd_tools) — procedural blink and lip-sync on the Blender side.

### Limitations

- Needs Node.js; run the esbuild bundle.
- Physics bones (hair, skirt) are not simulated.
- Requires a `頭` bone on the model.
- No IK or additional deform handling; rotation only.
- Produces a correct gaze direction, not a performance: no blinks, no saccades, no expressions.

---

## 许可

MIT — see [LICENSE](LICENSE).
