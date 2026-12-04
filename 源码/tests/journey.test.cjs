// 首页数据、告别归档与档案库（佳锐负责部分）
const { test, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const service = require('../utils/local-service')
let saved, other
const clone = value => value === undefined ? '' : JSON.parse(JSON.stringify(value))
const OB = 'ma_preview_onboarding'
beforeEach(() => {
  saved = undefined; other = {}
  global.wx = { getStorageSync: key => key === OB ? clone(other[key]) : clone(saved), setStorageSync: (key, state) => { if (key === OB) other[key] = clone(state); else saved = clone(state) } }
})
function startAs(lossType, relationship) {
  service.acceptConsent()
  const profile = service.getProfile()
  profile.lossType.value = lossType; profile.relationship.value = relationship; profile.nickname.value = '小鹿'
  service.saveProfile(profile)
}
test('home works without a guest and shows goals, care and a seven-day mood strip with one', () => {
  const empty = service.getHomeData()
  assert.equal(empty.hasGuest, false); assert.deepEqual(empty.goals, [])
  startAs('pet', '豆豆')
  saved.journeys[0].goals = [{ id: 'g1', text: '晒太阳', done: false }]
  saved.journeys[0].cares = [{ id: 'c1', text: '多穿一件' }]
  const home = service.getHomeData()
  assert.equal(home.nickname, '小鹿'); assert.equal(home.days, 1); assert.equal(home.mood.length, 7); assert.equal(home.care.id, 'c1')
  service.completeGoal('g1'); assert.equal(service.getHomeData().goalDone, 1)
  assert.throws(() => service.completeGoal('missing'), { code: 'GOAL_NOT_FOUND' })
  service.dismissCare('c1'); assert.equal(service.getHomeData().care, null)
  saved.journeys[0].cares.push({ id: 'c2', text: '早点睡' })
  service.setCarePaused(true); assert.equal(service.getHomeData().care, null)
  service.setCarePaused(false); assert.equal(service.getHomeData().care.id, 'c2')
})
test('farewell letters always carry a disclosure and map loss types to the three flows', () => {
  startAs('relative', '外婆')
  const data = service.getFarewellData()
  assert.equal(data.kind, 'relative'); assert.equal(data.name, '外婆')
  assert.match(data.disclosure, /并不是 外婆 本人写的/)
  assert.ok(data.memories.length >= 1, 'An empty journey still has something to review')
  const profile = service.getProfile(); profile.lossType.value = 'friend'; service.saveProfile(profile)
  assert.equal(service.getFarewellData().kind, 'breakup')
})
test('ending a journey archives it, enters archive mode, and a new journey keeps only the nickname', () => {
  startAs('breakup', '阿哲')
  service.saveMessage('今天路过那家面馆')
  service.endJourney({ keepMemories: false, relayLetter: '会好起来的' })
  assert.equal(service.getArchiveMode(), true)
  const [archive] = service.listArchives()
  assert.equal(archive.kind, 'breakup'); assert.equal(archive.title, '阿哲'); assert.equal(archive.keptMemories, false); assert.equal(archive.daysLeft, 30)
  service.startNewJourney()
  assert.equal(service.getArchiveMode(), false)
  const profile = service.getProfile()
  assert.equal(profile.nickname.value, '小鹿'); assert.equal(profile.relationship.value, '')
  assert.equal(service.listArchives().length, 1)
})
test('deleting archives removes their records; deleting the last journey returns to a fresh start', () => {
  startAs('pet', '豆豆')
  service.saveMessage('想它了')
  service.endJourney({})
  const id = service.listArchives()[0].id
  service.deleteArchive(id)
  assert.equal(saved.messages.length, 0); assert.equal(saved.journeys.length, 0)
  assert.equal(service.getOverview().hasGuest, false); assert.equal(service.getArchiveMode(), false)
  assert.throws(() => service.deleteArchive(id), { code: 'ARCHIVE_NOT_FOUND' })
})
