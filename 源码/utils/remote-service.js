// 后端版数据层：和 local-service.js 同名同形的函数，全部返回 Promise。
// 页面统一 `await service.xxx()`，本地版的同步返回值同样可以 await。
const api = require('./api')
const { LOSS_TYPES, PROFILE_FIELDS, AUTHOR_LETTER } = require('./constants')
const local = require('./local-service')
const { isEmojiOnly, EMOJI_ONLY_TIP } = require('./emoji')

const CONSENT_KEY = 'ma_consent'
const LETTER_KEY = 'ma_letter_read'
const CARE_KEY = 'ma_care'
const DAY = 86400000
const CACHE_LIMIT = 240
const KIND_LABEL = { breakup: '一段感情', pet: '我的小伙伴', relative: '想念的人', '': '一段旅程' }
const KIND_NAME = { breakup: 'TA', pet: '小家伙', relative: '亲人' }
const LOSS_FOR_INTERVIEW = { breakup: 'breakup', pet: 'pet', relative: 'loved_one' }
const TYPE_CHOICES = [
  { value: 'breakup', label: '一段感情' },
  { value: 'pet', label: '离开的小动物' },
  { value: 'relative', label: '离开的亲人' }
]

function fail(code, message) { throw Object.assign(new Error(message), { code }) }
function read(key, fallback) { try { const v = wx.getStorageSync(key); return v === '' || v === undefined || v === null ? fallback : v } catch (_) { return fallback } }
function write(key, value) { try { wx.setStorageSync(key, value) } catch (_) {} }
function uid() { return api.currentUserId() }
function id(prefix) { return prefix + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8) }
function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)) }
function pad(n) { return String(n).padStart(2, '0') }
function dayKey(ms) { const d = new Date(ms); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) }
function formatDate(ms) { const d = new Date(ms); return d.getFullYear() + '.' + pad(d.getMonth() + 1) + '.' + pad(d.getDate()) }
function parseTime(text) {
  if (!text) return 0
  // 后端：ISO 带 Z 是 UTC；"YYYY-MM-DD HH:MM" 已是东八区本地时间。
  if (/Z$/.test(text)) return Date.parse(text)
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(text)
  return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5]).getTime() : Date.parse(text) || 0
}
function excerpt(text, size) { const clean = String(text || '').replace(/\s+/g, ' ').trim(); return clean.length > size ? clean.slice(0, size) + '…' : clean }
function normalizeType(value) { return value === 'friend' ? 'breakup' : (['breakup', 'pet', 'relative'].indexOf(value) >= 0 ? value : '') }

// ---- 状态缓存：同一屏内多处读取只请求一次 ----
let stateCache = null
async function getState(force) {
  if (!force && stateCache && Date.now() - stateCache.at < 4000) return stateCache.data
  const data = await api.get('/state')
  stateCache = { at: Date.now(), data }
  return data
}
function setState(data) { if (data && data.user_id) stateCache = { at: Date.now(), data } ; return data }
function currentCompanion(state) { return (state.companions || []).find(c => c.id === state.current_companion_id) || null }
function hasConsent() { return !!read(CONSENT_KEY, null) }

// ---- 启动、同意、信件 ----
async function acceptConsent() {
  write(CONSENT_KEY, { version: 'server-v1', at: Date.now() })
  await api.ensureLogin()
  await getState(true)
  return getOverview()
}
async function getOverview() {
  const letterRead = !!read(LETTER_KEY, false)
  if (!hasConsent()) return { letterRead, hasGuest: false, journey: null, messageCount: 0, profileCount: 0 }
  const state = await getState()
  const type = normalizeType(state.relationship_type)
  return {
    letterRead: letterRead || state.first_letter_status === 'opened', hasGuest: true, destination: state.destination,
    journey: { id: state.current_companion_id, status: state.archived_at ? 'archived' : 'active' },
    lossLabel: (LOSS_TYPES.find(t => t.value === type) || LOSS_TYPES[0]).label,
    nickname: state.nickname || '', messageCount: 0, profileCount: 0
  }
}
// 登录页用：微信登录后决定去哪（已归档 → 档案库）。
async function boot() {
  await api.ensureLogin()
  const state = await getState(true)
  return { destination: state.destination, letterRead: !!read(LETTER_KEY, false) || state.first_letter_status === 'opened' }
}
function markLetterRead() {
  write(LETTER_KEY, true)
  if (hasConsent()) api.patch('/state', { first_letter_status: 'opened' }).then(setState, () => {})
}
async function getArchiveMode() {
  if (!isLoggedIn()) return false
  const state = await getState()
  return state.destination === '018'
}

// ---- 聊天：本机缓存一份对话（含语音文件路径、卡片），后端是事实源 ----
// 每段旅程一份缓存：换旅程、换账号都不会读到别人的对话。
function chatKey(cid) { return 'ma_chat_' + uid() + '_' + (cid || 'none') }
function readChat(cid) {
  const chat = read(chatKey(cid), null) || { stage: '', messages: [], interview: null }
  chat.cid = cid
  return chat
}
function saveChat(chat) {
  if (chat.messages.length > CACHE_LIMIT) chat.messages = chat.messages.slice(-CACHE_LIMIT)
  write(chatKey(chat.cid), chat)
}
// 删掉一份对话缓存：消息、表情回应和本地保存的录音一起清掉。
function removeChat(key) {
  const chat = read(key, null)
  ;((chat && chat.messages) || []).forEach(m => { if (m.audio && m.audio.filePath) { try { wx.getFileSystemManager().removeSavedFile({ filePath: m.audio.filePath, fail() {} }) } catch (_) {} } })
  try { wx.removeStorageSync(key) } catch (_) {}
}
function removeChats(userId) {
  let keys = []
  try { keys = wx.getStorageInfoSync().keys || [] } catch (_) {}
  keys.filter(key => key.indexOf('ma_chat_' + userId) === 0).forEach(removeChat)
}
function isLoggedIn() { return !!api.readAuth() }
function push(chat, message) {
  const item = Object.assign({ id: id(message.role === 'user' ? 'm' : 'a'), type: 'text', createdAt: Date.now() }, message)
  chat.messages.push(item)
  return item
}
const GREETING = '你好呀，很高兴在这里遇见你。\n这里没有标准答案，也不用急着把话说完整。我们先慢慢认识一下。'
const PROMPTS = {
  nickname: { text: '你希望我怎么称呼你？\n一个喜欢的昵称就好。', placeholder: '告诉我一个你喜欢的称呼…', max: 24 },
  who: { text: '这段时间，让你放不下的，是谁呢？\n可以说说 TA 和你的关系。', placeholder: '比如：在一起三年的前任 / 陪了我十年的狗狗…', max: 500 },
  type: { text: '谢谢你告诉我。为了更好地陪你，想确认一下，这是哪一种离别？', placeholder: '也可以直接打字告诉我…', max: 200 },
  subject: { text: '你平时怎么称呼 TA？\n一个昵称或称谓就好，之后我会这样提起 TA。', placeholder: '比如：阿杰 / 豆豆 / 外婆', max: 24 },
  report: { text: '', placeholder: '', max: 0 }
}
// 根据后端状态推算建档进行到哪一步。
function stageFor(state, chat) {
  if (state.destination === '005' || state.destination === '018') return 'main'
  if (state.destination === '004') return 'report'
  if (state.destination === '003' || (state.interview && state.interview.session_id)) return 'interview'
  if (!state.nickname) return 'nickname'
  if (!normalizeType(state.relationship_type)) return chat.stage === 'type' ? 'type' : 'who'
  if (!state.subject_name && chat.stage !== 'interview') return 'subject'
  return 'interview'
}
const STAGE_ORDER = ['nickname', 'who', 'type', 'subject', 'interview', 'report']

async function hydrateHistory(chat) {
  try {
    const days = await api.get('/chat/history/' + uid() + '/days')
    const latest = (days.days || [])[0]
    if (!latest) return
    const page = await api.get('/chat/history/' + uid() + '/day/' + latest.date)
    ;(page.messages || []).forEach(m => chat.messages.push({ id: 'h' + m.id, role: m.role === 'user' ? 'user' : 'assistant', type: 'text', content: m.content, createdAt: parseTime(m.ts) }))
  } catch (_) {}
}

async function askNext(chat, state) {
  const stage = stageFor(state, chat)
  chat.stage = stage
  if (stage === 'main') return
  if (stage === 'interview') {
    // 以服务端的访谈为准：换过设备、开过新旅程时，本机记的旧访谈作废。
    const serverId = state.interview && state.interview.session_id
    let interview = chat.interview
    if (serverId && (!interview || interview.session_id !== serverId)) interview = chat.interview = { session_id: serverId, covered: 0, total: 7 }
    if (!interview || !interview.session_id) {
      const type = normalizeType(state.relationship_type) || 'breakup'
      const started = await api.post('/interview/start', { loss_type: LOSS_FOR_INTERVIEW[type] })
      interview = chat.interview = { session_id: started.session_id, covered: (started.progress && started.progress.covered) || 0, total: (started.progress && started.progress.total) || 7, dimension: started.dimension_key || '' }
      if (started.question) push(chat, { role: 'assistant', content: started.question, guideKey: 'interview' })
      return
    }
    const progress = await api.get('/interview/' + interview.session_id)
    if (progress.progress) { interview.covered = progress.progress.covered; interview.total = progress.progress.total || interview.total }
    if (progress.dimension_key) interview.dimension = progress.dimension_key
    const lastAsk = [...chat.messages].reverse().find(m => m.role === 'assistant')
    if (progress.question && (!lastAsk || lastAsk.content !== progress.question)) push(chat, { role: 'assistant', content: progress.question, guideKey: 'interview' })
    return
  }
  if (stage === 'report') { await showReport(chat); return }
  const prompt = PROMPTS[stage]
  const last = chat.messages[chat.messages.length - 1]
  if (!last || last.guideKey !== stage) {
    let text = prompt.text
    if (stage === 'who' && state.nickname) text = '好的，' + state.nickname + '，很高兴认识你。\n' + text
    push(chat, { role: 'assistant', content: text, guideKey: stage, choices: stage === 'type' ? TYPE_CHOICES : null })
  }
}

// 报告卡片和“开始吧”按钮分开去重：按钮丢了（比如上次确认失败）也能补回来。
async function showReport(chat) {
  if (!chat.messages.some(m => m.type === 'report')) {
    const report = await api.get('/initial-report/' + uid()).catch(() => ({}))
    if (report.title || report.summary) push(chat, { role: 'assistant', type: 'report', content: report.summary || '', report: { title: report.title || '写给你的第一页', keywords: report.keywords || [], quote: report.quote || '', summary: report.summary || '' } })
    else if (!chat.messages.some(m => m.guideKey === 'report-pending')) push(chat, { role: 'assistant', guideKey: 'report-pending', content: '这份报告还要再整理一会儿。不用等它，我们可以先聊着，整理好了它会出现在收藏室的信件里。' })
  }
  const last = chat.messages[chat.messages.length - 1]
  if (!(last && last.guideKey === 'report' && last.choices)) push(chat, { role: 'assistant', content: '这是我对你的第一份了解，不一定准确，往后我们慢慢修正它。\n准备好了，我们就开始吧。', guideKey: 'report', choices: [{ value: 'enter', label: '好，我们开始吧' }] })
}

async function startChat() {
  if (!hasConsent()) return
  const state = await getState(true)
  const chat = readChat(state.current_companion_id)
  // 发送途中被关掉的消息：标成“未发送”，让用户点一下重发。
  chat.messages.forEach(m => { if (m.pending && Date.now() - m.createdAt > 120000) { m.pending = false; m.failed = true } })
  if (!chat.messages.length) {
    if (state.destination === '005') await hydrateHistory(chat)
    else push(chat, { role: 'assistant', content: GREETING, guideKey: 'welcome' })
  }
  await askNext(chat, state)
  saveChat(chat)
}

async function getChatState() {
  const state = await getState()
  const chat = readChat(state.current_companion_id)
  const stage = chat.stage || 'main'
  const onboarding = stage !== 'main'
  const prompt = PROMPTS[stage]
  const interview = chat.interview || {}
  const index = Math.max(0, STAGE_ORDER.indexOf(stage))
  const completed = stage === 'interview' ? 4 + (interview.covered || 0) : stage === 'report' ? 4 + (interview.total || 7) : index
  const total = 4 + (interview.total || 7)
  const last = chat.messages[chat.messages.length - 1]
  return {
    messages: chat.messages, stage,
    step: onboarding ? { key: stage, placeholder: prompt ? prompt.placeholder : '慢慢说，我在听…', skippable: stage === 'interview' || stage === 'subject' } : null,
    choices: last && last.choices && last.role === 'assistant' ? last.choices : null,
    completed: Math.min(completed, total), total, maxLength: prompt && prompt.max ? prompt.max : 2000,
    locked: stage === 'report'
  }
}

async function transcribe(audio) {
  const result = await api.upload('/speech/recognize', audio.filePath, {}, { name: 'file' })
  const text = (result.text || '').trim()
  if (!text) fail('EMPTY_TRANSCRIPT', '这段语音我没听清，可以再说一次，或者打字告诉我。')
  return text
}

// 发送一条：建档阶段按步骤走，主聊天走 /chat。onProgress 用来在长等待中途刷新界面。
// 每条消息带固定的 opId 作为 request_id：网络断了重发时，后端认得是同一次操作，不会重复处理。
async function sendChatMessage(payload, clientId, onProgress) {
  if (!payload || typeof payload !== 'object') fail('EMPTY_MESSAGE', '可以先写一点想说的话。')
  const state = await getState(true)
  const chat = readChat(state.current_companion_id)
  const stage = chat.stage || stageFor(state, chat)
  let text = typeof payload.text === 'string' ? payload.text.trim() : ''
  const choice = payload.choice
  if (payload.audio) text = await transcribe(payload.audio)
  if (payload.skip) text = stage === 'subject' ? '先不说名字' : '这个问题我想先跳过'
  if (choice) text = choice.label
  if (!text) fail('EMPTY_MESSAGE', '可以先写一点想说的话。')
  if (stage !== 'main' && !payload.skip && !choice && !payload.audio && isEmojiOnly(text)) fail('EMOJI_ONLY', EMOJI_ONLY_TIP)
  const prev = chat.messages[chat.messages.length - 1]
  const prevChoices = prev && prev.choices
  const userMessage = push(chat, Object.assign({ role: 'user', content: text, pending: true, opId: api.newRequestId(), stage, skip: !!payload.skip, choice: choice || null },
    payload.audio ? { type: 'voice', audio: { filePath: payload.audio.filePath, duration: payload.audio.duration } } : {}))
  if (prevChoices) prev.choices = null
  saveChat(chat); onProgress && onProgress()
  return deliver(chat, state, userMessage, onProgress, prev, prevChoices)
}
// 表情回应存在本机这段对话的缓存里，删对话、删账号时一起清掉。
async function setReaction(messageId, emoji) {
  const state = await getState()
  const chat = readChat(state.current_companion_id)
  const message = chat.messages.find(m => m.id === messageId)
  if (!message) return
  if (!emoji || message.reaction === emoji) delete message.reaction; else message.reaction = emoji
  saveChat(chat)
}
async function deliver(chat, state, userMessage, onProgress, prev, prevChoices) {
  const payload = { text: userMessage.content, skip: userMessage.skip, choice: userMessage.choice }
  try {
    if (userMessage.stage === 'main') await sendMain(chat, state, userMessage.content, userMessage.opId)
    else await sendOnboarding(chat, state, userMessage.stage, userMessage.content, payload, onProgress, userMessage.opId)
  } catch (error) {
    // 发送失败：消息留在原处标成“未发送”，点一下用同一个 opId 重发；选项按钮也还原。
    userMessage.pending = false; userMessage.failed = true
    if (prev && prevChoices) prev.choices = prevChoices
    saveChat(chat)
    error.kept = true
    throw error
  }
  userMessage.pending = false; userMessage.failed = false
  saveChat(chat)
  return userMessage
}
async function retryMessage(messageId, onProgress) {
  const state = await getState(true)
  const chat = readChat(state.current_companion_id)
  const message = chat.messages.find(m => m.id === messageId)
  if (!message || !message.failed) fail('MESSAGE_NOT_FOUND', '这条消息已经发出去了。')
  const lastUser = [...chat.messages].reverse().find(m => m.role === 'user')
  if (lastUser !== message) fail('MESSAGE_STALE', '这条消息之后又发生了新的对话，请重新输入一次。')
  const prev = chat.messages[chat.messages.indexOf(message) - 1]
  message.failed = false; message.pending = true
  saveChat(chat); onProgress && onProgress()
  return deliver(chat, state, message, onProgress, prev, null)
}
function discardMessage(messageId) {
  return getState().then(state => {
    const chat = readChat(state.current_companion_id)
    chat.messages = chat.messages.filter(m => !(m.id === messageId && m.failed))
    saveChat(chat)
  })
}

async function sendMain(chat, state, text, opId) {
  const result = await api.post('/chat', { message: text, session_id: state.chat_session_id || undefined }, { timeout: 90000, requestId: opId })
  const message = { role: 'assistant', content: result.reply, emotion: result.emotion ? result.emotion.emotion : '' }
  if (result.crisis && result.crisis.is_crisis) message.type = 'crisis'
  if (result.tool) message.tool = toolCard(result.tool)
  push(chat, message)
}
function toolCard(tool) {
  if (tool.type === 'todo_list') return { type: 'todo', title: '可以试试的小事', tasks: (tool.tasks || []).map(t => typeof t === 'string' ? t : (t && t.content) || '').filter(Boolean).slice(0, 3), note: '想试的话放到首页，做完一件回来告诉我。不做也没关系。', added: false }
  if (tool.type === 'photo_upload') return { type: 'photo', title: tool.photo_title || '这张照片', note: tool.scene_description || '想把它放进收藏室吗？' }
  if (tool.type === 'self_note') return { type: 'note', title: tool.target === 'other' ? '写给 TA，不寄出' : '写给自己', note: tool.opening || '' }
  if (tool.type === 'item_keep' || tool.type === 'item_let_go') return { type: 'item', title: tool.item_name || '这件物品', note: tool.intent === 'let_go' ? '拍下它，把它寄存在这里。' : '拍下它，留作纪念。', intent: tool.intent }
  return null
}

async function sendOnboarding(chat, state, stage, text, payload, onProgress, opId) {
  const once = { requestId: opId }
  if (stage === 'nickname') {
    const nickname = text.slice(0, 24)
    await api.patch('/account', { nickname }, once)
    await getState(true)
  } else if (stage === 'who') {
    const inferred = await api.post('/relationship/infer', { answer: text }, once)
    chat.whoAnswer = text
    if (!inferred.adopted) chat.stage = 'type'
    await getState(true)
  } else if (stage === 'type') {
    const value = payload.choice ? payload.choice.value : guessType(text)
    if (!value) { push(chat, { role: 'assistant', content: '我还不太确定，可以点下面的一个选项告诉我吗？', guideKey: 'type', choices: TYPE_CHOICES }); return }
    setState(await api.post('/relationship', { relationship_type: value }, once))
  } else if (stage === 'subject') {
    if (!payload.skip) setState(await api.patch('/state', { subject_name: text.slice(0, 24) }, once))
    chat.stage = 'interview'
  } else if (stage === 'interview') {
    await answerInterview(chat, text, onProgress, opId)
    if (chat.stage === 'report') return
  } else if (stage === 'report') {
    await api.post('/onboarding/' + uid() + '/enter-main', {}, once)
    await getState(true)
    chat.stage = 'main'
    push(chat, { role: 'assistant', content: '从现在起，这里就是属于你的角落。\n想说什么都可以，开心的、难过的、说不清的，我都在。' })
    return
  }
  await askNext(chat, await getState())
}
function guessType(text) {
  if (/分手|前任|恋|对象|男朋友|女朋友|老公|老婆|离婚|朋友/.test(text)) return 'breakup'
  if (/猫|狗|宠物|小动物|兔|鸟|仓鼠/.test(text)) return 'pet'
  if (/爸|妈|爷|奶|外公|外婆|姥|亲人|家人|去世/.test(text)) return 'relative'
  return ''
}

async function answerInterview(chat, text, onProgress, opId) {
  const interview = chat.interview
  const result = await api.post('/interview/answer', { session_id: interview.session_id, answer: text }, { timeout: 90000, requestId: opId })
  if (result.action === 'crisis') { push(chat, { role: 'assistant', type: 'crisis', content: result.message }); return }
  if (result.progress) interview.covered = result.progress.covered
  if (result.dimension_key) interview.dimension = result.dimension_key
  else if (result.action === 'next') interview.covered = (interview.covered || 0) + 1
  if (result.action === 'complete' || result.action === 'done') {
    chat.stage = 'report'
    interview.covered = interview.total
    push(chat, { role: 'assistant', content: '谢谢你愿意告诉我这么多。\n我正在把你说的话整理成一份小小的报告，大概需要半分钟。' })
    saveChat(chat); onProgress && onProgress()
    for (let i = 0; i < 20; i++) {
      const progress = await api.get('/interview/' + interview.session_id)
      if (progress.report_ready) break
      if (progress.report_status === 'failed') { await api.post('/initial-report/' + uid() + '/retry', {}).catch(() => {}) }
      await sleep(3000)
    }
    await getState(true)
    await showReport(chat)
    return
  }
  if (result.question) push(chat, { role: 'assistant', content: result.question, guideKey: 'interview' })
}

// ---- 引导页：一屏一件事，底下复用聊天建档的状态机 ----
const AVATAR_KEY = 'ma_avatar_'
function savedFile(tempFilePath) {
  return new Promise((resolve, reject) => wx.getFileSystemManager().saveFile({ tempFilePath, success: r => resolve(r.savedFilePath), fail: () => reject(Object.assign(new Error('头像没能保存，请再试一次。'), { code: 'AVATAR_SAVE_FAILED' })) }))
}
function removeAvatar(userId) {
  const key = AVATAR_KEY + userId, path = read(key, '')
  if (path) { try { wx.getFileSystemManager().removeSavedFile({ filePath: path, fail() {} }) } catch (_) {} }
  try { wx.removeStorageSync(key) } catch (_) {}
}
async function getMe() {
  if (!isLoggedIn()) return { nickname: '', avatar: '' }
  const state = await getState()
  return { nickname: state.nickname || '', avatar: read(AVATAR_KEY + uid(), '') }
}
// 头像只存在这台手机上（微信“头像昵称填写”给的是临时文件，先存成本地文件）；昵称存后端。
async function saveMe(fields) {
  await api.ensureLogin()
  const key = AVATAR_KEY + uid(), old = read(key, '')
  if (fields.avatarPath && fields.avatarPath !== old) {
    const path = /^wxfile:\/\/usr|^http:\/\/usr/.test(fields.avatarPath) ? fields.avatarPath : await savedFile(fields.avatarPath)
    write(key, path)
    if (old && old !== path) { try { wx.getFileSystemManager().removeSavedFile({ filePath: old, fail() {} }) } catch (_) {} }
  }
  const nickname = String(fields.nickname || '').trim().slice(0, 24)
  const state = await getState(true)
  if (nickname && nickname !== state.nickname) { await api.patch('/account', { nickname }); await getState(true) }
  return getMe()
}
function lastAsk(chat) { return [...chat.messages].reverse().find(m => m.role === 'assistant') }
// fast：引导页内部刷新时用，不再重复启动对话（少一次往返）。
async function getOnboarding(fast) {
  if (!hasConsent()) await acceptConsent()
  if (!fast) await startChat()
  const state = await getState()
  const chat = readChat(state.current_companion_id)
  const stage = chat.stage || stageFor(state, chat)
  const base = { stage, nickname: state.nickname || '', lossType: normalizeType(state.relationship_type), subject: state.subject_name || '', letterRead: !!read(LETTER_KEY, false) || state.first_letter_status === 'opened', avatar: read(AVATAR_KEY + uid(), '') }
  if (stage === 'nickname') return Object.assign(base, { step: 'profile' })
  if (stage === 'who' || stage === 'type') return Object.assign(base, { step: 'loss' })
  if (stage === 'subject') return Object.assign(base, { step: 'subject' })
  if (stage === 'interview') {
    const iv = chat.interview || {}, ask = lastAsk(chat) || {}
    const total = iv.total || 7, covered = Math.min(iv.covered || 0, total)
    return Object.assign(base, { step: chat.interviewStarted ? 'question' : 'intro', question: { text: ask.content || '', crisis: ask.type === 'crisis', key: iv.dimension || '', covered, total, percent: Math.max(4, Math.round(covered / total * 100)) } })
  }
  if (stage === 'report') {
    const report = [...chat.messages].reverse().find(m => m.type === 'report')
    return Object.assign(base, { step: 'report', report: report ? report.report : null })
  }
  return Object.assign(base, { step: 'done' })
}
async function onboardingChat() { const state = await getState(true); return { state, chat: readChat(state.current_companion_id) } }
async function chooseLoss(value) {
  const type = normalizeType(value)
  if (!type) fail('INVALID_TYPE', '请选一个最接近的。')
  const { chat } = await onboardingChat()
  setState(await api.post('/relationship', { relationship_type: type }))
  if (chat.stage === 'who' || chat.stage === 'type' || !chat.stage) chat.stage = 'subject'
  await askNext(chat, await getState(true))
  saveChat(chat)
}
async function setSubject(name) {
  const { chat } = await onboardingChat()
  const text = String(name || '').trim().slice(0, 24)
  if (text) setState(await api.patch('/state', { subject_name: text }))
  chat.stage = 'interview'
  await askNext(chat, await getState(true))
  saveChat(chat)
}
async function beginInterview() { const { chat } = await onboardingChat(); chat.interviewStarted = true; saveChat(chat) }
async function answerQuestion(payload, onProgress) { return sendChatMessage(payload, undefined, onProgress) }
// 确认报告进入陪伴：建档时的问答不再留在聊天里，陪伴从一张干净的纸开始。
async function confirmReport() {
  await sendChatMessage({ choice: { value: 'enter', label: '好，我们开始吧' } })
  const { chat } = await onboardingChat()
  chat.messages = []
  saveChat(chat)
}
async function sendFeedback(content) { return api.post('/feedback', { content: String(content).slice(0, 2000) }) }
// 当前访谈问题的推荐回答（后端按上下文生成）。
async function getSuggestions() {
  const state = await getState()
  const chat = readChat(state.current_companion_id)
  const sid = chat.interview && chat.interview.session_id
  if (!sid) return []
  const result = await api.post('/interview/' + encodeURIComponent(sid) + '/suggestions', {}, { timeout: 20000 })
  return (result && result.suggestions) || []
}
// 新手引导里选“跳过”：不做访谈，直接进入陪伴。
async function skipOnboarding() {
  if (!hasConsent()) await acceptConsent()
  await api.post('/onboarding/' + uid() + '/skip', {})
  const state = await getState(true)
  const chat = readChat(state.current_companion_id)
  chat.stage = 'main'; chat.messages = []
  saveChat(chat)
}
// 还没进入陪伴时重新开始：清掉上次没聊完的访谈和对象信息，称呼和头像保留。
async function restartOnboarding() {
  await api.post('/onboarding/' + uid() + '/restart', {})
  const state = await getState(true)
  const chat = readChat(state.current_companion_id)
  chat.stage = ''; chat.messages = []; chat.interview = null; chat.interviewStarted = false
  saveChat(chat)
}
async function reviseReport(text) {
  const { chat } = await onboardingChat()
  const iv = chat.interview || {}
  const supplement = String(text || '').trim()
  if (!supplement) fail('EMPTY_MESSAGE', '可以写一点想补充或修改的地方。')
  const result = await api.post('/interview/' + encodeURIComponent(iv.session_id) + '/revise', { supplement: supplement.slice(0, 1000) }, { timeout: 90000 })
  const report = result.report || result
  const message = [...chat.messages].reverse().find(m => m.type === 'report')
  if (message && report && (report.title || report.summary)) message.report = { title: report.title || message.report.title, keywords: report.keywords || message.report.keywords, quote: report.quote || message.report.quote, summary: report.summary || message.report.summary }
  saveChat(chat)
  return message ? message.report : null
}

// ---- 回忆：小事、心情、信、照片和物品放在一起 ----
async function getMemories() {
  const home = await getHomeData()
  if (!home.hasGuest) return Object.assign(home, { letters: [Object.assign({ kind: 'author', subtitle: '来自 Make Again 主创团队' }, AUTHOR_LETTER)], photos: [], items: [] })
  const [report, photos, items, overview, weekly, diary, mail] = await Promise.all([
    api.get('/initial-report/' + uid()).catch(() => ({})),
    listCollection('photos').catch(() => []),
    listCollection('items').catch(() => []),
    api.get('/memories/' + uid()).catch(() => ({})),
    api.get('/weekly-report/' + uid()).catch(() => ({})),
    api.get('/diary/' + uid()).catch(() => ({})),
    getTreeholeMail().catch(() => ({ inbox: [], outbox: [] }))
  ])
  const cid = home.companionId || (await getState()).current_companion_id
  const letters = []
  if (report && (report.title || report.summary)) letters.push({ id: 'report', kind: 'report', title: report.title || '写给你的第一页', subtitle: '建档时写给你', summary: report.summary || '', keywords: report.keywords || [], quote: report.quote || '' })
  ;(weekly.reports || []).filter(r => !r.companion_id || r.companion_id === cid).forEach(r => {
    const cards = (r.report && r.report.cards) || []
    if (!cards.length) return
    const day = String(r.created_at || '').slice(5, 10).replace('-', '月') + '日'
    letters.push({ id: 'w' + r.id, kind: 'weekly', title: '这一周，我看到的你', subtitle: day + '寄来', summary: cards.map(c => c.text).filter(Boolean).join('\n\n'), keywords: [], quote: '' })
  })
  ;(diary.notes || []).filter(n => n.is_current !== false && (!n.companion_id || n.companion_id === cid)).forEach(n => {
    letters.push({ id: 'n' + n.id, kind: 'note', title: '我写下的信', subtitle: String(n.entry_date || n.created_at || '').slice(5, 10).replace('-', '月') + '日 · 只有你能看到', summary: n.content || '', keywords: [], quote: '' })
  })
  mail.inbox.concat(mail.outbox).forEach(l => letters.push(l))
  letters.push(Object.assign({ kind: 'author', subtitle: '来自 Make Again 主创团队' }, AUTHOR_LETTER))
  return Object.assign(home, { letters, photos, items, story: overview.story || [], weeks: overview.weeks || [] })
}

// ---- 首页 ----
function careSettings() { return read(CARE_KEY, { paused: false, dismissed: {} }) }
function levelOf(score) { return score == null ? 0 : score < 25 ? 1 : score < 45 ? 2 : score < 60 ? 3 : score < 75 ? 4 : 5 }
async function getHomeData() {
  const now = Date.now(), date = new Date(now)
  const WEEK = ['日', '一', '二', '三', '四', '五', '六']
  const base = { greeting: local.greetingFor(date.getHours()), dateLabel: (date.getMonth() + 1) + '月' + date.getDate() + '日 · 星期' + WEEK[date.getDay()] }
  if (!hasConsent()) return Object.assign(base, { hasGuest: false, nickname: '', days: 0, care: null, goals: [], goalDone: 0, mood: [], moodSummary: '' })
  const state = await getState()
  const [home, todos] = await Promise.all([api.get('/home/' + uid()).catch(() => ({})), api.get('/todo/' + uid()).catch(() => ({ queue: [], history: [] }))])
  const settings = careSettings(), today = dayKey(now)
  const dismissed = settings.dismissed[today] || []
  const nudge = settings.paused ? null : ((home.nudges && home.nudges.nudges) || []).find(n => dismissed.indexOf(n.rule_key) < 0)
  const goals = (todos.queue || []).slice(0, 3).map(t => ({ id: t.id, text: t.content, done: false }))
    .concat((todos.history || []).filter(t => dayKey(parseTime(t.done_at)) === today).map(t => ({ id: t.id, text: t.content, done: true })))
  const byDay = {}
  ;((home.calendar && home.calendar.days) || []).forEach(d => { byDay[d.date] = d })
  const mood = []
  for (let i = 6; i >= 0; i--) {
    const day = new Date(now - i * DAY), entry = byDay[dayKey(day.getTime())]
    const level = entry ? levelOf(entry.score) : 0
    const info = local.MOOD_LEVELS.find(item => item.level === level)
    mood.push({ key: dayKey(day.getTime()), label: i === 0 ? '今' : WEEK[day.getDay()], level, color: info ? info.color : '', title: entry && entry.emotion ? entry.emotion : (info ? info.label : '未记录') })
  }
  const recorded = mood.filter(item => item.level), calm = recorded.filter(item => item.level >= 3).length
  const companion = currentCompanion(state)
  return Object.assign(base, {
    hasGuest: true, nickname: state.nickname || '', relationship: state.subject_name || '',
    days: companion && companion.started_at ? Math.max(1, Math.floor((now - parseTime(companion.started_at)) / DAY) + 1) : 1,
    care: nudge ? { id: nudge.rule_key, text: nudge.text } : null, careSettings: { paused: settings.paused },
    goals, goalDone: goals.filter(g => g.done).length, mood,
    themes: ((home.themes && home.themes.themes) || []).slice(0, 2),
    moodSummary: recorded.length ? '这周记录了 ' + recorded.length + ' 天，其中 ' + calm + ' 天还算平静。' : '在聊天里说说今天的心情，这里会慢慢长出你的情绪轨迹。'
  })
}
async function completeGoal(goalId) { return api.post('/todo/done', { todo_id: goalId }) }
function dismissCare(careId) {
  const settings = careSettings(), today = dayKey(Date.now())
  settings.dismissed = { [today]: (settings.dismissed[today] || []).concat(careId) }
  write(CARE_KEY, settings)
}
function setCarePaused(paused) { const settings = careSettings(); settings.paused = !!paused; write(CARE_KEY, settings) }
async function setFreeModel(on) { setState(await api.patch('/state', { free_model: !!on })) }

// ---- 我的 ----
async function getProfileData() {
  const overview = await getOverview()
  if (!overview.hasGuest) return Object.assign(overview, { nickname: '', days: 0, archiveCount: 0, farewellKind: '' })
  const state = await getState()
  const companion = currentCompanion(state)
  const [days, done] = await Promise.all([
    api.get('/chat/history/' + uid() + '/days').catch(() => ({ days: [] })),
    api.get('/todo/' + uid() + '?bucket=history&limit=100').catch(() => ({ history: [] }))
  ])
  const messageCount = Math.round((days.days || []).reduce((sum, d) => sum + (d.count || 0), 0) / 2)
  return Object.assign(overview, {
    nickname: state.nickname || '', relationship: state.subject_name || '',
    days: companion && companion.started_at ? Math.max(1, Math.floor((Date.now() - parseTime(companion.started_at)) / DAY) + 1) : 1,
    messageCount, goalDone: (done.history || []).length, carePaused: careSettings().paused, freeModel: !!state.free_model, freeModelAvailable: !!state.free_model_available,
    archiveCount: (state.companions || []).filter(c => c.archived_at).length,
    farewellKind: normalizeType(state.relationship_type), onboarding: ['002', '003', '004'].indexOf(state.destination) >= 0
  })
}
async function getProfile() {
  const state = await getState(true)
  const entry = value => ({ value: value || '', declined: false })
  return { lossType: entry(normalizeType(state.relationship_type)), relationship: entry(state.subject_name), nickname: entry(state.nickname) }
}
async function saveProfile(fields) {
  const state = await getState(true)
  const value = key => fields[key] && !fields[key].declined ? String(fields[key].value || '').trim() : ''
  const nickname = value('nickname'), subject = value('relationship'), type = normalizeType(value('lossType'))
  if (fields.nickname && nickname && nickname !== state.nickname) await api.patch('/account', { nickname: nickname.slice(0, 24) })
  if (fields.relationship && subject !== (state.subject_name || '')) await api.patch('/state', { subject_name: subject.slice(0, 24) })
  if (fields.lossType && type && type !== state.relationship_type) await api.post('/relationship', { relationship_type: type })
  await getState(true)
  return getProfile()
}

// ---- 收藏 ----
async function listCollection(kind) {
  if (kind === 'letters') return [AUTHOR_LETTER]
  if (!isLoggedIn()) return []
  if (kind === 'photos') return ((await api.get('/photo/' + uid())).photos || []).map(p => ({ id: p.id, title: p.title, description: p.description, image: p.photo_url, createdAt: parseTime(p.created_at) }))
  if (kind === 'items') return ((await api.get('/item/' + uid())).items || []).map(p => ({ id: p.id, title: p.item_name, description: p.description, image: p.cutout_url || p.original_url, intent: p.intent, createdAt: parseTime(p.created_at) }))
  return []
}

// 聊天里的小目标是建议：用户点“放到首页”才真正保存。
async function acceptTodoCard(messageId) {
  const chat = readChat((await getState()).current_companion_id)
  const message = chat.messages.find(m => m.id === messageId)
  if (!message || !message.tool || message.tool.type !== 'todo') fail('CARD_NOT_FOUND', '这张卡片已经不在了。')
  if (message.tool.added) return message.tool
  // 每条任务固定 request_id：中途断网重试时不会重复加。
  message.tool.opIds = message.tool.opIds || message.tool.tasks.map(() => api.newRequestId())
  saveChat(chat)
  for (let i = 0; i < message.tool.tasks.length; i++) await api.post('/todo', { content: message.tool.tasks[i].slice(0, 80) }, { requestId: message.tool.opIds[i] })
  message.tool.added = true
  saveChat(chat)
  return message.tool
}
async function uploadPhoto(filePath, title, description) {
  return api.upload('/photo/upload', filePath, { user_id: uid(), title: (title || '').slice(0, 40), description: (description || '').slice(0, 500) }, { name: 'file' })
}
async function uploadItem(filePath, intent, name, description) {
  return api.upload('/item/upload', filePath, { user_id: uid(), intent: intent === 'let_go' ? 'let_go' : 'keep', item_name: (name || '').slice(0, 40), description: (description || '').slice(0, 500) }, { name: 'file' })
}
async function saveNote(content) {
  const text = String(content || '').trim()
  if (!text) fail('EMPTY_NOTE', '可以先写一点点。')
  return api.post('/diary', { content: text.slice(0, 2000) })
}

// ---- 告别与档案库 ----
async function getFarewellData() {
  const state = await getState(true)
  const companion = currentCompanion(state)
  if (!companion || companion.archived_at) fail('JOURNEY_NOT_FOUND', '当前没有进行中的旅程。')
  const kind = normalizeType(state.relationship_type)
  const name = state.subject_name || KIND_NAME[kind] || 'TA'
  const me = state.nickname || '你'
  const [content, photos, items] = await Promise.all([
    kind === 'breakup' ? Promise.resolve(null) : api.post('/ending/content', {}, { timeout: 60000 }).catch(() => null),
    listCollection('photos').catch(() => []), listCollection('items').catch(() => [])
  ])
  const memories = photos.concat(items).slice(0, 6).map(item => ({ id: item.id, title: item.title || '一段回忆', text: excerpt(item.description, 60), image: item.image }))
  if (!memories.length) {
    readChat(companion.id).messages.filter(m => m.role === 'user' && m.type !== 'voice' && (m.content || '').length > 6).slice(-4)
      .forEach(m => memories.push({ id: m.id, title: formatDate(m.createdAt), text: excerpt(m.content, 60) }))
  }
  if (!memories.length) memories.push({ id: 'placeholder', title: '这段日子', text: '那些说出口和没说出口的，都算数。' })
  const body = content && content.memorial ? content.memorial.split(/\n+/).filter(Boolean) : []
  const fallback = local.getFarewellLetter ? local.getFarewellLetter(kind, name, me) : []
  return {
    companionId: companion.id, kind, name, me, memories, smsFrom: name,
    letter: body.length ? [me + '：'].concat(body) : fallback,
    disclosure: '这封信由 Make Again 根据你分享的故事整理，并不是 ' + name + ' 本人写的。它只是想替你把心里的话，好好说一次。'
  }
}
// 树洞信和回信：后端拒收（写过了、含敏感信息等）统一返回 OPERATION_REJECTED，要如实告诉用户没寄出。
// 带 flags 的（含敏感信息）可以改了再寄，其他原因再试也没用。
async function postLetter(path, body, options) {
  let result
  try {
    result = await api.post(path, body, options)
  } catch (error) {
    if (error && error.code === 'OPERATION_REJECTED') throw Object.assign(new Error(error.message || '这封信没能寄出。'), { code: 'LETTER_REJECTED', editable: !!(error.detail && error.detail.flags) })
    throw error
  }
  if (!result || !result.status) throw Object.assign(new Error('这封信没能寄出。'), { code: 'LETTER_REJECTED', editable: false })
  return { status: result.status }
}
async function sendRelayLetter(text) {
  const content = String(text || '').trim()
  if (!content) return false
  return postLetter('/treehole/letter', { content: content.slice(0, 1000) })
}
// ---- 收信：告别后读到的陌生人来信、回信，以及各自的状态 ----
const LETTER_STATUS = { pending_review: '审核中', published: '已寄出', rejected: '没通过审核', closed: '已收起' }
const REPLY_STATUS = { pending_review: '审核中', delivered: '已送达', rejected: '没通过审核' }
function monthDay(time) { const d = new Date(parseTime(time)); return isNaN(d) ? '' : (d.getMonth() + 1) + '月' + d.getDate() + '日' }
async function getStrangerLetters() {
  if (!isLoggedIn()) return []
  const result = await api.get('/treehole/matches/' + uid())
  return (result.matches || []).map(x => ({ id: x.letter_id, text: x.content || '', summary: x.summary || '' }))
}
async function replyToStranger(letterId, text) {
  const content = String(text || '').trim()
  if (!content) return false
  // 同一封信同样的内容再寄，后端认作同一封，不会多出一封；被退回后再寄是新的一封。
  return postLetter('/treehole/reply', { letter_id: letterId, content: content.slice(0, 1000) })
}
// 举报或屏蔽一封陌生人的来信（letterId）或别人写给你的回信（replyId）。举报时一并屏蔽对方。
async function reportTreehole(target, reason) {
  await api.post('/treehole/report', { letter_id: target.letterId || null, reply_id: target.replyId || null, reason: String(reason || '').slice(0, 256), block_author: true })
}
async function blockTreehole(target) { await api.post('/treehole/block', { letter_id: target.letterId || null, reply_id: target.replyId || null }) }
// 某段旅程里寄出的树洞信、写给别人的回信、收到的回信，拼成信箱里的信封。默认是当前这段。
async function getTreeholeMail(companionId) {
  if (!isLoggedIn()) return { inbox: [], outbox: [] }
  const query = companionId ? '?companion_id=' + encodeURIComponent(companionId) : ''
  const [letters, replies] = await Promise.all([api.get('/treehole/letters/' + uid() + query), api.get('/treehole/replies/' + uid() + query)])
  const inbox = [], outbox = []
  ;(letters.letters || []).forEach(l => {
    outbox.push({ id: 't' + l.letter_id, kind: 'relay', box: 'out', seal: 'note', title: '寄给陌生人的信', subtitle: LETTER_STATUS[l.status] || '已寄出', summary: l.content || '', keywords: [], quote: '' })
    ;(l.replies || []).forEach(r => {
      const operator = r.source === 'operator'
      inbox.push({ id: 'g' + r.reply_id, kind: 'reply', seal: operator ? 'author' : 'weekly', replyId: operator ? '' : r.reply_id,
        title: operator ? 'Make Again 给你的回信' : '一位陌生人的回信', subtitle: monthDay(r.created_at) + '收到', summary: r.content || '', keywords: [], quote: excerpt(l.content || '', 40) })
    })
  })
  ;(replies.replies || []).forEach(r => {
    outbox.push({ id: 'r' + r.reply_id, kind: 'reply', box: 'out', seal: 'note', title: '我写给陌生人的回信', subtitle: REPLY_STATUS[r.status] || '审核中', summary: r.content || '', keywords: [], quote: r.letter ? excerpt(r.letter.content || r.letter.summary || '', 40) : '' })
  })
  return { inbox, outbox }
}
// 告别时固定住用户正在告别的那段旅程：如果它在别的设备上已经变了，就停下来，绝不归档另一段。
async function endJourney(options) {
  const choice = options || {}
  const state = await getState(true)
  const companion = currentCompanion(state)
  if (!companion) fail('JOURNEY_NOT_FOUND', '没有找到当前旅程，请返回重试。')
  if (choice.companionId && choice.companionId !== companion.id) fail('COMPANION_CHANGED', '这段旅程在别处已经有了变化，请返回「我的」重新开始。')
  if (companion.archived_at) return { id: companion.id }
  const kind = normalizeType(state.relationship_type) || choice.kind
  if (!state.relationship_type && kind) await api.post('/relationship', { relationship_type: kind })
  const ritual = kind === 'breakup' ? (choice.keepMemories === false ? 'dissolved' : 'kept') : 'buried'
  const fresh = await getState(true)
  setState(await api.post('/ending/commit', { companion_id: companion.id, expected_revision: (currentCompanion(fresh) || companion).revision, ritual }))
  return { id: companion.id }
}
async function listArchives() {
  if (!isLoggedIn()) return []
  const state = await getState(true)
  const archived = (state.companions || []).filter(c => c.archived_at).sort((a, b) => parseTime(b.archived_at) - parseTime(a.archived_at))
  return Promise.all(archived.map(async c => {
    const days = await api.get('/chat/history/' + uid() + '/days?companion_id=' + encodeURIComponent(c.id)).catch(() => ({ days: [] }))
    const kind = normalizeType(c.relationship_type)
    const start = parseTime(c.started_at), end = parseTime(c.archived_at)
    const keep = c.keep_until ? parseTime(c.keep_until) : end + 30 * DAY
    const total = Math.max(1, Math.round((end - start) / DAY) + 1)
    const messageCount = Math.round((days.days || []).reduce((sum, d) => sum + (d.count || 0), 0) / 2)
    return {
      id: c.id, kind, kindLabel: KIND_LABEL[kind] || KIND_LABEL[''], title: c.subject_name || KIND_LABEL[kind] || '一段旅程',
      range: formatDate(start) + ' — ' + formatDate(end), days: total,
      keepUntil: formatDate(keep), daysLeft: Math.max(0, Math.ceil((keep - Date.now()) / DAY)),
      messageCount, goalDone: 0, keptMemories: c.ending_ritual !== 'dissolved',
      excerpts: (days.days || []).filter(d => d.summary).slice(0, 3).map(d => ({ id: d.date, date: d.date.replace(/-/g, '.'), text: excerpt(d.summary, 48) })),
      summary: '这 ' + total + ' 天里，你说了 ' + messageCount + ' 次心里话。'
    }
  }))
}
async function deleteArchive(companionId) { setState(await api.del('/companions/' + encodeURIComponent(companionId))); removeChat(chatKey(companionId)) }
async function startNewJourney() {
  const state = await getState(true)
  const companion = currentCompanion(state)
  // 当前已经是一段还没开始的新旅程（比如删光档案后自动建的），直接用它。
  if (companion && !companion.archived_at) return
  await api.post('/companions', companion ? { previous_companion_id: companion.id, expected_revision: companion.revision } : {})
  await getState(true)
}
async function deleteAccount() {
  const userId = uid()
  await api.del('/account')
  // 本机也清干净：对话缓存、保存过的录音、头像、同意与设置。
  removeChats(userId)
  removeAvatar(userId)
  api.clearAuth()
  ;[CONSENT_KEY, LETTER_KEY, CARE_KEY].forEach(key => { try { wx.removeStorageSync(key) } catch (_) {} })
  stateCache = null
}

async function addGoal(text) { const content = String(text || '').trim().slice(0, 80); if (!content) fail('EMPTY_GOAL', '写一件很小的事就好。'); return api.post('/todo', { content }) }
module.exports = { addGoal, sendFeedback, getSuggestions, skipOnboarding, restartOnboarding,
  getMe, saveMe, getOnboarding, chooseLoss, setSubject, beginInterview, answerQuestion, confirmReport, reviseReport, getMemories,
  remote: true, boot, acceptConsent, getOverview, markLetterRead, getProfile, saveProfile, listCollection, startChat, getChatState, sendChatMessage,
  retryMessage, discardMessage, setReaction, isLoggedIn, getHomeData, completeGoal, dismissCare, setCarePaused, setFreeModel, getProfileData, getArchiveMode, getFarewellData, sendRelayLetter, getStrangerLetters, replyToStranger, reportTreehole, blockTreehole, getTreeholeMail, endJourney,
  listArchives, deleteArchive, startNewJourney, deleteAccount, uploadPhoto, uploadItem, saveNote, acceptTodoCard, MOOD_LEVELS: local.MOOD_LEVELS
}
