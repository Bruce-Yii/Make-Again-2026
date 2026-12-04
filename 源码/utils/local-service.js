const storage = require('./storage')
const { PROFILE_FIELDS, LOSS_TYPES, AUTHOR_LETTER } = require('./constants')
const { GREETING, getGuide, question } = require('./chat-guide')
const { isEmojiOnly, EMOJI_ONLY_TIP } = require('./emoji')
const id = prefix => prefix + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10)
function fail(code, message) { throw Object.assign(new Error(message), { code }) }
function currentJourney(state) {
  if (!state.consent || !state.guest) fail('CONSENT_REQUIRED', '请先阅读并同意本地记录说明。')
  const journey = state.journeys.find(j => j.id === state.currentJourneyId && j.ownerId === state.guest.id)
  if (!journey) fail('JOURNEY_NOT_FOUND', '没有找到当前旅程，请返回首页重试。')
  // Older local journeys have only the original four fields. Reading adds defaults in memory.
  PROFILE_FIELDS.forEach(field => {
    if (!journey.profile[field.key]) journey.profile[field.key] = { value: '', declined: false, updatedAt: journey.createdAt }
  })
  return journey
}
function acceptConsent() {
  const existing = storage.read()
  if (existing.consent && existing.guest) { currentJourney(existing); return getOverview() }
  storage.update(state => {
    const now = Date.now(), guestId = id('guest'), journeyId = id('journey')
    state.consent = { version: 'local-v1', acceptedAt: now }
    state.guest = { id: guestId, createdAt: now }
    state.currentJourneyId = journeyId
    const profile = {}
    PROFILE_FIELDS.forEach(field => { profile[field.key] = { value: '', declined: false, updatedAt: now } })
    state.journeys.push({ id: journeyId, ownerId: guestId, createdAt: now, status: 'active', profile })
  })
  return getOverview()
}
function getOverview() {
  const state = storage.read()
  if (!state.consent || !state.guest) return { letterRead: state.letterRead, hasGuest: false, journey: null, messageCount: 0, profileCount: 0 }
  const journey = currentJourney(state)
  const messages = state.messages.filter(m => m.journeyId === journey.id && m.ownerId === state.guest.id && m.role === 'user')
  return {
    letterRead: state.letterRead, hasGuest: true, journey,
    lossLabel: (LOSS_TYPES.find(t => t.value === journey.profile.lossType.value) || LOSS_TYPES[0]).label,
    messageCount: messages.length,
    profileCount: PROFILE_FIELDS.filter(f => journey.profile[f.key].value || journey.profile[f.key].declined || journey.profile[f.key].voiceMessageId).length,
    createdDate: formatDate(journey.createdAt), lastMessage: messages.length ? messages[messages.length - 1] : null
  }
}
function formatDate(ms) { const d = new Date(ms); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('.') }
function markLetterRead() { storage.update(state => { state.letterRead = true }) }
function listMessages() {
  const state = storage.read()
  if (!state.consent || !state.guest) return []
  const journey = currentJourney(state)
  return state.messages.filter(m => m.ownerId === state.guest.id && m.journeyId === journey.id)
}
function saveMessage(text, clientId, kind) {
  if (typeof text !== 'string' || !text.trim()) fail('EMPTY_MESSAGE', '可以先写一点想说的话。')
  const content = text.trim()
  if (content.length > 2000) fail('MESSAGE_TOO_LONG', '这次最多保存 2000 个字，可以分几次写下。')
  let result
  storage.update(state => {
    const journey = currentJourney(state)
    const duplicate = clientId && state.messages.find(m => m.clientId === clientId && m.journeyId === journey.id && m.ownerId === state.guest.id)
    if (duplicate) { result = duplicate; return }
    result = { id: id('message'), clientId: clientId || id('send'), journeyId: journey.id, ownerId: state.guest.id, role: 'user', content, createdAt: Date.now() }
    if (kind) result.kind = kind
    state.messages.push(result)
  })
  return result
}
function getProfile() { return currentJourney(storage.read()).profile }
function appendGuide(state, journey) {
  const messages = state.messages.filter(m => m.journeyId === journey.id && m.ownerId === state.guest.id)
  const append = (content, guideKey) => state.messages.push({ id: id('guide'), journeyId: journey.id, ownerId: state.guest.id, role: 'assistant', type: 'text', content, guideKey, createdAt: Date.now() })
  if (!messages.some(m => m.guideKey === 'welcome')) append(GREETING, 'welcome')
  const guide = getGuide(journey.profile)
  const key = guide.step ? guide.step.key : 'complete'
  // Reopen a question when its profile field has been cleared later in the editor.
  const last = messages[messages.length - 1]
  if (guide.step ? (!last || last.guideKey !== key) : !messages.some(m => m.guideKey === key)) {
    append(guide.step ? question(guide.step, journey.profile) : '谢谢你愿意告诉我这么多。\n从现在起，这里就是属于你的角落。想说什么都可以，我都在。', key)
  }
}
function startChat() {
  const state = storage.read(), count = state.messages.length
  appendGuide(state, currentJourney(state))
  if (state.messages.length !== count) storage.write(state)
}
function getChatState() {
  const profile = getProfile()
  return Object.assign({ messages: listMessages(), profile }, getGuide(profile))
}
function sendChatMessage(payload, clientId) {
  if (!payload || typeof payload !== 'object') fail('EMPTY_MESSAGE', '可以先写一点想说的话。')
  const text = typeof payload.text === 'string' ? payload.text.trim() : ''
  const audio = payload.audio
  if (!text && !audio && !payload.skip) fail('EMPTY_MESSAGE', '可以先写一点想说的话。')
  if (audio && (typeof audio.filePath !== 'string' || !audio.filePath || !Number.isFinite(audio.duration) || audio.duration < 1 || audio.duration > 60)) fail('INVALID_AUDIO', '这段语音暂时无法保存，请重新录制。')
  let result
  storage.update(state => {
    const journey = currentJourney(state)
    const duplicate = clientId && state.messages.find(m => m.clientId === clientId && m.journeyId === journey.id && m.ownerId === state.guest.id)
    if (duplicate) { result = duplicate; return }
    const guide = getGuide(journey.profile)
    if (payload.skip && !guide.step) fail('NO_QUESTION', '当前没有待回答的问题。')
    if (guide.step && !payload.skip && !audio && isEmojiOnly(text)) fail('EMOJI_ONLY', EMOJI_ONLY_TIP)
    if (text.length > guide.maxLength) fail('MESSAGE_TOO_LONG', '这次最多输入 ' + guide.maxLength + ' 个字，可以缩短后再发送。')
    result = { id: id('message'), clientId: clientId || id('send'), journeyId: journey.id, ownerId: state.guest.id, role: 'user', type: audio ? 'voice' : 'text', content: payload.skip ? '这个问题先跳过' : text, createdAt: Date.now() }
    if (audio) result.audio = { filePath: audio.filePath, duration: audio.duration }
    if (guide.step) {
      result.answerKey = guide.step.key
      journey.profile[guide.step.key] = { value: audio || payload.skip ? '' : text, declined: !!payload.skip, updatedAt: Date.now() }
      if (audio) journey.profile[guide.step.key].voiceMessageId = result.id
    }
    state.messages.push(result)
    if (guide.step) appendGuide(state, journey)
  })
  return result
}
function setReaction(messageId, emoji) {
  storage.update(state => {
    const message = state.messages.find(m => m.id === messageId && m.ownerId === state.guest.id)
    if (!message) return
    if (!emoji || message.reaction === emoji) delete message.reaction; else message.reaction = emoji
  })
}
function saveProfile(fields) {
  if (!fields || typeof fields !== 'object') fail('INVALID_PROFILE', '建档信息格式不正确。')
  const validated = {}
  PROFILE_FIELDS.forEach(field => {
    const entry = fields[field.key]
    if (!entry || typeof entry.value !== 'string' || typeof entry.declined !== 'boolean') fail('INVALID_PROFILE', '请检查' + field.label + '。')
    const value = entry.declined ? '' : entry.value.trim()
    if (value.length > field.maxLength) fail('INVALID_PROFILE', field.label + '内容过长，请适当缩短。')
    if (field.key === 'lossType' && !LOSS_TYPES.some(t => t.value === value)) fail('INVALID_PROFILE', '请选择有效的离别类型。')
    validated[field.key] = { value, declined: entry.declined }
    if (!value && !entry.declined && entry.voiceMessageId) {
      const state = storage.read(), journey = currentJourney(state)
      if (!state.messages.some(message => message.id === entry.voiceMessageId && message.type === 'voice' && message.journeyId === journey.id && message.ownerId === state.guest.id)) fail('INVALID_PROFILE', '没有找到这项语音回答。')
      validated[field.key].voiceMessageId = entry.voiceMessageId
    }
  })
  storage.update(state => {
    const journey = currentJourney(state)
    PROFILE_FIELDS.forEach(field => {
      const next = validated[field.key], previous = journey.profile[field.key]
      if (previous.value !== next.value || previous.declined !== next.declined || previous.voiceMessageId !== next.voiceMessageId) journey.profile[field.key] = Object.assign(next, { updatedAt: Date.now() })
    })
  })
  return getProfile()
}
function listCollection(kind) {
  if (kind === 'letters') return [AUTHOR_LETTER]
  const state = storage.read()
  if (!state.consent || !state.guest) return []
  const journey = currentJourney(state)
  const source = kind === 'memories' ? state.memories : state.assets
  return source.filter(item => item.ownerId === state.guest.id && item.journeyId === journey.id && (kind === 'memories' || item.kind === kind))
}

// ---- 首页、我的、告别与档案库（佳锐负责部分）----
// 首页的小目标、关怀与情绪先存在本机旅程上；接入后端后由 GET /api/home 提供同样的字段。
const DAY = 86400000
const FREE_KEEP_DAYS = 30
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']
const MOOD_LEVELS = [
  { level: 1, label: '很难受', color: '#B9A6CF' },
  { level: 2, label: '有点低落', color: '#C9BCDD' },
  { level: 3, label: '平静', color: '#BFD5F2' },
  { level: 4, label: '好一些', color: '#F2D3E1' },
  { level: 5, label: '轻松', color: '#F6C7A9' }
]
const FAREWELL_KIND = { breakup: 'breakup', friend: 'breakup', pet: 'pet', relative: 'relative' }
function companionDays(journey, now) { return Math.max(1, Math.floor((now - journey.createdAt) / DAY) + 1) }
function greetingFor(hour) { return hour < 5 ? '夜深了' : hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好' }
function farewellKind(lossType) { return FAREWELL_KIND[lossType] || '' }
function getArchiveMode() {
  const state = storage.read()
  return !!(state.guest && state.archivedMode)
}
function getHomeData() {
  const state = storage.read(), now = Date.now(), date = new Date(now)
  const base = { greeting: greetingFor(date.getHours()), dateLabel: (date.getMonth() + 1) + '月' + date.getDate() + '日 · 星期' + WEEKDAYS[date.getDay()] }
  if (!state.consent || !state.guest) return Object.assign(base, { hasGuest: false, nickname: '', days: 0, care: null, goals: [], goalDone: 0, mood: [], moodSummary: '' })
  const journey = currentJourney(state)
  const goals = (journey.goals || []).filter(goal => !goal.dismissed)
  const careSettings = journey.careSettings || { paused: false }
  const care = careSettings.paused ? null : (journey.cares || []).find(item => !item.dismissedAt) || null
  const moodByDay = {}
  ;(journey.moods || []).forEach(entry => { moodByDay[new Date(entry.at).toDateString()] = entry.level })
  const mood = []
  for (let i = 6; i >= 0; i--) {
    const day = new Date(now - i * DAY), level = moodByDay[day.toDateString()] || 0
    const info = MOOD_LEVELS.find(item => item.level === level)
    mood.push({ key: day.toDateString(), label: i === 0 ? '今' : WEEKDAYS[day.getDay()], level, color: info ? info.color : '', title: info ? info.label : '未记录' })
  }
  const recorded = mood.filter(item => item.level)
  const calm = recorded.filter(item => item.level >= 3).length
  return Object.assign(base, {
    hasGuest: true, nickname: journey.profile.nickname.value, days: companionDays(journey, now),
    relationship: journey.profile.relationship.value, care, careSettings, goals, goalDone: goals.filter(goal => goal.done).length,
    mood, moodSummary: recorded.length ? '这周记录了 ' + recorded.length + ' 天，其中 ' + calm + ' 天还算平静。' : '在聊天里说说今天的心情，这里会慢慢长出你的情绪轨迹。'
  })
}
function completeGoal(goalId) {
  let goal
  storage.update(state => {
    const journey = currentJourney(state)
    goal = (journey.goals || []).find(item => item.id === goalId)
    if (!goal) fail('GOAL_NOT_FOUND', '这个小目标已经不在了。')
    goal.done = true; goal.doneAt = Date.now()
  })
  return goal
}
function dismissCare(careId) {
  storage.update(state => {
    const care = (currentJourney(state).cares || []).find(item => item.id === careId)
    if (care) care.dismissedAt = Date.now()
  })
}
function setCarePaused(paused) {
  storage.update(state => { currentJourney(state).careSettings = { paused: !!paused, updatedAt: Date.now() } })
}
function getProfileData() {
  const overview = getOverview()
  if (!overview.hasGuest) return Object.assign(overview, { nickname: '', days: 0, archiveCount: 0, farewellKind: '' })
  const state = storage.read(), journey = overview.journey
  const goals = journey.goals || []
  return Object.assign(overview, {
    nickname: journey.profile.nickname.value, relationship: journey.profile.relationship.value,
    days: companionDays(journey, Date.now()), goalDone: goals.filter(goal => goal.done).length,
    carePaused: !!(journey.careSettings && journey.careSettings.paused),
    archiveCount: state.journeys.filter(item => item.ownerId === state.guest.id && item.status === 'archived').length,
    farewellKind: farewellKind(journey.profile.lossType.value)
  })
}
function excerpt(text, size) { const clean = String(text || '').replace(/\s+/g, ' ').trim(); return clean.length > size ? clean.slice(0, size) + '…' : clean }
// 告别仪式需要的回忆与来信。来信是根据用户分享整理的文字，必须带 disclosure，不能冒充对方。
function getFarewellData() {
  const state = storage.read()
  const journey = currentJourney(state)
  const profile = journey.profile
  const kind = farewellKind(profile.lossType.value)
  const name = profile.relationship.value || ({ breakup: 'TA', pet: '小家伙', relative: '亲人' })[kind] || 'TA'
  const me = profile.nickname.value || '你'
  const memories = state.assets.concat(state.memories).filter(item => item.ownerId === state.guest.id && item.journeyId === journey.id)
    .map(item => ({ id: item.id, title: item.title || item.name || '一段回忆', text: excerpt(item.content || item.description, 60) }))
  if (!memories.length) {
    state.messages.filter(m => m.ownerId === state.guest.id && m.journeyId === journey.id && m.role === 'user' && m.type !== 'voice' && m.content.length > 6)
      .slice(-4).forEach(m => memories.push({ id: m.id, title: formatDate(m.createdAt), text: excerpt(m.content, 60) }))
  }
  if (!memories.length) memories.push({ id: 'placeholder', title: '这段日子', text: '那些说出口和没说出口的，都算数。' })
  return {
    kind, name, me, memories, smsFrom: name,
    letter: getFarewellLetter(kind, name, me),
    disclosure: '这封信由 Make Again 根据你分享的故事整理，并不是 ' + name + ' 本人写的。它只是想替你把心里的话，好好说一次。'
  }
}
// 后端生成失败时的兜底来信（宠物、亲人）；分手没有来信。
function getFarewellLetter(kind, name, me) {
  const letters = {
    pet: [me + '：', '是我呀，' + name + '。', '谢谢你把我的名字写进这么多天的日记里。那些一起散步、一起发呆的时间，我都替你记着。', '以后路过有阳光的地方，就当是我在那里打了个盹。你不用急着不难过，慢慢来就好。', '我就在那棵树下，挺好的。'],
    relative: [me + '：', '见字如面。', '你说过很多次没来得及说的话，其实那些心意，一直都被收到了。', '往后的日子，按时吃饭，好好睡觉，想我的时候就抬头看看。', '带着我们的回忆往前走吧，我一直都在。']
  }
  return letters[kind] || []
}
function sendRelayLetter(text) { return String(text || '').trim() ? { status: 'pending_review' } : false }
// 本机预览没有别人的来信和回信，收信相关的都返回空，形状和后端版一致。
function getStrangerLetters() { return [] }
function replyToStranger(letterId, text) { return String(text || '').trim() ? { status: 'pending_review' } : false }
function reportTreehole() {}
function blockTreehole() {}
function getTreeholeMail() { return { inbox: [], outbox: [] } }
function endJourney(options) {
  const choice = options || {}
  let archived
  storage.update(state => {
    const journey = currentJourney(state), now = Date.now()
    const kind = farewellKind(journey.profile.lossType.value) || choice.kind || ''
    journey.status = 'archived'
    journey.archivedAt = now
    journey.keepUntil = now + FREE_KEEP_DAYS * DAY
    journey.farewell = { kind, keptMemories: choice.keepMemories !== false, relayLetter: excerpt(choice.relayLetter, 1000) }
    state.archivedMode = true
    archived = journey
  })
  return archived
}
const KIND_LABEL = { breakup: '一段感情', pet: '我的小伙伴', relative: '想念的人', '': '一段旅程' }
function listArchives() {
  const state = storage.read()
  if (!state.guest) return []
  return state.journeys.filter(item => item.ownerId === state.guest.id && item.status === 'archived').sort((a, b) => b.archivedAt - a.archivedAt).map(journey => {
    const messages = state.messages.filter(m => m.journeyId === journey.id && m.role === 'user')
    const kind = (journey.farewell && journey.farewell.kind) || farewellKind(journey.profile.lossType.value)
    return {
      id: journey.id, kind, kindLabel: KIND_LABEL[kind] || KIND_LABEL[''],
      title: journey.profile.relationship.value || KIND_LABEL[kind] || '一段旅程',
      range: formatDate(journey.createdAt) + ' — ' + formatDate(journey.archivedAt),
      days: Math.max(1, Math.round((journey.archivedAt - journey.createdAt) / DAY) + 1),
      keepUntil: formatDate(journey.keepUntil), daysLeft: Math.max(0, Math.ceil((journey.keepUntil - Date.now()) / DAY)),
      messageCount: messages.length, goalDone: (journey.goals || []).filter(goal => goal.done).length,
      keptMemories: !journey.farewell || journey.farewell.keptMemories !== false,
      excerpts: messages.slice(-3).reverse().map(m => ({ id: m.id, date: formatDate(m.createdAt), text: m.type === 'voice' ? '一段语音' : excerpt(m.content, 48) })),
      summary: '这 ' + Math.max(1, Math.round((journey.archivedAt - journey.createdAt) / DAY) + 1) + ' 天里，你说了 ' + messages.length + ' 次心里话，完成了 ' + (journey.goals || []).filter(goal => goal.done).length + ' 个小目标。'
    }
  })
}
function deleteArchive(journeyId) {
  storage.update(state => {
    const journey = state.journeys.find(item => item.id === journeyId && state.guest && item.ownerId === state.guest.id && item.status === 'archived')
    if (!journey) fail('ARCHIVE_NOT_FOUND', '没有找到这份档案。')
    state.journeys = state.journeys.filter(item => item !== journey)
    state.messages = state.messages.filter(item => item.journeyId !== journeyId)
    state.assets = state.assets.filter(item => item.journeyId !== journeyId)
    state.memories = state.memories.filter(item => item.journeyId !== journeyId)
    if (state.currentJourneyId === journeyId) {
      const next = state.journeys.filter(item => item.ownerId === state.guest.id).sort((a, b) => (b.archivedAt || b.createdAt) - (a.archivedAt || a.createdAt))[0]
      if (next) state.currentJourneyId = next.id
      else { state.consent = null; state.guest = null; state.currentJourneyId = null; state.archivedMode = false }
    }
  })
}
function startNewJourney() {
  storage.update(state => {
    if (!state.consent || !state.guest) return
    const now = Date.now(), journeyId = id('journey'), previous = state.journeys.find(j => j.id === state.currentJourneyId)
    const profile = {}
    PROFILE_FIELDS.forEach(field => { profile[field.key] = { value: '', declined: false, updatedAt: now } })
    // 称呼属于用户本人，可以带到新旅程；其余档案从头开始。
    if (previous && previous.profile.nickname) profile.nickname = Object.assign({}, previous.profile.nickname, { updatedAt: now })
    state.journeys.push({ id: journeyId, ownerId: state.guest.id, createdAt: now, status: 'active', profile })
    state.currentJourneyId = journeyId
    state.archivedMode = false
  })
  // 新旅程从认识你重新开始：称呼和头像保留，其余引导数据清空。
  const ob = obRead(); obWrite({ step: 'loss', answers: [], nickname: ob.nickname, avatar: ob.avatar })
}
// ---- 预览用的引导页数据：和 remote-service 同名同形，只存在本机 ----
const OB_KEY = 'ma_preview_onboarding'
const OB_QUESTIONS = [
  { key: 'object', text: '先跟我说说TA吧——在你心里，TA 是一个怎样的存在？' },
  { key: 'memory', text: '有没有一个画面，你到现在还常常想起？' },
  { key: 'emotion', text: '最近，哪个时刻最让你难受？' },
  { key: 'goal', text: '如果一段时间以后，你希望自己变成什么样？' }
]
function obRead() { try { return wx.getStorageSync(OB_KEY) || { step: 'profile', answers: [] } } catch (_) { return { step: 'profile', answers: [] } } }
function obWrite(ob) { wx.setStorageSync(OB_KEY, ob) }
function getMe() { const ob = obRead(); return { nickname: ob.nickname || '', avatar: ob.avatar || '' } }
function saveMe(fields) {
  const ob = obRead()
  if (fields.nickname) ob.nickname = String(fields.nickname).trim().slice(0, 24)
  if (fields.avatarPath) ob.avatar = fields.avatarPath
  if (ob.step === 'profile') ob.step = 'loss'
  obWrite(ob); return getMe()
}
function getOnboarding() {
  const ob = obRead(), qi = ob.qi || 0
  const base = { step: ob.step, nickname: ob.nickname || '', lossType: ob.lossType || '', subject: ob.subject || '', avatar: ob.avatar || '', letterRead: !!getOverview().letterRead }
  if (ob.step === 'question') { const q = OB_QUESTIONS[qi]; base.question = { text: q.text.replace(/TA/g, ob.subject || 'TA'), key: q.key, crisis: false, covered: qi, total: OB_QUESTIONS.length, percent: Math.max(4, Math.round(qi / OB_QUESTIONS.length * 100)) } }
  if (ob.step === 'intro') base.question = { text: '', key: '', covered: 0, total: OB_QUESTIONS.length, percent: 4 }
  if (ob.step === 'report') base.report = { title: '关于' + (ob.subject || 'TA') + '，我记住的', keywords: ['想念', '慢慢来'], quote: '', summary: (ob.answers || []).filter(Boolean).join(' ').slice(0, 160) || '谢谢你愿意告诉我这么多。我们慢慢来。' }
  return base
}
function chooseLoss(value) { const ob = obRead(); ob.lossType = value; ob.step = 'subject'; obWrite(ob) }
function setSubject(name) { const ob = obRead(); ob.subject = String(name || '').trim().slice(0, 24); ob.step = 'intro'; obWrite(ob) }
function beginInterview() { const ob = obRead(); ob.step = 'question'; ob.qi = 0; obWrite(ob) }
function answerQuestion(payload) {
  if (payload && payload.text && isEmojiOnly(payload.text)) fail('EMOJI_ONLY', EMOJI_ONLY_TIP)
  const ob = obRead()
  ob.answers = (ob.answers || []).concat(payload && payload.text ? payload.text : '')
  ob.qi = (ob.qi || 0) + 1
  if (ob.qi >= OB_QUESTIONS.length) ob.step = 'report'
  obWrite(ob)
}
function confirmReport() {
  const ob = obRead()
  acceptConsent()
  const v = value => ({ value: value || '', declined: !value })
  saveProfile({ lossType: v(ob.lossType || 'breakup'), relationship: v(ob.subject), concern: v((ob.answers || [])[2]), expectation: v((ob.answers || [])[3]), nickname: v(ob.nickname), lifeStage: v('') })
  ob.step = 'done'; obWrite(ob)
}
function sendFeedback() {}
// 预览没有模型：按维度给几句示例
function getSuggestions(question) { return require('./suggestions').suggestionsFor(obRead().lossType, question && question.key) }
function skipOnboarding() {
  const ob = obRead()
  acceptConsent()
  const v = value => ({ value: value || '', declined: !value })
  saveProfile({ lossType: v(ob.lossType || 'breakup'), relationship: v(ob.subject), concern: v(''), expectation: v(''), nickname: v(ob.nickname), lifeStage: v('') })
  ob.step = 'done'; obWrite(ob)
}
function restartOnboarding() { const ob = obRead(); obWrite({ step: ob.nickname ? 'loss' : 'profile', answers: [], nickname: ob.nickname, avatar: ob.avatar }) }
function reviseReport(text) {
  const ob = obRead(), extra = String(text || '').trim()
  if (!extra) fail('EMPTY_MESSAGE', '可以写一点想补充或修改的地方。')
  ob.answers = (ob.answers || []).concat(extra.slice(0, 1000)); obWrite(ob)
  return getOnboarding().report
}
function reportLetter() {
  const ob = obRead()
  if (ob.step !== 'done' || !(ob.answers || []).some(Boolean)) return null
  return { id: 'report', kind: 'report', title: '关于' + (ob.subject || 'TA') + '，我记住的', subtitle: '建档时写给你', summary: ob.answers.filter(Boolean).join(' ').slice(0, 160), keywords: ['想念', '慢慢来'], quote: '' }
}
// 预览里照片、物品和便笺只存在本机。
function saveAsset(kind, filePath, title, description) {
  storage.update(state => {
    if (!state.consent || !state.guest) fail('NO_GUEST', '先完成建档再收进回忆。')
    state.assets.push({ id: id(kind), kind, ownerId: state.guest.id, journeyId: currentJourney(state).id, title: String(title || '').slice(0, 40), description: description || '', image: filePath, createdAt: Date.now() })
  })
}
function uploadPhoto(filePath, title, description) { saveAsset('photos', filePath, title, description) }
function uploadItem(filePath, intent, name, description) { saveAsset('items', filePath, name, description) }
function saveNote(content) { return saveMessage(content, '', 'note') }
function getMemories() {
  const home = getHomeData()
  const report = reportLetter(), ob = obRead()
  const story = (ob.answers || []).filter(Boolean).slice().reverse().map(text => ({ text, date: new Date().toISOString().slice(0, 10) }))
  const notes = listMessages().filter(m => m.role !== 'assistant' && m.kind === 'note').map(m => ({ id: 'n' + m.id, kind: 'note', title: '我写下的信', subtitle: '只有你能看到', summary: m.text || m.content || '' }))
  return Object.assign(home, { story, weeks: story.length ? [{ week: new Date().toISOString().slice(0, 10), count: story.length, score: 55 }] : [],
    letters: (report ? [report] : []).concat(notes, Object.assign({ kind: 'author', subtitle: '来自 Make Again 主创团队' }, AUTHOR_LETTER)), photos: listCollection('photos'), items: listCollection('items') })
}

function addGoal(text) { const content = String(text || '').trim().slice(0, 80); if (!content) fail('EMPTY_GOAL', '写一件很小的事就好。'); storage.update(state => { const journey = currentJourney(state); journey.goals = (journey.goals || []).concat({ id: id('goal'), text: content, done: false }) }) }
module.exports = { addGoal, sendFeedback, getSuggestions, skipOnboarding, restartOnboarding, uploadPhoto, uploadItem, saveNote, getMe, saveMe, getOnboarding, chooseLoss, setSubject, beginInterview, answerQuestion, confirmReport, reviseReport, getMemories, acceptConsent, getOverview, markLetterRead, listMessages, saveMessage, getProfile, saveProfile, listCollection, startChat, getChatState, sendChatMessage, setReaction,
  getHomeData, completeGoal, dismissCare, setCarePaused, getProfileData, getArchiveMode, getFarewellData, getFarewellLetter, sendRelayLetter, getStrangerLetters, replyToStranger, reportTreehole, blockTreehole, getTreeholeMail, endJourney, listArchives, deleteArchive, startNewJourney, greetingFor, MOOD_LEVELS }
