const service = require('../../utils/service')
const { showError } = require('../../utils/ui')
Page({
  data: { archives: [], selectedId: '', selected: null, error: '', strangers: [], mail: [], reading: null, replyText: '', sendingReply: false },
  onLoad(query) { this._from = query && query.from; this.drafts = {} },
  async onShow() {
    await this.refresh()
    this.loadStrangers()
    // 刚走完告别：分手的档案，先问一次要不要永久删除（不强迫，默认保留）。
    if (this._from === 'farewell') {
      this._from = ''
      const latest = this.data.archives[0]
      if (latest && latest.kind === 'breakup') {
        setTimeout(() => wx.showModal({
          title: '这段档案，要留着吗？', content: '可以先留着，免费保存 30 天，期间随时能删除；也可以现在就永久删除。',
          confirmText: '先留着', cancelText: '永久删除', cancelColor: '#B4687A', confirmColor: '#81728F',
          success: result => { if (result.cancel) this.remove(latest.id) }
        }), 600)
      }
    }
  },
  async refresh(selectedId) {
    try {
      if (!this.data.archives.length) this.setData({ loading: true })
      const archives = await service.listArchives()
      const id = selectedId || (archives.some(item => item.id === this.data.selectedId) ? this.data.selectedId : (archives[0] && archives[0].id) || '')
      // 换了档案就先清掉上一段的信，免得加载完之前点开的是别的旅程的信。
      this.setData({ loading: false, archives, selectedId: id, selected: archives.find(item => item.id === id) || null, error: '', ...(id !== this.data.selectedId ? { mail: [] } : {}) })
      this.loadMail(id)
    } catch (error) { this.setData({ loading: false, error: error.message }) }
  },
  // 告别之后：和你经历相近的陌生人寄来的信，可以读、可以回。取不到就不显示，不打扰。
  async loadStrangers() {
    try { this.setData({ strangers: await service.getStrangerLetters() }) } catch (error) { this.setData({ strangers: [] }) }
  },
  // 这段旅程里寄出的信、写给别人的回信、收到的回信。
  async loadMail(id) {
    if (!id) { this.setData({ mail: [] }); return }
    try {
      const mail = await service.getTreeholeMail(id)
      if (id === this.data.selectedId) this.setData({ mail: mail.inbox.concat(mail.outbox) })
    } catch (error) { if (id === this.data.selectedId) this.setData({ mail: [] }) }
  },
  openStranger(event) {
    const letter = this.data.strangers.find(item => item.id === event.currentTarget.dataset.id)
    if (letter) this.setData({ reading: { stranger: true, id: letter.id, seal: 'weekly', title: '一封陌生人的来信', summary: letter.text }, replyText: this.drafts[letter.id] || '' })
  },
  openMail(event) {
    const letter = this.data.mail.find(item => item.id === event.currentTarget.dataset.id)
    if (letter) this.setData({ reading: letter })
  },
  closeReading() { if (!this.data.sendingReply) this.setData({ reading: null }) },
  // 草稿按来信分开存（this.drafts，onLoad 里建）：给甲写了一半，再打开乙的信时输入框是乙自己的。
  onReplyInput(event) {
    const reading = this.data.reading
    if (!reading || !reading.stranger) return
    const text = event.detail.value.trim() ? event.detail.value : ''
    this.drafts[reading.id] = text
    this.setData({ replyText: text })
  },
  async sendReply() {
    const reading = this.data.reading
    const text = reading && reading.stranger ? this.drafts[reading.id] : ''
    if (!text || this.data.sendingReply) return
    this.setData({ sendingReply: true })
    try {
      await service.replyToStranger(reading.id, text)
      delete this.drafts[reading.id]
      this.setData({ sendingReply: false, reading: null, replyText: '', strangers: this.data.strangers.filter(item => item.id !== reading.id) })
      wx.showToast({ title: '回信寄出了，会先经过审核', icon: 'none' })
      this.loadMail(this.data.selectedId)
    } catch (error) {
      this.setData({ sendingReply: false })
      const editable = error && error.code === 'LETTER_REJECTED' && error.editable
      wx.showModal({ title: '这封回信没能寄出', content: (error && error.message) || '网络好像不太稳。', showCancel: false, confirmText: editable ? '去改一改' : '知道了', confirmColor: '#81728F' })
    }
  },
  // 举报或不想再看到：来信和收到的回信都可以，之后不会再收到这位写信人的信。
  targetOf(reading) { return reading.stranger ? { letterId: reading.id } : { replyId: reading.replyId } },
  reportReading() {
    const reading = this.data.reading
    if (!reading || !(reading.stranger || reading.replyId)) return
    wx.showModal({ title: reading.stranger ? '举报这封来信' : '举报这封回信', editable: true, placeholderText: '说说原因（可不填）', confirmText: '举报', confirmColor: '#B4687A',
      success: async result => {
        if (!result.confirm) return
        try { await service.reportTreehole(this.targetOf(reading), (result.content || '').trim() || '用户举报'); this.afterBlock(reading, '已举报，不会再收到 TA 的信') } catch (error) { showError(error) }
      } })
  },
  blockReading() {
    const reading = this.data.reading
    if (!reading || !(reading.stranger || reading.replyId)) return
    wx.showModal({ title: '不再看到 TA 的信？', content: '这封信会收起来，之后也不会再收到这位写信人的信。', confirmText: '不再看到', confirmColor: '#81728F',
      success: async result => {
        if (!result.confirm) return
        try { await service.blockTreehole(this.targetOf(reading)); this.afterBlock(reading, '不会再看到 TA 的信了') } catch (error) { showError(error) }
      } })
  },
  afterBlock(reading, title) {
    if (reading.stranger) delete this.drafts[reading.id]
    this.setData({ reading: null, replyText: '' })
    wx.showToast({ title, icon: 'none' })
    this.loadStrangers()
    this.loadMail(this.data.selectedId)
  },
  select(event) { this.refresh(event.currentTarget.dataset.id) },
  confirmDelete() {
    const target = this.data.selected
    if (!target) return
    wx.showModal({
      title: '永久删除这段档案？', content: '「' + target.title + '」里的聊天、回忆和来信都会被删除，无法找回。',
      confirmText: '删除', confirmColor: '#B4687A', cancelText: '再想想',
      success: result => { if (result.confirm) this.remove(target.id) }
    })
  },
  async remove(id) {
    try {
      await service.deleteArchive(id)
      wx.showToast({ title: '已永久删除', icon: 'none' })
      if (!(await service.getOverview()).hasGuest) { wx.reLaunch({ url: '/pages/onboarding/onboarding' }); return }
      this.setData({ selectedId: '' })
      await this.refresh()
    } catch (error) { showError(error) }
  },
  orderBook() { wx.showToast({ title: '实物手账本定制即将推出', icon: 'none', duration: 2500 }) },
  // 开始新旅程：当前旅程还在进行就提示；已归档或刚建的空旅程就直接去聊天（需要时先在那里同意说明）。
  async newJourney() {
    try {
      const overview = await service.getOverview()
      const archived = await service.getArchiveMode()
      const fresh = overview.destination === '002'
      if (overview.hasGuest && !archived && !fresh) {
        wx.showModal({ title: '当前旅程还在进行中', content: '一次只陪你走一段路。等你在「我的」里结束当前旅程，再来开始新的。', showCancel: false, confirmText: '知道了', confirmColor: '#81728F' })
        return
      }
      wx.showModal({
        title: '开始新的旅程？', content: '旧的档案会继续保存在这里。新的旅程会从认识你开始。', confirmText: '开始', confirmColor: '#81728F',
        success: async result => {
          if (!result.confirm) return
          try {
            if (archived || overview.hasGuest) await service.startNewJourney()
            wx.reLaunch({ url: '/pages/chat/chat' })
          } catch (error) { showError(error) }
        }
      })
    } catch (error) { showError(error) }
  }
})
