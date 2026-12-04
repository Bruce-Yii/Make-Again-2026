const service = require('../../utils/service')
const { showError, formatTime } = require('../../utils/ui')
const { isSticker } = require('../../utils/emoji')
const config = require('../../utils/config')
const isH5 = typeof config.isH5 === 'function' ? config.isH5 : () => false
Page({
  data: {
    h5: isH5(),
    ready: false, pane: 'chat', goals: [], subject: '', me: { nickname: '', avatar: '' }, greeting: '', care: '', starters: [], showMe: false, memoriesStamp: 0, meStamp: 0,
    hasGuest: false, messages: [], draft: '', canSend: false, saving: false, scrollTarget: '', keyboardHeight: 0,
    error: '', mode: 'text', guide: null, completed: 0, total: 4, progress: 0, draftLimit: 30, choices: null, locked: false, typing: false,
    recording: false, authorizing: false, cancelRecording: false,
    recordSeconds: 0, pendingAudio: null, playingId: '', audioSaving: false, dateLabel: '',
    reactFor: '', emojiOpen: false, inputFocus: false,
    reactionChoices: ['❤️', '🥹', '😂', '😮', '🌷', '👍'],
    emojiChoices: ['🥹', '❤️', '🌷', '✨', '😊', '😭', '🫶', '🤍', '🌙', '☁️', '🍃', '🕯️', '📮', '💌', '🫂', '😌']
  },
  onShow() {
    this._active = true
    getApp().globalData.pendingChatGuide = false
    this.setData({ keyboardHeight: 0 })
    this.refresh(true)
  },
  onHide() { this.leave() },
  onUnload() {
    this.leave()
    if (this._recorder) {
      this._recorder.offStart(this._onRecordStart)
      this._recorder.offStop(this._onRecordStop)
      this._recorder.offError(this._onRecordError)
      this._recorder.offInterruptionBegin(this._onInterruption)
    }
    if (this._audio) this._audio.destroy()
  },
  leave() {
    this._active = false
    this._holding = false
    this._recordRequest = (this._recordRequest || 0) + 1
    this._discardRecording = true
    if (this._recorder && (this.data.recording || this._startingRecord)) this._recorder.stop()
    clearInterval(this._recordTimer)
    this.stopPlayback()
    this.setData({ keyboardHeight: 0, recording: false, authorizing: false })
  },
  async refresh(start) {
    const token = this._refreshToken = (this._refreshToken || 0) + 1
    try {
      const overview = await service.getOverview()
      if (token !== this._refreshToken) return
      // 建档没完成（或还没同意）就回到引导页；陪伴已结束的去档案库。
      if (overview.destination === '018') { wx.reLaunch({ url: '/pages/archive/archive' }); return }
      const onboarded = service.remote ? overview.hasGuest && overview.destination === '005' : (await service.getOnboarding()).step === 'done'
      if (!onboarded) { wx.reLaunch({ url: '/pages/onboarding/onboarding' }); return }
      if (start) await service.startChat()
      const [state, me, home] = await Promise.all([service.getChatState(), service.getMe(), Promise.resolve().then(() => service.getHomeData()).catch(() => ({}))])
      if (token !== this._refreshToken) return
      const subject = home.relationship || ''
      this.setData({ ready: true, me, subject, goals: (home.goals || []).slice(0, 3), greeting: home.greeting || '你好', care: home.care ? home.care.text : '',
        starters: [subject ? '又想起' + subject + '了' : '又想起 TA 了', '说说今天', '写几句话给' + (subject || 'TA')] })
      this.render(state)
      this.followUpGoal()
    } catch (error) { this.setData({ error: error.message }) }
  },
  // ---- 顶栏：陪伴 / 回忆 / 我的 / ＋ ----
  switchPane(event) { const pane = event.detail.key; this.setData({ pane, memoriesStamp: pane === 'memories' ? Date.now() : this.data.memoriesStamp }); if (pane === 'chat') this.followUpGoal() },
  openMe() { this.setData({ showMe: true, meStamp: Date.now() }) },
  // 收藏：进收藏页的洞洞板，三件挂件分别打开信箱/照片墙/时光相册
  openCollection() { wx.navigateTo({ url: '/pages/collection/collection' }) },
  closeMe() { this.setData({ showMe: false }) },
  meChanged(event) { this.setData({ me: event.detail }) },
  useStarter(event) {
    const text = this.data.starters[Number(event.currentTarget.dataset.index)]
    if (text.indexOf('写几句话给') === 0) { this.writeLetter(); return }
    this.submit({ text })
  },
  goalDone(event) { getApp().globalData.goalFollowUp = { text: event.detail.text } },
  // 今天的小事：放在陪伴页最上面，做到了点一下
  async reloadGoals() { try { const home = await Promise.resolve(service.getHomeData()); this.setData({ goals: (home.goals || []).slice(0, 3) }) } catch (_) {} },
  async toggleGoal(event) {
    const goal = this.data.goals.find(g => g.id === event.currentTarget.dataset.id)
    if (!goal || goal.done) return
    try {
      await service.completeGoal(goal.id)
      try { wx.vibrateShort({ type: 'medium' }) } catch (_) {}
      getApp().globalData.goalFollowUp = { text: goal.text }
      await this.reloadGoals()
      this.followUpGoal()
    } catch (error) { showError(error) }
  },
  writeLetter() { this.writeNote('写给' + (this.data.subject || 'TA') + '，不寄出', '想到什么就写什么，只有你能看到。') },
  addItem() { this.pickImage('item') },

  addGoal() {
    wx.showModal({ title: '定一件小事', editable: true, placeholderText: '比如：出门晒十分钟太阳', confirmText: '放进今天', success: async r => {
      if (!r.confirm || !(r.content || '').trim()) return
      try { await service.addGoal(r.content); wx.showToast({ title: '放进今天了', icon: 'none' }); this.setData({ memoriesStamp: Date.now() }) } catch (error) { showError(error) }
    } })
  },
  addPhoto() { this.pickImage('photo') },
  writeNote(title, placeholder) {
    const open = (draft, heading) => wx.showModal({ title: heading || title, editable: true, content: draft || '', placeholderText: placeholder, confirmText: '收好', success: async result => {
      if (!result.confirm || !(result.content || '').trim()) return
      try { await service.saveNote(result.content); wx.showToast({ title: '已经替你收好', icon: 'none' }) }
      catch (error) { open(result.content, error.code === 'DIARY_EXISTS' ? '今天已经写过一篇了' : '没能收好，再试一次？') }
    } })
    open('')
  },
  pickImage(kind) {
    wx.chooseMedia({ count: 1, mediaType: ['image'], sizeType: ['compressed'], success: result => {
      const file = result.tempFiles && result.tempFiles[0]
      if (!file) return
      wx.showModal({ title: kind === 'item' ? '这件物品是？' : '给这张照片起个名字', editable: true, placeholderText: kind === 'item' ? '比如：它的小围巾' : '比如：海边那天', confirmText: '收进回忆', success: async r => {
        if (!r.confirm) return
        const title = (r.content || '').trim()
        wx.showLoading({ title: '正在收进回忆', mask: true })
        try {
          if (kind === 'item') await service.uploadItem(file.tempFilePath, 'keep', title, '')
          else await service.uploadPhoto(file.tempFilePath, title, '')
          wx.hideLoading(); wx.showToast({ title: '收进回忆了', icon: 'none' })
          this.setData({ memoriesStamp: Date.now() })
        } catch (error) { wx.hideLoading(); showError(error) }
      } })
    } })
  },
  render(state) {
    const messages = state.messages.map((message, i, list) => Object.assign({}, message, {
      timeLabel: formatTime(message.createdAt), reaction: message.reaction || '',
      sameAsPrev: i > 0 && list[i - 1].role === message.role,
      isSticker: message.type === 'text' && isSticker(message.content)
    }))
    const d = new Date()
    this.setData({
      hasGuest: true, messages, guide: state.step, completed: state.completed, total: state.total,
      progress: state.total ? state.completed / state.total * 100 : 0, draftLimit: state.maxLength,
      choices: state.choices || null, locked: !!state.locked, error: '',
      dateLabel: d.getMonth() + 1 + '月' + d.getDate() + '日 ' + ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'][d.getDay()],
      scrollTarget: this.data.typing ? 'chat-typing' : (messages.length ? 'msg-' + messages[messages.length - 1].id : '')
    })
  },
  // 首页勾选完小目标后切过来：替用户说一句，AI 接着这件事聊。
  followUpGoal() {
    const app = getApp(), goal = app.globalData.goalFollowUp
    if (!goal || this.data.guide || this.data.saving) return
    app.globalData.goalFollowUp = null
    this.submit({ text: '我刚完成了「' + goal.text + '」。' })
  },
  readPrivacy() { wx.navigateTo({ url: '/pages/privacy/privacy' }) },
  viewProfile() { wx.navigateTo({ url: '/pages/profile/edit' }) },
  retry() { this.refresh(true) },
  onInput(event) { const draft = event.detail.value; this.setData({ draft, canSend: !!draft.trim() }) },
  keyboardChange(event) { this.setData({ keyboardHeight: event.detail.height || 0 }) },
  blurInput() {
    wx.hideKeyboard()
    if (Date.now() - (this._heldAt || 0) < 600) return // 长按松手时的点按不关回应条
    if (this.data.reactFor || this.data.emojiOpen) this.setData({ reactFor: '', emojiOpen: false })
  },
  // 双击气泡点 ❤️，长按弹出表情回应，点回应角标取消；回应只存在这台手机上
  bubbleTap(event) {
    if (Date.now() - (this._heldAt || 0) < 600) return
    const id = event.currentTarget.dataset.id, now = Date.now(), last = this._lastTap
    if (last && last.id === id && now - last.time < 320) { this._lastTap = null; this.setReaction(id, '❤️') } else this._lastTap = { id, time: now }
  },
  bubbleHold(event) {
    this._heldAt = Date.now()
    this.setData({ reactFor: event.currentTarget.dataset.id, emojiOpen: false })
    wx.vibrateShort({ type: 'light' })
  },
  react(event) { const { id, emoji } = event.currentTarget.dataset; this.setReaction(id, emoji) },
  clearReaction(event) { this.setReaction(event.currentTarget.dataset.id, null) },
  async setReaction(id, emoji) {
    this.setData({ reactFor: '' })
    try { await service.setReaction(id, emoji); this.render(await service.getChatState()) } catch (error) { showError(error) }
  },
  // 打开表情面板时收起键盘；再点键盘图标关面板、回到输入框
  toggleEmoji() {
    if (this.data.saving) return
    const open = !this.data.emojiOpen
    if (open) wx.hideKeyboard()
    this.setData({ emojiOpen: open, reactFor: '', inputFocus: !open })
  },
  inputBlur() { if (this.data.inputFocus) this.setData({ inputFocus: false }) },
  pickEmoji(event) {
    if (this.data.saving) return
    const draft = this.data.draft + event.currentTarget.dataset.emoji
    if (draft.length > this.data.draftLimit) return // 和输入框的字数上限按同一种方式计数
    this.setData({ draft, canSend: true })
  },
  toggleMode() {
    if (this.data.recording || this.data.authorizing || this.data.audioSaving || this.data.pendingAudio) return
    this.blurInput()
    this.setData({ mode: this.data.mode === 'text' ? 'voice' : 'text', keyboardHeight: 0 })
  },
  skipQuestion() {
    if (this.data.draft.trim() || this.data.pendingAudio) { wx.showToast({ title: '请先发送或清空正在编辑的内容', icon: 'none' }); return }
    if (this.data.guide) this.submit({ skip: true })
  },
  choose(event) {
    const choice = (this.data.choices || [])[Number(event.currentTarget.dataset.index)]
    if (choice) this.submit({ choice })
  },
  send() {
    if (!this.data.canSend) return
    this.setData({ emojiOpen: false })
    this.submit({ text: this.data.draft })
  },
  async submit(payload) {
    if (this.data.saving || this.data.audioSaving || this.data.recording || this.data.authorizing) return false
    const draft = this.data.draft
    if (this.data.pane !== 'chat') this.setData({ pane: 'chat' })
    this.setData({ saving: true, typing: true, draft: payload.text === draft ? '' : draft, canSend: payload.text === draft ? false : this.data.canSend })
    const update = () => Promise.resolve(service.getChatState()).then(state => { if (this._active !== false) this.render(state) })
    try {
      await service.sendChatMessage(payload, undefined, update)
      this.setData({ typing: false })
      await update()
      return true
    } catch (error) {
      // 消息已经留在对话里标成“未发送”时，不再把文字放回输入框，免得重复。
      if (payload.text === draft && !error.kept) this.setData({ draft, canSend: !!draft.trim() })
      this.setData({ typing: false })
      await update().catch(() => {})
      showError(error)
      return false
    } finally { this.setData({ saving: false, typing: false }) }
  },
  callHotline(event) { wx.makePhoneCall({ phoneNumber: String(event.currentTarget.dataset.phone), fail: () => {} }) },
  // 未发送的消息：点一下重发（同一个操作标识，后端不会重复处理），也可以删掉。
  retryFailed(event) {
    const id = event.currentTarget.dataset.id
    if (!service.retryMessage || this.data.saving) return
    wx.showActionSheet({
      itemList: ['重新发送', '删除这条'],
      success: async result => {
        if (result.tapIndex === 1) { await service.discardMessage(id); this.render(await service.getChatState()); return }
        this.setData({ saving: true, typing: true })
        const update = () => Promise.resolve(service.getChatState()).then(state => { if (this._active !== false) this.render(state) })
        try { await service.retryMessage(id, update) } catch (error) { showError(error) }
        this.setData({ saving: false, typing: false })
        await update().catch(() => {})
      }
    })
  },
  // 聊天里的卡片：小目标去首页；照片、物品拍下来放进收藏室；“写下来”存成日记。
  toolAction(event) {
    const message = this.data.messages.find(item => item.id === event.currentTarget.dataset.id)
    const tool = message && message.tool
    if (!tool) return
    if (tool.type === 'todo') {
      if (tool.added || !service.acceptTodoCard) return
      if (this._addingTodo) return
      this._addingTodo = true
      Promise.resolve(service.acceptTodoCard(message.id))
        .then(() => { wx.vibrateShort({ type: 'light' }); wx.showToast({ title: '放进今天的小事了', icon: 'none' }); this.reloadGoals(); return Promise.resolve(service.getChatState()).then(state => this.render(state)) })
        .catch(showError).then(() => { this._addingTodo = false })
      return
    }
    if (tool.type === 'note') {
      // 保存失败时把写好的字放回弹窗，不会丢草稿。
      const open = (draft, title) => wx.showModal({ title: title || tool.title, editable: true, content: draft || '', placeholderText: tool.note || '想到什么就写什么，只有你能看到。', confirmText: '收好', success: async result => {
        if (!result.confirm || !(result.content || '').trim()) return
        try { await service.saveNote(result.content); wx.showToast({ title: '已经替你收好', icon: 'none' }) }
        catch (error) { open(result.content, error.code === 'DIARY_EXISTS' ? '今天已经写过一篇了' : '没能收好，再试一次？') }
      } })
      open('')
      return
    }
    wx.chooseMedia({ count: 1, mediaType: ['image'], sizeType: ['compressed'], success: async result => {
      const file = result.tempFiles && result.tempFiles[0]
      if (!file) return
      wx.showLoading({ title: '正在收进回忆', mask: true })
      try {
        if (tool.type === 'item') await service.uploadItem(file.tempFilePath, tool.intent, tool.title, '')
        else await service.uploadPhoto(file.tempFilePath, tool.title, tool.note)
        wx.hideLoading(); wx.showToast({ title: '收进回忆了', icon: 'none' })
      } catch (error) { wx.hideLoading(); showError(error) }
    } })
  },
  setupRecorder() {
    if (this._recorder) return
    this._recorder = wx.getRecorderManager()
    this._onRecordStart = () => {
      this._startingRecord = false
      if (!this._holding || !this._active) { this._discardRecording = true; this._recorder.stop(); return }
      this.setData({ recording: true, authorizing: false, recordSeconds: 0 })
      this._recordTimer = setInterval(() => this.setData({ recordSeconds: Math.min(60, this.data.recordSeconds + 1) }), 1000)
    }
    this._onRecordStop = result => {
      clearInterval(this._recordTimer)
      this._startingRecord = false
      const discard = this._discardRecording || this.data.cancelRecording || !this._active
      this._holding = false
      this.setData({ recording: false, authorizing: false, cancelRecording: false })
      if (discard) return
      if (!result.tempFilePath || result.duration < 1000) { wx.showToast({ title: '说话时间太短，请至少录制 1 秒', icon: 'none' }); return }
      this.setData({ pendingAudio: { filePath: result.tempFilePath, duration: Math.min(60, Math.max(1, Math.round(result.duration / 1000))) } })
      // 松手即发送，不再二次确认；上滑可以取消。
      this.sendAudio()
    }
    this._onRecordError = () => {
      clearInterval(this._recordTimer); this._startingRecord = false; this._holding = false
      this.setData({ recording: false, authorizing: false, cancelRecording: false })
      if (this._active) wx.showToast({ title: '录音未成功，请检查麦克风权限后重试', icon: 'none' })
    }
    this._onInterruption = () => { this._discardRecording = true; this._holding = false; this._recorder.stop() }
    this._recorder.onStart(this._onRecordStart)
    this._recorder.onStop(this._onRecordStop)
    this._recorder.onError(this._onRecordError)
    this._recorder.onInterruptionBegin(this._onInterruption)
  },
  startRecording(event) {
    if (this.data.pendingAudio || this.data.saving || this.data.audioSaving || this.data.recording || this.data.authorizing) return
    if (!wx.getRecorderManager) { wx.showToast({ title: '当前环境暂不支持录音，请使用文字输入', icon: 'none' }); return }
    this.stopPlayback()
    this._holding = true; this._discardRecording = false
    const request = this._recordRequest = (this._recordRequest || 0) + 1
    this._touchY = event.touches && event.touches[0] ? event.touches[0].clientY : 0
    this._touchX = event.touches && event.touches[0] ? event.touches[0].clientX : 0
    if (!this._windowHeight) {
      try { this._windowHeight = (wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()).windowHeight } catch (_) { this._windowHeight = 800 }
    }
    this.setData({ authorizing: true, cancelRecording: false })
    wx.authorize({
      scope: 'scope.record',
      success: () => {
        if (request !== this._recordRequest) return
        if (!this._holding || !this._active) { this.setData({ authorizing: false }); return }
        try { this.setupRecorder(); this._startingRecord = true; this._recorder.start({ duration: 60000, sampleRate: 16000, numberOfChannels: 1, encodeBitRate: 48000, format: 'mp3' }) }
        catch (_) { this._startingRecord = false; this._holding = false; this.setData({ authorizing: false }); wx.showToast({ title: '录音暂不可用，请重试或使用文字', icon: 'none' }) }
      },
      fail: () => {
        if (request !== this._recordRequest) return
        this._holding = false; this.setData({ authorizing: false })
        if (!this._active) return
        wx.showModal({ title: '需要麦克风权限', content: '允许使用麦克风后，就可以按住说话。你也可以继续用文字聊天。', confirmText: '去设置', cancelText: '用文字', success: result => { if (result.confirm) wx.openSetting({}); else this.setData({ mode: 'text' }) } })
      }
    })
  },
  // 手指移动不做任何判断：滑到哪都不影响录音，松手就发送。
  // 之前「上滑取消」要求手指保持在按钮上，手一滑就中断，体验很差。
  moveRecording() {},
  finishRecording() {
    this._holding = false
    this._recordRequest = (this._recordRequest || 0) + 1
    if (this._recorder && (this.data.recording || this._startingRecord)) this._recorder.stop()
    else this.setData({ authorizing: false })
  },
  cancelRecordGesture() { this._discardRecording = true; this.finishRecording() },
  discardAudio() {
    if (this.data.audioSaving) return
    this.stopPlayback(); this.setData({ pendingAudio: null })
  },
  sendAudio() {
    if (!this.data.pendingAudio || this.data.audioSaving || this.data.saving) return
    const pending = this.data.pendingAudio
    this.stopPlayback(); this.setData({ audioSaving: true })
    const save = async filePath => {
      this.setData({ pendingAudio: null, audioSaving: false })
      const sent = await this.submit({ audio: { filePath, duration: pending.duration } })
      // 发送失败时把录音放回试听区，可以直接重发。
      if (!sent) this.setData({ pendingAudio: { filePath, duration: pending.duration, persisted: true } })
    }
    if (pending.persisted) { save(pending.filePath); return }
    wx.getFileSystemManager().saveFile({ tempFilePath: pending.filePath, success: result => save(result.savedFilePath), fail: () => { this.setData({ audioSaving: false }); wx.showToast({ title: '语音保存失败，录音仍在，请重试', icon: 'none' }) } })
  },
  playVoice(event) {
    const messageId = event.currentTarget.dataset.id
    const audio = messageId === 'pending' ? this.data.pendingAudio : (this.data.messages.find(message => message.id === messageId) || {}).audio
    if (!audio) return
    if (this.data.playingId === messageId) { this.stopPlayback(); return }
    this.stopPlayback()
    if (!this._audio) {
      this._audio = wx.createInnerAudioContext()
      this._audio.onEnded(() => this.setData({ playingId: '' }))
      this._audio.onError(() => { this.setData({ playingId: '' }); if (this._active) wx.showToast({ title: '这段语音暂时无法播放，请重试', icon: 'none' }) })
    }
    this._audio.src = audio.filePath; this.setData({ playingId: messageId }); this._audio.play()
  },
  stopPlayback() { if (this._audio) this._audio.stop(); this.setData({ playingId: '' }) }
})



