// 回忆：我们的故事 / 这段时间的你 / 信箱 / 照片和物品。stamp 变了就重新加载。
// 只放有意义的东西：你说过的关于 TA 的具体回忆、每周的变化、写给你和你写下的信、留下的照片物件。
const service = require('../../utils/service')
const STORY_PREVIEW = 6
const LETTER_PREVIEW = 3
const TILTS = [-1.2, 0.8, -0.4, 1.4, -1.6, 0.5]
// 每封信、每张照片固定一个轻微倾斜和一枚邮票，按顺序轮换，刷新后不跳。
function dress(list) { return list.map((x, i) => Object.assign({ tilt: TILTS[i % TILTS.length], stamp: i % 4 }, x)) }
function weekLabel(week, index) {
  if (index === 0) return '这一周'
  if (index === 1) return '上一周'
  const d = new Date(week.replace(/-/g, '/'))
  return (d.getMonth() + 1) + '月' + d.getDate() + '日那周'
}
function weekLine(w, prev) {
  const parts = ['说了 ' + w.count + ' 次心里话']
  if (w.score != null && prev && prev.score != null) {
    const diff = w.score - prev.score
    parts.push(diff >= 6 ? '比前一周轻松一些' : diff <= -6 ? '比前一周难熬一些，没关系' : '和前一周差不多')
  }
  return parts.join(' · ')
}
Component({
  properties: { stamp: { type: Number, value: 0, observer: 'load' } },
  data: { loading: true, error: '', subject: '', story: [], storyAll: false, storyCount: 0, weeks: [], inboxCount: 0, outboxCount: 0, inboxShown: [], outboxShown: [], inboxAll: false, outboxAll: false, LETTER_PREVIEW, gallery: [], reading: null },
  lifetimes: { attached() { this.load() } },
  methods: {
    async load() {
      try {
        const m = await service.getMemories()
        const gallery = (m.photos || []).map(p => Object.assign({}, p, { kind: 'photo' })).concat((m.items || []).map(p => Object.assign({}, p, { kind: 'item' })))
          .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).map((g, i) => Object.assign({ tilt: TILTS[(i + 2) % TILTS.length] * 1.6 }, g))
        const raw = m.weeks || []
        const weeks = raw.slice(0, 4).map((w, i) => ({ key: w.week, label: weekLabel(w.week, i), line: weekLine(w, raw[i + 1]) }))
        const story = (m.story || []).map((s, i) => Object.assign({ id: 's' + i, day: s.date ? s.date.slice(5).replace('-', '.') : '' }, s))
        this._story = story
        this.setData({ loading: false, error: '', subject: m.relationship || '', storyCount: story.length, story: this.data.storyAll ? story : story.slice(0, STORY_PREVIEW), weeks, gallery })
        const letters = m.letters || []
        const mine = l => l.kind === 'note' || l.box === 'out'
        this.setLetters(dress(letters.filter(l => !mine(l))), dress(letters.filter(mine)))
      } catch (error) { this.setData({ loading: false, error: error.message || '暂时没能加载' }) }
    },
    toggleStory() { const all = !this.data.storyAll; this.setData({ storyAll: all, story: all ? this._story : this._story.slice(0, STORY_PREVIEW) }) },
    // 界面只拿信封上要显示的字段，正文留在组件内存里，点开时按编号取。
    setLetters(inbox, outbox) {
      if (inbox) { this._inbox = inbox; this._outbox = outbox }
      const d = this.data
      const env = list => list.map(l => ({ id: l.id, kind: l.kind, seal: l.seal || l.kind, title: l.title, subtitle: l.subtitle, tilt: l.tilt, stamp: l.stamp }))
      this.setData({ inboxCount: this._inbox.length, outboxCount: this._outbox.length, inboxShown: env(d.inboxAll ? this._inbox : this._inbox.slice(0, LETTER_PREVIEW)), outboxShown: env(d.outboxAll ? this._outbox : this._outbox.slice(0, LETTER_PREVIEW)) })
    },
    toggleLetters(event) {
      const key = event.currentTarget.dataset.group + 'All'
      this.setData({ [key]: !this.data[key] })
      this.setLetters()
    },
    openLetter(event) {
      const letter = (this._inbox || []).concat(this._outbox || []).find(l => l.id === event.currentTarget.dataset.id)
      if (!letter) return
      if (letter.kind === 'author') { wx.navigateTo({ url: '/pages/letter/letter' }); return }
      this.setData({ reading: letter })
    },
    closeLetter() { this.setData({ reading: null }) },
    // 陌生人的回信：可以举报（同时不再收到对方的信），也可以只是不再收到。
    reportReply() {
      const reading = this.data.reading
      if (!reading || !reading.replyId) return
      wx.showModal({ title: '举报这封回信', editable: true, placeholderText: '说说原因（可不填）', confirmText: '举报', confirmColor: '#B4687A',
        success: async result => {
          if (!result.confirm) return
          try { await service.reportTreehole({ replyId: reading.replyId }, (result.content || '').trim() || '用户举报回信'); this.afterBlock('已举报，不会再收到 TA 的信') } catch (error) { wx.showToast({ title: error.message || '没能提交，请再试一次', icon: 'none' }) }
        } })
    },
    blockReply() {
      const reading = this.data.reading
      if (!reading || !reading.replyId) return
      wx.showModal({ title: '不再收到 TA 的信？', content: '这封回信会收起来，之后也不会再收到这位写信人的信。', confirmText: '不再收到', confirmColor: '#81728F',
        success: async result => {
          if (!result.confirm) return
          try { await service.blockTreehole({ replyId: reading.replyId }); this.afterBlock('不会再收到 TA 的信了') } catch (error) { wx.showToast({ title: error.message || '没能完成，请再试一次', icon: 'none' }) }
        } })
    },
    afterBlock(title) { this.setData({ reading: null }); wx.showToast({ title, icon: 'none' }); this.load() },
    writeLetter() { this.triggerEvent('writeletter') },
    preview(event) {
      const urls = this.data.gallery.map(g => g.image).filter(Boolean)
      const current = event.currentTarget.dataset.src
      if (current) wx.previewImage({ urls, current })
    },
    addPhoto() { this.triggerEvent('addphoto') },
    addItem() { this.triggerEvent('additem') }
  }
})
