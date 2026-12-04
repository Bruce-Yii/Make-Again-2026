# Make Again

Make Again 是一个陪伴人们走过离别（失恋、宠物离开、亲人离世）的微信小程序：和 AI 聊天倾诉、记下回忆、收信写信，最后用一场告别仪式好好说再见。

仓库里包含三部分：

- 小程序前端（根目录，微信原生 + TDesign 组件）
- 后端接口（`backend/`，Python FastAPI + SQLite）
- 后台任务（`backend/admin_cli.py worker`，记忆整理、报告、提醒等）

## 说明文档

| 文档 | 给谁看 |
| --- | --- |
| [开发说明](docs/对外说明/01-开发说明.md) | 要在本机跑起来、改代码、部署的人 |
| [小程序使用说明](docs/对外说明/02-小程序使用说明.md) | 想知道小程序每个功能怎么用的人 |
| [二次开发说明](docs/对外说明/03-二次开发说明.md) | 要换成自己的小程序、模型、域名、样子，或加功能的人 |

接口逐个说明见 `backend/docs/前端开发文档.md`。

## 最快上手

```sh
npm install
npm run dev          # 浏览器里看界面（本机假数据），http://localhost:5173
npm run check        # 项目结构和页面跳转检查
npm test             # 前端测试
```

完整流程（本机后端，全部外部服务用模拟，不需要任何密钥）见《开发说明》第 4 节。

## 授权

界面组件 TDesign 和字体的授权文件分别在 `assets/licenses/`、`assets/fonts/`。
