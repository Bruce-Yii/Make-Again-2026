const service = require('../../utils/service')
const { PROFILE_FIELDS, LOSS_TYPES } = require('../../utils/constants')
const { showError } = require('../../utils/ui')
Page({
  data: { fields: [], lossTypes: LOSS_TYPES, lossIndex: 0, saving: false, error: '', ready: false },
  async onLoad() {
    try {
      const profile = await service.getProfile()
      // 后端版只保存称呼、TA 的名字和离别类型；其余由 AI 在聊天里慢慢了解。
      const fields = PROFILE_FIELDS.filter(field => profile[field.key]).map(field => Object.assign({}, field, profile[field.key]))
      // 后端版：只能选三种离别，称呼不能“暂不分享”（它用来称呼你）。
      if (service.remote) this.setData({ lossTypes: LOSS_TYPES.filter(t => ['breakup', 'pet', 'relative'].indexOf(t.value) >= 0), noDecline: true })
      const types = this.data.lossTypes
      this.setData({ fields, lossIndex: Math.max(0, types.findIndex(t => t.value === profile.lossType.value)), ready: true })
    } catch (error) { this.setData({ error: error.message }) }
  },
  changeType(event) {
    const index = Number(event.detail.value)
    const at = this.data.fields.findIndex(field => field.key === 'lossType')
    this.setData({ lossIndex: index, ['fields[' + at + '].value']: this.data.lossTypes[index].value }); this._dirty = true
  },
  onInput(event) {
    const index = Number(event.currentTarget.dataset.index)
    this.setData({ ['fields[' + index + '].value']: event.detail.value }); this._dirty = true
  },
  toggleDecline(event) {
    const index = Number(event.currentTarget.dataset.index)
    this.setData({ ['fields[' + index + '].declined']: event.detail.value }); this._dirty = true
  },
  async save() {
    if (!this.data.ready || this.data.saving) return
    this.setData({ saving: true })
    const profile = {}
    this.data.fields.forEach(field => { profile[field.key] = { value: field.value, declined: field.declined, voiceMessageId: field.voiceMessageId } })
    try {
      await service.saveProfile(profile); this._dirty = false
      wx.showToast({ title: '已保存', icon: 'success' })
      wx.navigateBack({ fail: () => wx.reLaunch({ url: '/pages/chat/chat' }) })
    } catch (error) { showError(error); this.setData({ saving: false }) }
  },
  cancel() {
    const back = () => wx.navigateBack({ fail: () => wx.reLaunch({ url: '/pages/chat/chat' }) })
    if (!this._dirty) { back(); return }
    wx.showModal({ title: '放下这次修改？', content: '未保存的修改会丢弃，之前的记录会保留。', confirmText: '放下修改', cancelText: '继续填写', success: result => { if (result.confirm) back() } })
  }
})
