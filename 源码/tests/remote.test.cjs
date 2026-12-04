const { test, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const path = require('path')

let store, removedFiles, response, gets
const apiPath = path.resolve(__dirname, '../utils/api.js')
require.cache[apiPath] = { id: apiPath, filename: apiPath, loaded: true, exports: {
  currentUserId: () => 'u1', readAuth: () => (store.ma_auth ? 'token' : null), clearAuth: () => { delete store.ma_auth },
  post: async () => { if (response instanceof Error) throw response; return response }, del: async () => ({}), get: async url => (gets && gets[url.split('?')[0]]) || {}
} }
const service = require('../utils/remote-service')

beforeEach(() => {
  store = { ma_auth: 'token' }; removedFiles = []; gets = null
  global.wx = {
    getStorageSync: key => (key in store ? store[key] : ''), setStorageSync: (key, value) => { store[key] = value },
    removeStorageSync: key => { delete store[key] }, getStorageInfoSync: () => ({ keys: Object.keys(store) }),
    getFileSystemManager: () => ({ removeSavedFile: ({ filePath }) => removedFiles.push(filePath) })
  }
})

test('a relay letter the server refuses is reported as not sent', async () => {
  // 真实形状：后端把 ok:false 统一变成 422 OPERATION_REJECTED，原因在 message，敏感信息的 flags 在 detail 里。
  const rejected = (message, detail) => Object.assign(new Error(message), { code: 'OPERATION_REJECTED', status: 422, detail: Object.assign({ code: 'OPERATION_REJECTED', message }, detail) })
  response = rejected('你已经写过树洞信了')
  await assert.rejects(service.sendRelayLetter('我也曾以为过不去'), { code: 'LETTER_REJECTED', message: '你已经写过树洞信了', editable: false })
  response = rejected('检测到真实定位/联系方式等敏感信息,请去掉后再发', { flags: ['phone'] })
  await assert.rejects(service.sendRelayLetter('打我电话 13800000000'), { code: 'LETTER_REJECTED', editable: true })
  response = Object.assign(new Error('网络好像断开了'), { code: 'NETWORK' })
  await assert.rejects(service.sendRelayLetter('我也曾以为过不去'), { code: 'NETWORK' })
  response = { ok: true, status: 'pending_review' }
  assert.deepEqual(await service.sendRelayLetter('我也曾以为过不去'), { status: 'pending_review' })
})

test('deleting the account removes the saved avatar file and its key', async () => {
  store.ma_avatar_u1 = 'wxfile://usr/avatar.png'
  await service.deleteAccount()
  assert.deepEqual(removedFiles, ['wxfile://usr/avatar.png'])
  assert.equal('ma_avatar_u1' in store, false)
})

test('a reply to a stranger the server refuses is reported the same way as a relay letter', async () => {
  response = Object.assign(new Error('暂未满足回信条件'), { code: 'OPERATION_REJECTED', detail: { code: 'OPERATION_REJECTED' } })
  await assert.rejects(service.replyToStranger('L1', '慢慢来'), { code: 'LETTER_REJECTED', editable: false })
  response = { ok: true, reply_id: 'R1', status: 'pending_review' }
  assert.deepEqual(await service.replyToStranger('L1', '慢慢来'), { status: 'pending_review' })
})

test('treehole mail splits received replies from what the user wrote, and only peer replies can be reported', async () => {
  gets = {
    '/treehole/letters/u1': { letters: [{ letter_id: 'L1', status: 'published', content: '我也曾以为过不去', replies: [
      { reply_id: 'R1', content: '会好起来的', created_at: '2026-11-30T10:00:00', source: 'user' },
      { reply_id: 'R2', content: '我们在', created_at: '2026-11-30T11:00:00', source: 'operator' }] }] },
    '/treehole/replies/u1': { replies: [{ reply_id: 'R3', status: 'pending_review', content: '抱抱你', letter: { letter_id: 'L9', content: '别人的信' } }] }
  }
  const mail = await service.getTreeholeMail('C1')
  assert.deepEqual(mail.inbox.map(l => [l.title, l.replyId, l.seal]), [['一位陌生人的回信', 'R1', 'weekly'], ['Make Again 给你的回信', '', 'author']])
  assert.deepEqual(mail.outbox.map(l => [l.title, l.subtitle, l.box]), [['寄给陌生人的信', '已寄出', 'out'], ['我写给陌生人的回信', '审核中', 'out']])
  gets['/treehole/matches/u1'] = { eligible: true, matches: [{ letter_id: 'L9', content: '别人的信', summary: '摘要' }] }
  assert.deepEqual(await service.getStrangerLetters(), [{ id: 'L9', text: '别人的信', summary: '摘要' }])
})
