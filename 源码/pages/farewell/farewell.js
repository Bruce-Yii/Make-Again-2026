const service = require('../../utils/service')
const { showError } = require('../../utils/ui')
// 告别仪式：三种离别共用一个页面，按步骤推进。
// 分手：回顾 → 散去 / 留着 → 来电，勇敢挂断 → 寄信 → 存档
// 宠物：回顾 → 收进档案袋 → 和小狗一起埋在树下 → 来信 → 寄信 → 存档
// 亲人：回顾 → 收进档案袋 → 埋在树下 → 来信 → 寄信 → 存档
const FLOW = {
  breakup: ['intro', 'review', 'decide', 'release', 'call', 'brave', 'relay', 'sealing'],
  pet: ['intro', 'review', 'pack', 'bury', 'sms', 'letter', 'relay', 'sealing'],
  relative: ['intro', 'review', 'pack', 'bury', 'sms', 'letter', 'relay', 'sealing']
}
const STAGE = { choose: 0, intro: 0, review: 0, decide: 1, dissolve: 1, pack: 1, call: 2, brave: 2, bury: 2, sms: 2, letter: 2, relay: 3, sealing: 4 }
const PHASE_MS = { dissolve: 3400, pack: 3200, bury: 6200 }
const PARTICLE_COLORS = ['#A992C6', '#E7A9C4', '#94B4E2', '#D6BE9C', '#BBA4DA']
function particles() {
  const list = []
  for (let i = 0; i < 42; i++) {
    const angle = Math.random() * Math.PI * 2, distance = 160 + Math.random() * 260
    const dx = Math.round(Math.cos(angle) * distance), dy = Math.round(Math.sin(angle) * distance - 160)
    const size = 10 + Math.round(Math.random() * 16)
    const left = 10 + Math.round(Math.random() * 80), top = 10 + Math.round(Math.random() * 80)
    list.push({ id: 'p' + i, style: 'left:' + left + '%;top:' + top + '%;width:' + size + 'rpx;height:' + size + 'rpx;background:' + PARTICLE_COLORS[i % PARTICLE_COLORS.length] + ';--dx:' + dx + 'rpx;--dy:' + dy + 'rpx;animation-delay:' + (0.3 + Math.random() * 1.2).toFixed(2) + 's;' })
  }
  return list
}
function pad(n) { return String(n).padStart(2, '0') }
Page({
  data: {
    step: '', kind: '', stage: 0, dots: ['回顾', '安放', '告别', '寄信', '存档'], canPause: true, phase: '', statusBarHeight: 20,
    name: '', memories: [], reviewIndex: 0, reviewCard: [], packCards: [], particles: [], letter: [], disclosure: '',
    keepMemories: true, loading: false, loadError: '', sealFailed: false, sendingRelay: false, callEnded: false, callNudge: false, relayText: '', lockTime: '', lockDate: ''
  },
  async onLoad() {
    this._timers = []
    try {
      const info = wx.getWindowInfo ? wx.getWindowInfo() : { statusBarHeight: 20 }
      this.setData({ statusBarHeight: info.statusBarHeight || 20, loading: true })
      const data = await service.getFarewellData()
      this._companionId = data.companionId
      this.setData({
        loading: false, name: data.name, memories: data.memories, letter: data.letter, disclosure: data.disclosure,
        packCards: data.memories.slice(0, 4).map((item, index) => ({ id: item.id, tilt: [-8, 6, -3, 9][index] }))
      })
      if (data.kind) this.setKind(data.kind)
      else this.go('choose')
    } catch (error) { this.setData({ loading: false, loadError: error.message || '暂时没能准备好，请稍后再试。' }) }
  },
  reload() { this.setData({ loadError: '' }); this.onLoad() },
  onUnload() { this.clearTimers() },
  clearTimers() { (this._timers || []).forEach(timer => clearTimeout(timer)); this._timers = [] },
  later(fn, ms) { this._timers.push(setTimeout(fn, ms)) },
  setKind(kind) { this._kind = kind; this.setData({ kind }); this.go('intro') },
  chooseKind(event) { this.setKind(event.currentTarget.dataset.kind) },
  go(step) {
    this.clearTimers()
    const patch = { step, stage: STAGE[step], canPause: step !== 'relay' && step !== 'sealing', phase: PHASE_MS[step] ? 'play' : '' }
    if (step === 'review') Object.assign(patch, { reviewIndex: 0, reviewCard: [this.data.memories[0]] })
    if (step === 'dissolve') patch.particles = particles()
    if (step === 'call') Object.assign(patch, { callEnded: false, callNudge: false })
    if (step === 'sms') {
      const now = new Date()
      Object.assign(patch, { lockTime: pad(now.getHours()) + ':' + pad(now.getMinutes()), lockDate: (now.getMonth() + 1) + '月' + now.getDate() + '日 星期' + '日一二三四五六'[now.getDay()] })
    }
    this.setData(patch)
    if (PHASE_MS[step]) this.later(() => this.setData({ phase: 'done' }), PHASE_MS[step])
    if (step === 'sealing') this.later(() => this.seal(), 1800)
  },
  // 按当前离别类型的流程走到下一步；“release” 由用户在 decide 里的选择决定。
  next() {
    const flow = FLOW[this._kind]
    let index = flow.indexOf(this.data.step)
    if (index < 0) index = flow.indexOf('release')
    let step = flow[index + 1]
    if (step === 'release') step = this.data.keepMemories ? 'pack' : 'dissolve'
    this.go(step)
  },
  nextMemory() {
    const index = this.data.reviewIndex + 1
    if (index >= this.data.memories.length) { this.next(); return }
    this.setData({ reviewIndex: index, reviewCard: [this.data.memories[index]] })
  },
  decide(event) {
    this.setData({ keepMemories: !!event.currentTarget.dataset.keep })
    this.go(event.currentTarget.dataset.keep ? 'pack' : 'dissolve')
  },
  answer() {
    wx.vibrateShort({ type: 'medium' })
    this.setData({ callNudge: true })
    this.later(() => this.setData({ callNudge: false }), 1600)
  },
  hangUp() {
    if (this.data.callEnded) return
    wx.vibrateShort({ type: 'heavy' })
    this.setData({ callEnded: true })
    this.later(() => this.go('brave'), 1500)
  },
  openLetter() { this.go('letter') },
  onRelayInput(event) { this.setData({ relayText: event.detail.value.trim() ? event.detail.value : '' }) },
  // 寄信失败时如实告诉用户，信留在输入框里，可以再试或不寄了。
  async sendRelay() {
    if (!this.data.relayText || this.data.sendingRelay) return
    this.setData({ sendingRelay: true })
    try {
      await service.sendRelayLetter(this.data.relayText)
      this.setData({ sendingRelay: false })
      wx.showToast({ title: '信寄出了，会先经过审核', icon: 'none' })
      this.go('sealing')
    } catch (error) {
      this.setData({ sendingRelay: false })
      if (error && error.code === 'LETTER_REJECTED') {
        // 被拒收：含敏感信息的可以改了再寄；其他原因再试也一样，只能这次不寄。
        if (error.editable) wx.showModal({ title: '这封信没能寄出', content: error.message, confirmText: '去改一改', cancelText: '不寄了', confirmColor: '#81728F', success: result => { if (!result.confirm) this.skipRelay() } })
        else wx.showModal({ title: '这封信没能寄出', content: error.message, showCancel: false, confirmText: '知道了', confirmColor: '#81728F', success: () => this.skipRelay() })
        return
      }
      wx.showModal({ title: '这封信没能寄出', content: (error && error.message) || '网络好像不太稳。', confirmText: '再试一次', cancelText: '不寄了', confirmColor: '#81728F',
        success: result => { if (result.confirm) this.sendRelay(); else this.skipRelay() } })
    }
  },
  skipRelay() { if (this.data.sendingRelay) return; this.setData({ relayText: '' }); this.go('sealing') },
  async seal() {
    try {
      await service.endJourney({ companionId: this._companionId, kind: this._kind, keepMemories: this.data.keepMemories, relayLetter: this.data.relayText })
      wx.reLaunch({ url: '/pages/archive/archive?from=farewell' })
    } catch (error) {
      showError(error)
      this.setData({ sealFailed: true })
    }
  },
  retrySeal() { this.setData({ sealFailed: false }); this.seal() },
  pause() {
    wx.showModal({
      title: '先停在这里？', content: '这次的告别不会被保存。等你准备好了，可以从「我的」重新开始。',
      confirmText: '先停下', cancelText: '继续', confirmColor: '#81728F',
      success: result => { if (result.confirm) wx.navigateBack() }
    })
  }
})
