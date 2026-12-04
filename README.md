# Make Again

陪伴经历离别的人，慢慢说话、收好回忆、在准备好的时候好好告别。

参赛作品：支付宝「智能体涌现奖」第一轮 · 赛道「生活好帮手」

> **赶时间？** 看 [速查表.md](速查表.md)——一张纸看完怎么切版本、怎么发新版。
>
> **想了解现状？** 看 [比赛情况与交接.md](比赛情况与交接.md)——版本、修过的问题、当前卡点、产品逻辑。
>
> **要接手？** 看 [交接说明.md](交接说明.md)。
>
> **线上出问题？** 一行命令切回冻结点：
>
> ```bash
> cd h5-qmuse && qmuse deploy --version 128400040 --app-id 6448004852720787
> ```

## 线上

**https://b1sdclst20lx.app.qmuse.pub**

手机/电脑浏览器直接打开，不需要密码。接的是真模型，不是演示壳。

---

## 这个仓库有什么

| 目录 | 内容 |
|---|---|
| `源码/` | 主项目：小程序页面 + H5 构建 + **完整后端** |
| `源码/backend/` | Python FastAPI 后端（agent / memory / gateway / emotion / api） |
| `h5-qmuse/` | QMuse 发布壳（React + Vite），把 H5 装进 iframe |
| `提交材料/` | 封面、6 张截图、作品介绍终稿 |
| `调研/` | 竞品分析、比赛细则、产品介绍 |
| `开发记录/` | 修了什么、为什么 |

---

## 快速开始

### 前端

```bash
cd 源码
npm install
npm run check        # 结构检查
npm test             # 38 个测试
npm run build:h5     # 生成 Make-Again-H5.html（单文件，6.2MB）
```

产物是**一个 HTML 文件**，样式、脚本、图片全部内联。

### 后端

**后端已经在跑，不用自己部署。**

`https://makeagain.edsionc.top/api`

小程序版和 H5 版用的是**同一个后端**：

| 位置 | 配置 |
|---|---|
| `源码/utils/config.js` | `API_BASE = 'https://makeagain.edsionc.top/api'` |
| `h5-qmuse/src/routes/index.tsx` | 默认 `https://makeagain.edsionc.top/api` |

线上 H5 直接连这个地址，改前端不需要动后端。

**服务器的运维由团队负责**（服务器本来就在团队手上）。`源码/backend/` 里是同一套后端的源码，改后端逻辑时需要同步过去重新部署。

如果要本地跑后端调试：

```bash
cd 源码/backend
pip install -r requirements.txt
cp .env.example .env.production     # 填上你的配置
python preflight.py
uvicorn main:app --host 0.0.0.0 --port 8000
```

或者用 Docker：

```bash
cd 源码/backend/deploy
docker compose up -d                # API + 后台 worker
```

`docker-compose.yml` 里已经写好：SQLite 和上传文件同一个卷、内存限制、健康检查、启动前自动跑 `preflight.py`。

**改后端要注意**：CORS 需要放行 `https://b1sdclst20lx.app.qmuse.pub`，否则 H5 调不通。

### 发布到 QMuse

```bash
cd h5-qmuse
node sync.mjs        # 把 源码/Make-Again-H5.html 同步到 src/assets/
npm run build
qmuse import .       # 导入（必须先 git commit，它按 HEAD 的 hash 判断有没有变化）
qmuse deploy --version <versionId> --app-id 6448004852720787
```

`versionId` 在 `.qmuse/project.json` 的 `targets.prod.lastVersionId`。

---

## 产品是什么

三类离别：**失恋、宠物离世、亲人离世**。也可能只是友情结束。

流程：

```
登录 → 开场白 → 主创的信 → 建档（称呼 / 想念谁 / TA 的名字 / 三个约定 / 呼吸）
→ 访谈（7 题，随时可以「以后慢慢聊」）→ 报告信 → 陪伴聊天
→ 收藏（信箱 / 照片墙 / 时光相册）→ 告别仪式 → 档案库
```

**不做的事**：不让 AI 扮演逝者。告别信里明确标注「这是系统按你的回忆整理的，不是 TA 写的」。

---

## 后端结构

```
backend/
├── agent/        对话与生成（访谈、陪伴、报告、告别、树洞、日记）
├── memory/       记忆层（三类离别的抽取/召回/状态、事实、肖像、时间）
├── emotion/      情绪识别、危机干预
├── gateway/      模型/语音/视觉/存储/支付/微信 的适配
├── api/          HTTP 路由
├── tests/        27 个测试文件
└── deploy/       Docker
```

**关键设计**：

- `agent/` 只管「说什么」，`memory/` 只管「记住什么」，两者不混
- `gateway/` 把所有外部依赖包一层，换模型只改这里
- 危机信号在 `emotion/crisis.py` 单独处理，命中时中止普通回复，弹心理援助热线

---

## 收藏页的三个包

收藏的洞洞板上有四件挂件，点进去是：

| 挂件 | 页面 | 来源 |
|---|---|---|
| 信封 | 信箱 | 独立单文件应用，已拆解接入 `源码/pages/mailbox/` |
| 拍立得 | 照片墙 | 同上，`源码/pages/wall/` |
| 记忆球 | 时光相册 | 同上，`源码/pages/album/` |
| 物品 | 列表 | 项目自己的空态 |

**实现方式**：每个包有独立的 canvas、动画、localStorage，用 iframe 承载，各跑各的 document。直接往项目 DOM 里注入会和项目的渲染运行时打架（点击事件靠 `data-ma-*` 属性委托，注入的节点没有这些属性）。

三个包的资源在 `body.js` / `scriptSource.js` 里，图片压到 300px / webp q42，总 5MB。

---

## 两个坑

### 1. `sync.mjs` 不能用 mtime 判断

原本写的是「副本比源文件新就跳过同步」。但 checkout、拷贝、解压都会刷新 mtime，副本一旦比源文件新，**哪怕内容已经变了也会跳过**。

结果是：改了代码、重新构建、`qmuse import` 报「源码没有变化」、线上永远是旧版本。

**已改成比对 sha256 内容。**

### 2. `qmuse import` 按 git HEAD 算 hash

改了 `src/assets/make-again.html` 之后**必须先 commit**，否则它认为没变化，不会上传。

---

## 已知限制

| 项 | 说明 |
|---|---|
| 单文件 6.2MB | 三个包的图片已经压到极限。再加东西会超 QMuse 的 9.47MB 发布预算 |
| 语音 | 代码改过三轮（长按延迟、滑出中断、麦克风重复授权），真机待最终确认 |
| `mosecStatus: REJECTED` | 平台侧状态，从 12-04 05:31 起一直是，**没影响过发布**，不用管 |

---

## 文档

- [交接说明.md](交接说明.md) —— 接手先看这个
- [回滚版本/README.md](回滚版本/README.md) —— **线上出问题时的兜底**，两个成品 H5 直接替换
- [调研/README.md](调研/README.md) —— 竞品和比赛资料索引
- [开发记录/](开发记录/) —— 每次修了什么、为什么
- [源码/backend/README.md](源码/backend/README.md) —— 后端细节

---

## 回滚（重要）

**QMuse 支持按 versionId 一键切版本，不用重新构建、不用重新导入。**

```bash
cd h5-qmuse
qmuse deploy --version 128400040 --app-id 6448004852720787
```

33～42 秒执行完，再等 1～2 分钟 CDN 生效。

| versionId | 内容 |
|---|---|
| **128400040** | **冻结点：不含三个包**（当前线上） |
| 128400038 | 含三个包 + 「以后慢慢聊」 |
| 127300049 | 不含三个包（更早的版本） |

**确认线上是哪一版**：看浏览器标签页标题，`Make Again 2026-12-04-freeze` 是冻结点。

**切版本不影响后端**，数据不会丢。

完整说明（实测数据、全部 versionId、确认方法、常见问题）见 [回滚版本/README.md](回滚版本/README.md)。


## 团队

- 余奕：开发和上线
- 程佳锐：产品文案
- 陈籽言：视觉和配图
- 郝广昱：手机测试


