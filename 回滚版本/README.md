# 回滚

三种方式，按轻重排。

---

## 方式一：在 QMuse 后台切版本（最快，不用构建）

**QMuse 保留了所有历史版本，`qmuse deploy --version <旧id>` 就能一键切回。**

不用重新构建、不用重新 import、不用改代码。

```bash
cd h5-qmuse
qmuse deploy --version 128400040 --app-id 6448004852720787
```

十几秒就生效。

### 关键版本对照

| versionId | 时间 | 内容 |
|---|---|---|
| **128400040** | 12-04 21:56 | **冻结点：不含三个包**，1.57MB |
| 128400038 | 12-04 21:44 | 含三个包 + 「以后慢慢聊」 |
| 128400020 | 12-04 20:30 | 含三个包 + 旧跳过文案 |
| 127600019 | 12-04 18:07 | 含三个包（第一次成功） |
| 127500082 | 12-04 16:02 | 含三个包（早期） |
| 127300049 | 12-04 13:47 | 不含三个包（更早） |
| 127300034 | 12-04 13:28 | 不含三个包（最早成功） |

**当前线上跑的是 `128400040`**（冻结点）。

### 怎么确认线上是哪一版

打开 https://b1sdclst20lx.app.qmuse.pub，看页面标题（浏览器标签页）：

- `Make Again 2026-12-04-freeze` → 冻结点版
- `Make Again 2026-12-05a` → 含三个包的版本

这个标记来自 `h5-qmuse/src/routes/index.tsx` 里的 `BUILD_TAG`。

### 查看全部版本

```bash
qmuse release list --app-id 6448004852720787 --last 20 --json
```

---

## 方式二：用仓库里的成品文件替换（不用联网）

`回滚版本/` 里放了两个已经构建好的单文件 H5：

| 目录 | 大小 | 内容 |
|---|---|---|
| `01-可提交版-无三个包/` | 793KB | 冻结点版 |
| `02-完整版-含三个包/` | 6.3MB | 含三个包的完整版 |

```bash
# 1. 替换 H5
cp 回滚版本/01-可提交版-无三个包/Make-Again-H5.html 源码/Make-Again-H5.html

# 2. 同步
cd h5-qmuse
node sync.mjs

# 3. 构建
npm run build

# 4. 导入（必须先 git commit）
cd ..
git add -A && git commit -m "回滚到冻结点"
cd h5-qmuse
qmuse import .

# 5. 发布
qmuse deploy --version <新versionId> --app-id 6448004852720787
```

**注意**：`qmuse import` 比对 git HEAD 的 hash，不 commit 它会报「源码没有变化」。

---

## 方式三：只关收藏页，其他不动（最轻）

如果只是三个包有问题，但其他功能（跳过访谈、语音、告别仪式）都想留着：

改 `源码/app.json`，删掉这四行：

```json
"pages/collection/collection",
"pages/mailbox/mailbox",
"pages/wall/wall",
"pages/album/album"
```

再改 `源码/pages/chat/chat.wxml`，去掉顶栏的收藏按钮：

```html
<!-- 改前 -->
<ma-topbar mode="main" active="{{pane}}" avatar="{{me.avatar}}"
  bind:switch="switchPane" bind:me="openMe" bind:collect="openCollection"/>

<!-- 改后 -->
<ma-topbar mode="main" active="{{pane}}" avatar="{{me.avatar}}"
  bind:switch="switchPane" bind:me="openMe"/>
```

这样收藏页整个不见了，其他功能不受影响。

---

## 冻结点版有什么

**提交状态**：功能完整，可以直接提交比赛。

**有**：

- 登录 → 开场白 → 主创的信 → 建档（称呼 / 想念谁 / TA 名字 / 三约定 / 呼吸）
- 访谈 7 题（访谈前那一屏有「现在不想聊，直接开始」）
- 报告信 → 陪伴聊天
- 告别仪式（分手 / 宠物 / 亲人三套）
- 档案库、信件
- 我的、隐私说明

**没有**：

- 收藏页（洞洞板）
- 信箱 / 照片墙 / 时光相册三个包
- 聊天页顶栏的收藏按钮
- 「以后慢慢聊」常驻入口（那时还是访谈前那一屏的一个文字入口）

**已修的**：

- 语音长按延迟（麦克风预热）
- 滑出圆圈中断（`touch-action: none`）
- 麦克风重复授权（整段会话只申请一次）
- 欢迎页小数点（去掉 `filter: blur`）

---

## 关于「收藏页」

冻结点版（12-04 16:05，`7d68206`）里 `源码/pages/collection/` 的四个文件**已经存在**，但**没注册进 `app.json`**，所以打不进 H5。

也就是说，收藏页当时是「写好了但没接上」。洞洞板和四件挂件是加三个包的时候才真正接通的。

---

## 完整源码历史在哪

新仓库 `Make-Again-2026` 只有两个提交，没有演进过程。

**完整历史在旧仓库**：https://github.com/Bruce-Yii/Make-Again（分支 `main-2026-12`，28 次提交）

```bash
git clone https://github.com/Bruce-Yii/Make-Again.git
cd Make-Again
git log --oneline
```

关键提交：

| 提交 | 时间 | 状态 |
|---|---|---|
| `7d68206` | 12-04 16:05 | **冻结点**，加三个包之前 |
| `5f690c8` | 12-04 16:40 | 三个包接进来（有 bug） |
| `087980c` | 12-04 18:07 | 修好收藏页返回后挂件不可点 |
| `f68999b` | 12-05 04:37 | 加常驻「以后慢慢聊」 |

```bash
git checkout 7d68206
```

---

## 验证过

两个版本都在干净目录跑过 `npm install → check → 38 测试 → build`，也在浏览器里实际打开确认能看到登录页。

冻结点版还在线上跑过完整流程：登录 → 建档 → 三约定 → 访谈前 → 点跳过 → 进入聊天，全部正常。
