// 开屏 / 登录：动画播完露出“微信登录”。登录后按后端状态分流：
// 已结束陪伴 → 档案库；建档没完成 → 引导页；已在陪伴中 → 陪伴（聊天）。
const service = require('../../utils/service')
const { isH5 } = require('../../utils/config')

Page({
  data: { animate: false, isLoggingIn: false, loginError: '', loginLabel: isH5() ? '开始' : '微信登录' },
  onShow() {
    this._active = true
    this._attempt = (this._attempt || 0) + 1
    this.setData({ isLoggingIn: false, loginError: '' })
    if (!this.data.animate) wx.nextTick(() => { if (this._active) this.setData({ animate: true }) })
  },
  onHide() { this._active = false; this._attempt++ },
  onUnload() { this._active = false; this._attempt++ },
  readPrivacy() { wx.navigateTo({ url: '/pages/privacy/privacy' }) },
  loginWithWechat() {
    if (!this._active || this.data.isLoggingIn) return
    const attempt = ++this._attempt
    const current = () => this._active && attempt === this._attempt
    const fail = message => { if (current()) this.setData({ isLoggingIn: false, loginError: message }) }
    this.setData({ isLoggingIn: true, loginError: '' })
    const go = url => wx.reLaunch({ url, fail: () => fail('暂时无法进入，请重试。') })
    // HTML 预览没有后端：只走本机流程。
    if (!service.boot) {
      wx.login({ timeout: 10000, success: r => { if (!current()) return; if (!r.code) { fail('微信登录暂时未能完成，请重试。'); return } let done = false; try { done = service.getOnboarding().step === 'done' } catch (error) {} go(done ? '/pages/chat/chat' : '/pages/onboarding/onboarding') }, fail: () => fail('微信登录暂时未能完成，请重试。') })
      return
    }
    service.boot().then(async result => {
      if (!current()) return
      // 登录页写明了“登录即同意《隐私说明》”，这里记下同意。
      try { await service.acceptConsent() } catch (error) { fail(error.message || '暂时无法完成登录，请重试。'); return }
      if (!current()) return
      if (result.destination === '018') { go('/pages/archive/archive'); return }
      go(result.destination === '005' ? '/pages/chat/chat' : '/pages/onboarding/onboarding')
    }, error => fail(error.message || '微信登录暂时未能完成，请重试。'))
  }
})
