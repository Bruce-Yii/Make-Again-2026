const service = require('../../utils/service')
const { showError } = require('../../utils/ui')
const HOLD_MS = 5000
Page({
  data: { hasGuest: false, error: '', nickname: '', relationship: '', days: 0, messageCount: 0, goalDone: 0, archiveCount: 0, carePaused: false, holding: false, holdProgress: 0, holdLeft: 5 },
  async onShow() {
    try { this.setData(Object.assign(await service.getProfileData(), { error: '', canDeleteAccount: !!(service.isLoggedIn && service.isLoggedIn()), remote: !!service.remote })) }
    catch (error) { this.setData({ error: error.message }) }
  },
  onHide() { this.holdEnd() },
  onUnload() { this.holdEnd() },
  // 长按 5 秒进入告别：松手立即取消，不强迫用户“走出来”。
  holdStart() {
    if (this._holdTimer) return
    const start = Date.now()
    this.setData({ holding: true, holdProgress: 0, holdLeft: 5 })
    wx.vibrateShort({ type: 'light' })
    this._holdTimer = setInterval(() => {
      const elapsed = Date.now() - start
      const left = Math.ceil((HOLD_MS - elapsed) / 1000)
      if (left !== this.data.holdLeft && left > 0) wx.vibrateShort({ type: 'light' })
      this.setData({ holdProgress: Math.min(100, elapsed / HOLD_MS * 100), holdLeft: Math.max(0, left) })
      if (elapsed >= HOLD_MS) {
        clearInterval(this._holdTimer); this._holdTimer = null
        wx.vibrateLong()
        wx.navigateTo({ url: '/pages/farewell/farewell', complete: () => this.setData({ holding: false, holdProgress: 0 }) })
      }
    }, 100)
  },
  holdEnd() {
    if (!this._holdTimer) return
    clearInterval(this._holdTimer); this._holdTimer = null
    this.setData({ holding: false, holdProgress: 0, holdLeft: 5 })
  },
  async toggleCare() {
    if (!this.data.hasGuest) { this.startJourney(); return }
    try {
      await service.setCarePaused(!this.data.carePaused)
      this.setData({ carePaused: !this.data.carePaused })
      wx.showToast({ title: this.data.carePaused ? '关怀提醒已暂停' : '关怀提醒已打开', icon: 'none' })
    } catch (error) { showError(error) }
  },
  editProfile() {
    if (!this.data.hasGuest) { this.startJourney(); return }
    wx.navigateTo({ url: '/pages/profile/edit' })
  },
  openArchive() { wx.navigateTo({ url: '/pages/archive/archive' }) },
  startJourney() { wx.switchTab({ url: '/pages/chat/chat' }) },
  readPrivacy() { wx.navigateTo({ url: '/pages/privacy/privacy' }) },
  openLogin() { wx.showModal({ title: '微信登录', content: '微信账号登录尚未开通。你可以继续以游客身份使用，记录会保存在本机。', showCancel: false, confirmText: '知道了', confirmColor: '#81728F' }) },
  // 注销：删除账号和全部记录，不可恢复。
  confirmDeleteAccount() {
    if (!service.deleteAccount) return
    wx.showModal({
      title: '删除账号和全部记录？', content: '所有旅程、聊天、回忆和档案都会被永久删除，无法找回。',
      confirmText: '永久删除', confirmColor: '#B4687A', cancelText: '再想想',
      success: async result => {
        if (!result.confirm) return
        wx.showLoading({ title: '正在删除', mask: true })
        try { await service.deleteAccount(); wx.hideLoading(); wx.reLaunch({ url: '/pages/login/login' }) }
        catch (error) { wx.hideLoading(); showError(error) }
      }
    })
  }
})
