// 新手引导：一屏一件事，慢一点、暖一点。
// 你来了 → 主创的信 → 认识你 → 想念谁 → 一句安慰 → TA 的名字 → 三个约定 → 一起呼吸 → 开始 → 一问一答 → 报告信 → 以后我都在。
// 引导不能跳过：后面的陪伴和分析都靠这里的了解。
// 新的旅程（之前已经认识过）不再问头像名字，从“又见面了”直接到“想念谁”。
// 中途离开再回来，先问一句“接着聊，还是重新开始”。
// 只有访谈需要等后端；其余几步先切屏，保存放到后台按顺序做，所以不会卡在“稍等”。
const service = require('../../utils/service')
const { showError } = require('../../utils/ui')
const { holdRecorder } = require('../../utils/recorder')
const config = require('../../utils/config')
const isH5 = typeof config.isH5 === 'function' ? config.isH5 : () => false
const { suggestionsFor } = require('../../utils/suggestions')

const LOSS = [
  { value: 'breakup', title: '一段感情', note: '分手、离开，或一段友情的结束', icon: '/assets/icons/loss-breakup.png' },
  { value: 'pet', title: '一只宠物', note: '陪伴过你的小家伙', icon: '/assets/icons/loss-pet.png' },
  { value: 'relative', title: '一位亲人', note: '离开了的家人', icon: '/assets/icons/loss-relative.png' }
]
// 选完之后的那句话：先接住情绪，再往下走。
const COMFORT = {
  breakup: ['一段关系结束了，', '不代表那些真心是假的。', '你会难过，是因为你认真地爱过。', '这份难过，值得被好好对待。'],
  pet: ['它用很短的一生，', '把全部的爱都给了你。', '想它的时候，不用忍着，', '也不用觉得“只是一只宠物”。'],
  relative: ['失去至亲，', '是这世上最重的事之一。', '你不必假装已经好起来了，', '在这里，可以慢慢来。']
}
const BREATHS = 3
// 进度条四段：认识你 / 想念的人 / 聊一聊 / 一封信
const PHASE = { profile: 0, loss: 1, comfort: 1, subject: 1, promise: 2, question: 2, report: 3 }
const SERVER_SCREEN = { profile: 'profile', nickname: 'profile', loss: 'loss', who: 'loss', type: 'loss', subject: 'subject', intro: 'intro', question: 'question', report: 'report' }

Page({
  data: {
    screen: '', phase: 0, loading: true, busy: false, thinking: false, thinkingLine: '', echo: '', error: '',
    h5: isH5(),
    // 浏览器里没有可用的录音链路，H5 默认用文字，避免露出一个点了没反应的麦克风
    mode: isH5() ? 'text' : 'voice',
    avatarHint: isH5() ? '从相册选一张' : '用微信头像，或从相册选',
    nickname: '', avatar: '', lossType: '', subject: '', subjectDraft: '', losses: LOSS, comfort: [],
    question: null, suggestions: [], draft: '', recording: false, preparing: false, seconds: 0, canceling: false,
    total: 7, report: null, waitingReport: false, breathText: '', breathCount: 0, breathDone: false, resumeStep: '', returning: false, archiveCount: 0, subjectFocus: false, canLeaveNow: false
  },
  onLoad() {
    this._queue = Promise.resolve()
    this._rec = holdRecorder({
      onState: s => this.setData({ recording: !!s.recording, preparing: !!s.preparing, seconds: s.seconds || 0, canceling: !!s.canceling }),
      onDone: audio => this.answer({ audio }),
      onError: message => wx.showToast({ title: message, icon: 'none' })
    })
    this.boot()
  },
  onUnload() { this.stopBreath(); clearTimeout(this._focusTimer); if (this._rec) this._rec.destroy() },
  onHide() { this.stopBreath(); if (this._rec) this._rec.cancel() },

  // ---- 进入：新用户从“你来了”开始；中途回来的先问一句 ----
  async boot() {
    try {
      const ob = await service.getOnboarding()
      if (ob.step === 'done') { wx.reLaunch({ url: '/pages/chat/chat' }); return }
      this.absorb(ob)
      if (ob.step === 'profile') this.go('welcome', { returning: false })
      else if (ob.step === 'loss') {
        // 已经认识过（新的旅程，或上次刚填完名字）：不再问头像名字。
        let archiveCount = 0
        try { archiveCount = ((await service.listArchives()) || []).length } catch (_) {}
        // 把断点也带上，welcomeNext 才能判断是「重选想念谁」还是「接着上次的填」
        // ob.stage 是后端算出来的真实断点：nickname / who / type / subject / interview / report
        this.go('welcome', { returning: true, archiveCount, resumeStep: ob.stage || '' })
      } else this.go('resume', { resumeStep: ob.step })
    } catch (error) { this.setData({ loading: false, error: error.message || '暂时没能连上，请稍后再试。' }) }
  },
  absorb(ob) {
    const question = ob.question || null
    if (question && question.text && question.text !== (this.data.question && this.data.question.text)) this.loadSuggestions(ob.lossType || this.data.lossType, question)
    this.setData({
      loading: false, error: '',
      nickname: this.data.nickname || ob.nickname || '', avatar: this.data.avatar || ob.avatar || '',
      lossType: ob.lossType || this.data.lossType, subject: ob.subject || this.data.subject || '',
      question, total: (question && question.total) || this.data.total,
      report: ob.report || null, waitingReport: ob.step === 'report' && !ob.report
    })
  },
  go(screen, extra) {
    // 「以后慢慢聊」在这些屏不出现：
    //   letter   主创的信还没读，这时候退出等于什么都没开始
    //   welcome  开场白/又见面了，只是打个招呼
    //   ending   已经在说「从今天起」了，马上就能进去
    // 其余每一屏都给：包括「欢迎回来」和「填称呼」——
    // 用户此刻想的是「先不聊了」，不该逼他先做完选择或填完表。
    const quiet = { letter: 1, welcome: 1, ending: 1 }
    this.setData(Object.assign({
      screen,
      phase: PHASE[screen] != null ? PHASE[screen] : this.data.phase,
      loading: false,
      subjectFocus: false,
      canLeaveNow: !quiet[screen]
    }, extra || {}))
    if (screen === 'breath') this.startBreath()
    // 输入框等进场动画结束、位置定下来再聚焦，光标不会跟着跳
    clearTimeout(this._focusTimer)
    if (screen === 'subject') this._focusTimer = setTimeout(() => this.setData({ subjectFocus: true }), 700)
  },
  // 推荐回答跟着当前这道题走：题目先出来，推荐的话随后浮现；拿不到就不显示。
  async loadSuggestions(lossType, question) {
    const token = this._sugToken = (this._sugToken || 0) + 1
    this.setData({ suggestions: [] })
    let items = []
    try { items = await service.getSuggestions(question) } catch (_) {}
    if (!items || !items.length) items = question.covered === 0 ? suggestionsFor(lossType, question.key) : []
    if (token === this._sugToken && this.data.question && this.data.question.text === question.text) this.setData({ suggestions: items.slice(0, 3) })
  },
  // 按服务端进度刷新（访谈和报告用）
  async sync(fast) {
    const ob = await service.getOnboarding(fast)
    if (ob.step === 'done') { wx.reLaunch({ url: '/pages/chat/chat' }); return ob }
    this.absorb(ob)
    return ob
  },
  retry() { this.setData({ loading: true, error: '' }); this.boot() },
  // 后台按顺序保存；页面先往下走
  later(task) {
    this._queue = this._queue.then(task).catch(error => { this._queueError = error })
  },
  async settle() {
    await this._queue
    if (this._queueError) { const error = this._queueError; this._queueError = null; throw error }
  },

  // ---- 中途回来 ----
  resumeContinue() {
    const step = this.data.resumeStep
    this.go(SERVER_SCREEN[step] || 'profile')
  },
  resumeRestart() {
    wx.showModal({ title: '重新开始？', content: '上次没聊完的内容会清掉，我们从头慢慢来。你的名字和头像会留着。', confirmText: '重新开始', cancelText: '再想想', success: async r => {
      if (!r.confirm) return
      this.setData({ busy: true })
      try {
        await service.restartOnboarding()
        this.setData({ lossType: '', subject: '', subjectDraft: '', question: null, report: null })
        this.go('welcome', { returning: true })
      } catch (error) { showError(error) }
      this.setData({ busy: false })
    } })
  },

  // ① 你来了 → ② 主创的信
  // 「又见面了」有两种情况，不能都当成从头开始：
  //   a) 上一段已归档、开始新旅程 → 要重选想念谁
  //   b) 同一段没做完就退出 → 已经填过的不该再问一遍，直接回到断点
  welcomeNext() {
    if (!this.data.returning) return this.go('letter')
    const resumeStep = this.data.resumeStep
    // 情况 b：后端已经知道断在哪一步（subject/question/report），直接跳回去
    if (resumeStep && SERVER_SCREEN[resumeStep]) return this.go(SERVER_SCREEN[resumeStep])
    // 已经选过想念谁、也填过名字 → 直接进访谈
    if (this.data.lossType && this.data.subject) return this.go('question')
    if (this.data.lossType) return this.go('subject')
    this.go('loss')
  },
  openArchive() { wx.navigateTo({ url: '/pages/archive/archive' }) },
  letterBegin() { try { service.markLetterRead() } catch (_) {} this.go('profile') },

  // ③ 认识你：微信“头像昵称填写”
  chooseAvatar(event) { const url = event.detail && event.detail.avatarUrl; if (url) this.setData({ avatar: url, avatarChanged: true }) },
  onNickname(event) { this.setData({ nickname: (event.detail.value || '').slice(0, 24) }) },
  saveProfile() {
    const nickname = (this.data.nickname || '').trim()
    if (!nickname) { wx.showToast({ title: '告诉我怎么称呼你吧', icon: 'none' }); return }
    const avatarPath = this.data.avatarChanged ? this.data.avatar : ''
    this.later(() => service.saveMe({ nickname, avatarPath }))
    this.go('loss')
  },

  // ④ 想念谁 → ⑤ 一句安慰
  pickLoss(event) { this.setData({ lossType: event.currentTarget.dataset.value }); try { wx.vibrateShort({ type: 'light' }) } catch (_) {} },
  confirmLoss() {
    const type = this.data.lossType
    if (!type) return
    this.later(() => service.chooseLoss(type))
    this.go('comfort', { comfort: COMFORT[type] || COMFORT.breakup })
  },
  comfortNext() { this.go('subject') },

  // ⑥ TA 的名字
  onSubject(event) { this.setData({ subjectDraft: (event.detail.value || '').slice(0, 24) }) },
  confirmSubject() {
    const name = this.data.subjectDraft.trim()
    if (!name) { wx.showToast({ title: '写一个你习惯的称呼就好', icon: 'none' }); return }
    this.setData({ subject: name })
    this.later(() => service.setSubject(name))
    this.go('promise')
  },

  // ⑦ 三个约定 → ⑧ 一起呼吸（顺便让后台把访谈准备好）
  promiseNext() { this.go('breath') },
  startBreath() {
    this.stopBreath()
    this.setData({ breathCount: 0, breathDone: false, breathText: '吸气…' })
    let count = 0
    const cycle = () => {
      this.setData({ breathText: '吸气…', breathCount: count + 1 })
      this._breathTimers.push(setTimeout(() => this.setData({ breathText: '慢慢呼气…' }), 4000))
      this._breathTimers.push(setTimeout(() => {
        count += 1
        if (count >= BREATHS) { this.setData({ breathDone: true, breathText: '' }); return }
        cycle()
      }, 10000))
    }
    this._breathTimers = []
    this._breathTimers.push(setTimeout(cycle, 600))
  },
  stopBreath() { (this._breathTimers || []).forEach(clearTimeout); this._breathTimers = [] },
  breathNext() { this.stopBreath(); this.go('intro') },

  // ⑨ 开始访谈：这里才等后台保存完成
  async beginInterview() {
    if (this.data.busy) return
    this.setData({ busy: true })
    try {
      await this.settle()
      await service.beginInterview()
      const ob = await this.sync(true)
      if (ob.step !== 'done') this.go(SERVER_SCREEN[ob.step] === 'intro' ? 'question' : SERVER_SCREEN[ob.step] || 'question')
    } catch (error) { showError(error) }
    this.setData({ busy: false })
  },

  // 常驻的「以后慢慢聊」：不必把提问聊完也能先进去。
  // 这不是放弃，只是把这段对话往后放——想聊的时候随时都在。
  leaveForNow() {
    if (this.data.busy) return
    wx.showModal({
      title: '先聊到这儿？',
      content: '可以先进去，想聊的时候再回来。我不会催你。',
      confirmText: '先进去',
      cancelText: '再坐一会儿',
      success: async result => {
        if (!result.confirm) return
        this.setData({ busy: true })
        try {
          await this.settle()
          await service.skipOnboarding()
          const ob = await this.sync(true)
          // 后端若还有报告阶段就交给它，否则直接进陪伴
          if (ob.step === 'report') this.go('report')
          else this.go('ending')
        } catch (error) { showError(error) }
        this.setData({ busy: false })
      }
    })
  },

  // ⑩ 一问一答
  toggleMode() { this.setData({ mode: this.data.mode === 'voice' ? 'text' : 'voice' }) },
  onDraft(event) { this.setData({ draft: event.detail.value }) },
  // 点推荐的话，直接替你说出去
  useSuggestion(event) { this.answer({ text: event.currentTarget.dataset.text }) },
  press(event) { if (!this.data.busy) this._rec.press(event) },
  move(event) { this._rec.move(event) },
  release() { this._rec.release() },
  cancelPress() { this._rec.cancel() },
  sendText() { const text = this.data.draft.trim(); if (text) this.answer({ text }) },
  async answer(payload) {
    if (this.data.busy) return
    const echo = payload.text || ''
    this.setData({ busy: true, thinking: true, echo, suggestions: [] })
    try {
      await service.answerQuestion(payload, () => {})
      this.setData({ draft: '' })
      const ob = await this.sync(true)
      if (ob.step === 'report') this.go('report')
    } catch (error) { showError(error) }
    this.setData({ busy: false, thinking: false, echo: '' })
  },
  callHotline(event) { wx.makePhoneCall({ phoneNumber: String(event.currentTarget.dataset.phone), fail() {} }) },

  // ⑪ 报告信
  async checkReport() { this.setData({ busy: true }); try { await this.sync(true) } catch (error) { showError(error) } this.setData({ busy: false }) },
  async enterMain() {
    if (this.data.busy) return
    this.setData({ busy: true })
    try { await service.confirmReport(); this.go('ending') } catch (error) { showError(error) }
    this.setData({ busy: false })
  },
  reviseReport() {
    wx.showModal({ title: '哪里不太对？', editable: true, placeholderText: '写下想补充或修改的地方', confirmText: '重新写', success: async result => {
      if (!result.confirm || !(result.content || '').trim()) return
      this.setData({ waitingReport: true, busy: true })
      try { const report = await service.reviseReport(result.content); if (report) this.setData({ report }) } catch (error) { showError(error) }
      this.setData({ waitingReport: false, busy: false })
    } })
  },
  // ⑫ 以后我都在
  enterChat() { wx.reLaunch({ url: '/pages/chat/chat' }) },
  readPrivacy() { wx.navigateTo({ url: '/pages/privacy/privacy' }) }
})



