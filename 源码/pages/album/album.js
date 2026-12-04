// 时光相册：收藏页「记忆球」挂件的落地页
//
// 内容来自原来的单文件应用，用 iframe 承载：
// 它有独立的 document、独立的 window，不会和项目的渲染运行时互相干扰。
const body = require('./body')
const style = require('./style')
const scriptSource = require('./scriptSource')

Page({
  data: {},

  onReady() { this.mount() },

  back() {
    wx.navigateBack({ fail: () => wx.reLaunch({ url: '/pages/chat/chat' }) })
  },

  mount() {
    if (typeof document === 'undefined') return
    const host = document.querySelector('[data-pkg="album"]')
    if (!host) return

    const frame = document.createElement('iframe')
    frame.setAttribute('title', '时光相册')
    frame.style.cssText = 'width:100%;height:100%;border:0;display:block;background:#D9D2DF'

    // body 里的图是 %%b0%% 这类占位，资源和脚本共用同一份 assets，
    // 由 scriptSource 在最前面声明。这里把 body 拼在脚本之后执行，
    // 占位替换交给包自己的脚本（它启动时会把 %%bN%% 换成真实图）。
    const html = [
      '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,user-scalable=no">',
      '<style>', style, '</style></head><body>',
      body,
      '<script>', scriptSource, '<\/script>',
      '</body></html>'
    ].join('')

    host.innerHTML = ''
    host.appendChild(frame)
    const doc = frame.contentWindow.document
    doc.open()
    doc.write(html)
    doc.close()
    this._frame = frame
  },

  onUnload() {
    // 包里有动画循环和 canvas，切走时必须把 iframe 从文档里摘掉，
    // 否则它会在后台继续跑。三个包同时活着会吃掉大量内存，
    // 表现是后打开的那个静默失败（navigateTo 没有报错但页面不出现）。
    const host = document.querySelector('[data-pkg="album"]')
    if (host) host.innerHTML = ''
    this._frame = null
  }
})
