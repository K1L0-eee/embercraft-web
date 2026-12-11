# 铁砧（anvil）AI 绘图提示词

> 目标：让图像 AI 画出一张和现有道具**同风格**的铁砧，能直接丢进 `assets/pixellab/props/` 由 `tools/build_assets.py` 编译。
> 现有风格参考图（给 AI 当参考图用）：`assets/pixellab/props/workbench.png` —— 那张工作台上刚好摆着一个小铁砧，是最准的同风格样本。

---

## 1. 中文提示词（即梦 / 豆包 / 通义 / MJ 都可用）

> 像素风游戏道具素材，**单个铁砧**，3/4 俯视视角（同《星露谷物语》道具视角），正面朝向画面下方。复古锻铁风格：厚重的方形铁砧主体 + 左侧尖角（horn）+ 下方短木桩底座；铁面有锤击磨损、铆钉与划痕，铁砧腰部有加强筋。配色：冷调灰蓝铁（`#5A6472`，暗部 `#3A4150`、高光 `#8C97A6`）、暖褐木座（`#8B5A2B`，暗部 `#5C3A1C`），光线来自左上方，右侧为暗面，整体边缘有 1 像素深色描边（`#1C1A17`）。手工像素画质感：硬边方形像素、有限调色板（约 12 色）、阴影处用轻微抖动过渡（dithering），**禁止抗锯齿、禁止模糊、禁止光滑渐变**。**纯白色背景 `#FFFFFF`**，物体居中、占画面 75%~85%，底边接近画布底部（留约 8% 空白）。不要投影、不要地面、不要边框、不要文字、不要其他物体。输出 `256×256` PNG。

## 2. 英文提示词（SD / MJ / GPT-image 更稳）
> Pixel art game prop sprite, a single blacksmith anvil, 3/4 top-down perspective consistent with Stardew Valley style props, front facing the bottom of the canvas. Heavy square anvil body with a pointed horn on the left, standing on a short wooden stump base; hammered worn face with rivets, scratches and a reinforced waist band. Palette: cool desaturated blue-grey iron (#5A6472 base, #3A4150 shadow, #8C97A6 highlight), warm brown wood (#8B5A2B, shadow #5C3A1C); light from the upper left, dark side on the right; crisp 1 px dark outline (#1C1A17). Hand-crafted pixel art: hard square pixels, limited palette (~12 colors), light dithering in shadows, no anti-aliasing, no blur, no smooth gradients. Plain pure white background #FFFFFF, object centered filling 75–85% of the frame, bottom edge near the canvas bottom (~8% margin). No cast shadow, no ground, no border, no text, no extra objects. 256x256 PNG.

## 2.5 变体 B：只要铁砧本体，不要下面的木桩（2026-12-11 追加）

> 制作人已生成满意的铁砧图，但**底部带了木桩**，要去掉木头、只留铁砧。
> **推荐走局部重绘（inpaint），不要整张重画**——把满意的铁砧主体保住，只让 AI 补底部。

### B-1 局部重绘提示词（把木桩那块涂成蒙版）

> 中文：把画面底部的木桩去掉，改画成这只铁砧**自身向下延伸的铸铁底座**：腰部收窄、底部做成一圈方形铁质底脚（foot flange，颜色与铁砧主体同一套冷灰蓝铁色），底脚直接落在画面底边；保持铁砧上半身的形状、颜色、描边、光照方向完全不变，保持纯白色背景 `#FFFFFF`，不要添加任何木头、石块、地面、阴影。

> 英文：Remove the wooden stump at the bottom. Extend the anvil downward with its own cast-iron foot: a narrow waist widening into a square iron base flange in the same cool blue-grey iron palette, sitting exactly on the canvas bottom edge. Keep the upper body of the anvil completely unchanged (same shape, colors, 1 px dark outline, light from upper left). Keep the pure white background #FFFFFF. Do not add wood, stone, ground, or shadows.

### B-2 整张重画提示词（不想动原图时用这个）

> 中文：像素风游戏道具素材，**单个铁砧，直立于画面底部，没有木桩、没有任何木制底座**：厚重的方形铁砧主体 + 左侧尖角 + 腰部收窄 + 底部一圈方形铸铁底脚（直接落在地面/画面底边）。铁面有锤击磨损、铆钉与划痕，冷调灰蓝铁配色（`#5A6472` 主体、`#3A4150` 暗部、`#8C97A6` 高光），光源左上方，右侧暗面，1 像素深色描边（`#1C1A17`）。手工像素画质感：硬边方形像素、有限调色板（约 12 色）、轻微抖动过渡，无抗锯齿无模糊。**纯白色背景 `#FFFFFF`**，物体居中、占画面 70%~80%、底边贴到画布底部。不要木头、不要树桩、不要木托板、不要投影、不要地面、不要文字。

> 英文：Pixel art game prop sprite, a single blacksmith anvil standing directly on the canvas bottom, **with no wooden stump and no wooden base at all**: heavy square anvil body, pointed horn on the left, narrowed waist, and a square cast-iron foot flange resting on the bottom edge. Hammered worn face with rivets and scratches; cool blue-grey iron palette (#5A6472 body, #3A4150 shadow, #8C97A6 highlight), light from upper left, dark on the right, crisp 1 px dark outline (#1C1A17). Hand-crafted pixel art: hard square pixels, limited palette (~12 colors), light dithering, no anti-aliasing, no blur. Pure white background #FFFFFF, object centered filling 70–80% of the frame, bottom edge touching the canvas bottom. No wood, no tree stump, no wooden plank, no cast shadow, no ground, no text.

### B-3 这一步的追加负向词

> 木桩、树桩、木头底座、木托板、木箱、木质平台、木纹、原木、wooden stump, tree stump, wooden base, wooden block, log, plank, wooden platform, 地面、草地、阴影

### B-4 改完必看的两个坑

1. **底边别悬空**：铁砧的铁脚要贴到画布底部，否则进游戏会浮在半空（管线按底边对齐地面）。
2. **上半身别被重绘**：inpaint 的蒙版只涂木头区域、稍微往上带 2~3 像素接缝，蒙版越界会连铁砧腰一起改掉。

## 3. 负向提示词

> 3D 渲染、写实照片、光滑渐变、抗锯齿、模糊、辉光、投影、地面、场景背景、文字、水印、边框、多个物体、等距地砖、卡通粗描边、玻璃、镀铬、镜面高光、其他工具、火焰、UI 图标、圆形图标底板

## 4. 参数与用法建议

| 项目 | 建议 |
| :--- | :--- |
| 输出尺寸 | `256×256`（编译目标 34~36px，源图给 4 倍以上余量即可） |
| 背景 | 纯白 `#FFFFFF`（管线会自动四边泛洪去白底）；透明底也可以，管线会跳过泛洪 |
| 参考图 | 优先上传 `assets/pixellab/props/workbench.png` 作风格参考（图生图权重中等偏高，或 MJ 用 `--sref`） |
| 视角 | 3/4 俯视、正面朝下，**别画成等距 45° 网格视角**，会和主角及其他道具对不上 |
| 数量 | 一次出 4~6 张挑一张，取"底边平、左右对称、缩到 64px 还认得出是铁砧"的那张 |
| 不要 | 地面阴影、渐变晕光、圆角底板——泛洪去底会留脏边，缩小后特别显眼 |

## 5. 收到图后怎么验收（5 条，逐条过）

1. **能去底**：四角是纯白（不是灰白渐变），物体边缘没有半透明白边。
2. **脚底对齐**：物体底边接近图片底部（管线按底边对齐到地面，偏了会悬空或陷地）。
3. **缩到 64px 仍认得出**：把图缩到 64×64 看一眼，铁砧的"方台 + 尖角"轮廓不能糊成一坨。
4. **描边是深色**：深色 1px 描边在缩小后能保住轮廓，白描边会在草地上消失。
5. **没有其他杂物**：只有铁砧本体（+ 木桩底座），不要锤子、火钳、火星。

## 6. 接到管线里（你出图后我做的三步）

1. 把选中的图存成 `assets/pixellab/props/anvil.png`；
2. `configs/scene_spec.json` 的 `prop_sources` 加一条：`"anvil": { "source": "assets/pixellab/props/anvil.png", "target_size": 40 }`；
3. 双跑 `python tools/build_assets.py` 确认 `[BUILD OK]` 且两次 `manifest.json` SHA-256 一致，然后把 `renderer.js` 里临时用 `icons.png` 第 6 格画铁砧的那段换掉，改成从 `props.png` 新格取图（`props.png` 会从 15 格变 16 格，`spritePos` 的 `total` 也要从 15 改成 16）。
