const service = require('../../utils/service')
const { showError } = require('../../utils/ui')
Page({
  data: { hasGuest: false, loadError: '', showFirstLetter: false, savingLetter: false, greeting: '', dateLabel: '', nickname: '', days: 0, care: null, goals: [], goalDone: 0, mood: [], moodSummary: '', justDone: '' },
  onHide() { this._visible = false; wx.showTabBar({ animation: false }); clearTimeout(this._chatTimer) },
  onUnload() { wx.showTabBar({ animation: false }); clearTimeout(this._chatTimer) },
  // 异步返回时页面可能已经切走：只在仍可见时改标签栏、跳转。
  async onShow() {
    this._visible = true
    const token = this._showToken = (this._showToken || 0) + 1
    const live = () => this._visible && token === this._showToken
    try {
      // 已结束陪伴（后端 destination=018）的用户，再次打开直接进入档案库。
      if (await service.getArchiveMode()) { if (live()) wx.reLaunch({ url: '/pages/archive/archive' }); return }
      const overview = await service.getOverview()
      const home = await service.getHomeData()
      if (!live()) return
      this.setData(Object.assign(home, { loadError: '', justDone: '', showFirstLetter: this.data.showFirstLetter || !overview.letterRead }))
      if (this.data.showFirstLetter) wx.hideTabBar({ animation: false })
    }
    catch (error) { this.setData({ loadError: error.message }) }
  },
  async refresh() { this.setData(await service.getHomeData()) },
  // 勾选完成后，AI 接着这件事聊：把目标交给聊天页（globalData.goalFollowUp），再切过去。
  async toggleGoal(event) {
    const goal = this.data.goals.find(item => item.id === event.currentTarget.dataset.id)
    if (!goal || goal.done || this._completing) return
    this._completing = true
    try {
      wx.vibrateShort({ type: 'light' })
      this.setData({ goals: this.data.goals.map(item => item.id === goal.id ? Object.assign({}, item, { done: true }) : item), justDone: goal.id })
      await service.completeGoal(goal.id)
      this.setData(Object.assign(await service.getHomeData(), { justDone: goal.id }))
      getApp().globalData.goalFollowUp = { id: goal.id, text: goal.text }
      if (this._visible) this._chatTimer = setTimeout(() => { if (this._visible) wx.switchTab({ url: '/pages/chat/chat' }) }, 900)
    } catch (error) { showError(error); this.refresh().catch(() => {}) }
    finally { this._completing = false }
  },
  async acceptCare(event) {
    try { await service.dismissCare(event.currentTarget.dataset.id); await this.refresh() } catch (error) { showError(error) }
  },
  careMenu() {
    wx.showActionSheet({
      itemList: ['今天先不用关心我', '暂停所有关怀'],
      success: async result => {
        try {
          if (result.tapIndex === 0) await service.dismissCare(this.data.care.id)
          else { await service.setCarePaused(true); wx.showToast({ title: '已暂停，可在「我的」里重新打开', icon: 'none' }) }
          await this.refresh()
        } catch (error) { showError(error) }
      }
    })
  },
  openBottle() { wx.showToast({ title: '漂流瓶将在后续阶段接入', icon: 'none', duration: 2500 }) },
  beginLetter() {
    if (this.data.savingLetter) return
    try {
      service.markLetterRead()
      this.setData({ savingLetter: true })
      this.selectComponent('#first-letter').archive()
    } catch (error) { showError(error) }
  },
  cancelLetter() { this.setData({ savingLetter: false }) },
  archiveLetter() {
    getApp().globalData.pendingLetterArrival = true
    wx.showTabBar({ animation: false })
    wx.switchTab({ url: '/pages/collection/collection', success: () => this.setData({ showFirstLetter: false, savingLetter: false }), fail: () => {
      getApp().globalData.pendingLetterArrival = false
      this.setData({ savingLetter: false })
      this.selectComponent('#first-letter').resetClosing()
      wx.hideTabBar({ animation: false })
      showError(new Error('暂时无法打开收藏，请点击“开始”重试。'))
    } })
  },
  startChat() { wx.switchTab({ url: '/pages/chat/chat' }) },
  retry() { this.onShow(); if (this.data.loadError) showError(new Error(this.data.loadError)) }
})
