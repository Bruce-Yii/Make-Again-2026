# 工具脚本

不是产品代码，是开发过程中用到的辅助脚本。改前端不需要跑这些。

---

## 三个包的拆解（如果换了新的压缩包）

收藏页那三个包（信箱 / 照片墙 / 时光相册）是独立的单文件应用。要接入项目，得先拆成项目能用的形式。

**顺序不能乱**：

```bash
# 1. 把原始单文件放到 源码/pages/{mailbox,wall,album}/_src.html
# 2. 拆出结构 / 样式 / 脚本
node 工具/rebuild-pages.cjs

# 3. 压缩图片（这一步必须在下一步之前，否则 body 会内联未压缩的大图）
python 工具/compress-assets.py

# 4. 生成 body.js（用压缩后的资源）
node 工具/rebuild-bodies.cjs

# 5. 生成页面文件（wxml / wxss / js / json）
node 工具/make-pages.cjs
```

**为什么顺序重要**：`rebuild-bodies.cjs` 会读 `assets.js` 里的图内联进 `body.js`。如果先做第 4 步再做第 3 步，`body.js` 里就是压缩前的大图，产物体积翻倍。

**资源只存一份**：图片挂在 `window.__MA_ASSETS__` 上，`body` 和脚本共用。不这么做的话同一份 base64 会在产物里存两遍。

---

## 字体

```bash
node 工具/fetch-fonts.cjs     # 从 Google Fonts 下载，转 base64 内联
node 工具/subset-fonts.cjs    # 按 HTML 里实际用到的字符裁剪
node 工具/inline-fonts.cjs    # 塞进 HTML，去掉外链
```

原包依赖 Google Fonts（Long Cang 手写体、Cormorant Garamond），国内连不上会卡 12 秒。内联后 1 秒。

---

## 本地预览

```bash
node 工具/serve-local.cjs <目录>    # 起个静态服务，默认 5174 端口
```

用 `http://` 而不是 `file://`，因为 `file://` 下 fetch 会被浏览器拦，连不上后端。

---

## 早期原型（已废弃，留作参考）

| 脚本 | 做了什么 |
|---|---|
| `build-local-entry.cjs` | 给四个包做个入口页 |
| `build-collection.cjs` | 洞洞板 + 四个包 |
| `build-fusion.cjs` | 融合原型（首页/聊天/收藏/我的） |
| `build-prototype.cjs` | 一个文件装下洞洞板 + 三个包 |

这些都是「还没决定怎么接」时的探索。最终方案是「收藏页洞洞板 → 三个子页面」，已经落到 `源码/pages/` 里了。
