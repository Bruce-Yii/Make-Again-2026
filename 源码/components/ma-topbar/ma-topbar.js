// 顶栏：全屏页面（navigationStyle: custom）用，和微信右上角胶囊对齐，右侧给胶囊留位置。
// mode="main"：头像（我的）/ 陪伴·回忆；mode="back"：返回 + 标题；mode="blank"：只占位（引导页是单向流程，不放返回）。
let metrics = null
function measure() {
  if (metrics) return metrics
  let win = {}, rect = null
  try { win = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync() } catch (_) {}
  try { rect = wx.getMenuButtonBoundingClientRect() } catch (_) {}
  const width = win.windowWidth || 375, status = win.statusBarHeight || 20
  if (!rect || !rect.height) rect = { top: status + 4, height: 32, left: width - 95, bottom: status + 36 }
  const row = 40
  metrics = { rowTop: Math.round(rect.top + rect.height / 2 - row / 2), barHeight: Math.round(rect.bottom + 10), rightReserve: Math.round(width - rect.left + 10) }
  return metrics
}
Component({
  options: { addGlobalClass: false },
  properties: {
    mode: { type: String, value: 'back' },
    title: { type: String, value: '' },
    active: { type: String, value: 'chat' },
    avatar: { type: String, value: '' },
    solid: { type: Boolean, value: false },
    action: { type: String, value: '' }
  },
  data: { rowTop: 0, barHeight: 64, rightReserve: 100 },
  lifetimes: { attached() { this.setData(measure()) } },
  methods: {
    onPlus() { this.triggerEvent('plus') },
    onMe() { this.triggerEvent('me') },
    onCollect() { this.triggerEvent('collect') },
    onAction() { this.triggerEvent('action') },
    onSwitch(event) { const key = event.currentTarget.dataset.key; if (key !== this.data.active) { try { wx.vibrateShort({ type: 'light' }) } catch (_) {} this.triggerEvent('switch', { key }) } },
    onBack() {
      const pages = getCurrentPages()
      if (pages.length > 1) wx.navigateBack()
      else wx.reLaunch({ url: '/pages/chat/chat' })
    }
  }
})
