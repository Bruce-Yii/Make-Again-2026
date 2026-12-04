// 前后端联调脚本：在 Node 里模拟小程序的 wx 接口，直接调用本机后端，走一遍完整旅程。
// 用法：先在 backend/ 启动 uvicorn（mock 模式即可），再运行
//   node scripts/e2e-remote.cjs [http://127.0.0.1:8000/api]
const assert = require('node:assert/strict')
const base = process.argv[2] || 'http://127.0.0.1:8000/api'
const store = new Map([['ma_api_base', base]])
let codeSeq = Date.now()

global.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
  getStorageSync: key => (store.has(key) ? store.get(key) : ''),
  setStorageSync: (key, value) => store.set(key, JSON.parse(JSON.stringify(value))),
  removeStorageSync: key => store.delete(key),
  getStorageInfoSync: () => ({ keys: [...store.keys()] }),
  getFileSystemManager: () => ({ removeSavedFile() {} }),
  login: ({ success }) => setTimeout(() => success({ code: 'e2e-' + codeSeq }), 0),
  request({ url, method, data, header, success, fail }) {
    if (!["GET", "POST", "PUT", "DELETE", "OPTIONS", "HEAD"].includes(method)) throw new Error("wx.request does not support " + method)
    const isGet = method === 'GET'
    fetch(url, { method, headers: header, body: isGet || data === undefined ? undefined : JSON.stringify(data) })
      .then(async res => { const text = await res.text(); let body = text; try { body = JSON.parse(text) } catch (_) {} success({ statusCode: res.status, data: body }) })
      .catch(err => fail({ errMsg: String(err) }))
  },
  uploadFile({ url, formData, header, success, fail }) {
    const form = new FormData()
    Object.entries(formData || {}).forEach(([k, v]) => form.append(k, v))
    // 1x1 PNG
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
    form.append('file', new Blob([png], { type: 'image/png' }), 'a.png')
    fetch(url, { method: 'POST', headers: header, body: form })
      .then(async res => success({ statusCode: res.status, data: await res.text() })).catch(err => fail({ errMsg: String(err) }))
  }
}

const service = require('../utils/remote-service')
const log = (...args) => console.log('·', ...args)
const ANSWERS = [
  '它叫豆豆，是一只柯基，陪了我十二年，从我高中一直到工作。',
  '上个月走的，肾衰竭。最后那几天我一直在医院陪着它。',
  '最难受的是回家开门的时候，没有它跑过来了。我总觉得是我没早点发现它生病。',
  '我希望能不那么自责吧，也想好好记住它，而不是只记得最后那段日子。',
  '朋友们会安慰我，但我觉得他们不太懂，毕竟只是一只狗。',
  '睡得不太好，吃饭也没什么胃口，上班的时候还好。',
  '最开心的是周末带它去海边，它特别喜欢追浪。'
]
const lastAssistant = state => [...state.messages].reverse().find(m => m.role === 'assistant')

;let transcript = []
;(async () => {
  assert.equal((await service.getOverview()).hasGuest, false)
  const boot = await service.boot()
  log('boot destination', boot.destination)
  await service.acceptConsent()
  await service.startChat()
  let state = await service.getChatState()
  assert.equal(state.stage, 'nickname'); log('Q:', lastAssistant(state).content.split('\n')[0])

  await service.sendChatMessage({ text: '小岚' })
  state = await service.getChatState(); assert.equal(state.stage, 'who'); log('Q:', lastAssistant(state).content.split('\n')[1])

  await service.sendChatMessage({ text: '陪了我十二年的狗狗' })
  state = await service.getChatState(); log('stage after who:', state.stage)
  if (state.stage === 'type') {
    assert.ok(state.choices && state.choices.length === 3)
    await service.sendChatMessage({ choice: state.choices[1] })
    state = await service.getChatState()
  }
  assert.equal(state.stage, 'subject')
  await service.sendChatMessage({ text: '豆豆' })
  state = await service.getChatState(); assert.equal(state.stage, 'interview'); log('interview Q:', lastAssistant(state).content.slice(0, 40))

  await assert.rejects(service.sendChatMessage({ text: '😊😊' }), { code: 'EMOJI_ONLY' }); log('emoji-only interview answer blocked')
  for (let i = 0; i < 30 && state.stage === 'interview'; i++) {
    await service.sendChatMessage(i === 3 ? { skip: true } : { text: ANSWERS[i % ANSWERS.length] })
    state = await service.getChatState()
  }
  log('after interview stage:', state.stage, 'progress', state.completed + '/' + state.total)
  assert.equal(state.stage, 'report')
  if (process.env.E2E_DEBUG) console.log(JSON.stringify(state.messages.slice(-4), null, 1))
  const report = state.messages.find(m => m.type === 'report'); assert.ok(report && report.report.title); log('report title:', report.report.title)
  await service.sendChatMessage({ choice: state.choices[0] })
  state = await service.getChatState(); assert.equal(state.stage, 'main'); assert.equal(state.step, null)

  await service.sendChatMessage({ text: '今天路过它常去的公园，有点难受。我不知道怎么才能不想它。' })
  state = await service.getChatState(); log('AI:', lastAssistant(state).content.slice(0, 50), lastAssistant(state).tool ? '(带卡片 ' + lastAssistant(state).tool.type + ')' : '')

  await service.sendChatMessage({ text: '晚上一个人的时候特别难熬，总想翻它的照片。' })
  state = await service.getChatState(); log('AI:', lastAssistant(state).content.slice(0, 50), lastAssistant(state).tool ? '(带卡片 ' + lastAssistant(state).tool.type + ')' : '')
  transcript = state.messages.slice()
  const reacted = lastAssistant(state).id
  await service.setReaction(reacted, '🥹')
  assert.equal((await service.getChatState()).messages.find(m => m.id === reacted).reaction, '🥹'); log('reaction saved on message')
  const todoCard = state.messages.find(m => m.tool && m.tool.type === 'todo')
  if (todoCard) { await service.acceptTodoCard(todoCard.id); log('todo card accepted:', todoCard.tool.tasks.join(' / ')) }
  const home = await service.getHomeData()
  log('home:', home.greeting, 'days', home.days, 'goals', home.goals.length, 'care', !!home.care, 'mood days', home.mood.filter(m => m.level).length)
  if (todoCard) assert.ok(home.goals.length > 0, 'accepted goals should appear on home')
  if (home.goals[0]) { await service.completeGoal(home.goals[0].id); log('goal done'); assert.ok((await service.getHomeData()).goals.some(g => g.done)) }

  const profile = await service.getProfileData()
  log('profile:', profile.nickname, profile.relationship, 'messages', profile.messageCount, 'kind', profile.farewellKind)
  assert.equal(profile.farewellKind, 'pet')

  await service.uploadPhoto('x.png', '和豆豆在海边', '那天风很大').then(() => log('photo uploaded'), e => log('photo upload failed:', e.message))

  const farewell = await service.getFarewellData()
  log('farewell:', farewell.kind, farewell.name, 'memories', farewell.memories.length, 'letter lines', farewell.letter.length)
  await service.sendRelayLetter('给还在路上的你：慢慢来。').then(() => log('relay sent'), e => log('relay failed (ok):', e.message))
  await service.endJourney({ kind: 'pet', keepMemories: true })
  assert.equal(await service.getArchiveMode(), true)
  const archives = await service.listArchives()
  assert.equal(archives.length, 1); log('archive:', archives[0].title, archives[0].range, 'keep', archives[0].keepUntil, 'left', archives[0].daysLeft)

  await service.startNewJourney()
  assert.equal(await service.getArchiveMode(), false)
  await service.startChat(); state = await service.getChatState(); log('new journey stage:', state.stage)
  assert.equal(state.stage, 'who', 'nickname carries over, so the new journey starts at "who"')

  if (process.env.E2E_DELETE !== '0') {
    assert.ok([...store.keys()].some(k => k.startsWith('ma_chat_') && k.endsWith('_' + archives[0].id)), 'archived journey still has a local chat cache before deletion')
    await service.deleteArchive(archives[0].id); log('archive deleted, remaining', (await service.listArchives()).length)
    assert.ok(![...store.keys()].some(k => k.endsWith('_' + archives[0].id)), 'deleting an archive wipes its local chat cache and reactions')
    await service.deleteAccount(); log('account deleted')
    // 同一个微信重新登录：不能再看到任何旧内容。
    codeSeq = codeSeq  // 同一 code → 同一 openid
    assert.equal([...store.keys()].filter(k => k.startsWith('ma_chat_')).length, 0, 'local chat cache must be wiped')
    assert.ok(![...store.values()].some(v => JSON.stringify(v).includes('🥹')), 'reactions must be wiped with the account')
    await service.boot(); await service.acceptConsent(); await service.startChat()
    const again = await service.getChatState()
    assert.equal(again.stage, 'nickname'); assert.ok(!again.messages.some(m => m.role === 'user'), 'no old messages after re-login')
    assert.equal((await service.listArchives()).length, 0)
    log('re-login after deletion starts clean')
  }
  const fs = require('node:fs')
  fs.writeFileSync('/tmp/ma-e2e-transcript.md', transcript.map(m => (m.role === 'user' ? '**我**：' : '**AI**：') + (m.type === 'report' ? '[报告] ' + JSON.stringify(m.report) : m.content) + (m.tool ? '\n  [卡片] ' + JSON.stringify(m.tool) : '')).join('\n\n'))
  console.log('E2E PASS (transcript: /tmp/ma-e2e-transcript.md)')
})().catch(error => { console.error('E2E FAIL', error.code || '', error.message, error.detail || ''); process.exit(1) })
