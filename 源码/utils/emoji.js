// 按用户看到的完整表情计数：组合表情（👨‍👩‍👧‍👦）、肤色、国旗都算一个；含任何文字或标点就返回 0。
function isPictograph(c) {
  return (c >= 0x1F000 && c <= 0x1FAFF) || (c >= 0x2600 && c <= 0x27BF) || (c >= 0x2300 && c <= 0x23FF) || (c >= 0x2B00 && c <= 0x2BFF) ||
    (c >= 0x2190 && c <= 0x21FF) || (c >= 0x2900 && c <= 0x297F) || c === 0x3030 || c === 0x303D || c === 0x3297 || c === 0x3299 || c === 0xA9 || c === 0xAE || c === 0x2122 || c === 0x203C || c === 0x2049
}
const KEYCAP_BASE = '0123456789#*'
function emojiCount(text) {
  let n = 0, joined = false, flag = 0
  const chars = Array.from(String(text || '').replace(/\s/g, ''))
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i], c = ch.codePointAt(0)
    if (c === 0x200D) { joined = true; continue }
    if (c === 0xFE0E || c === 0xFE0F || c === 0x20E3 || (c >= 0x1F3FB && c <= 0x1F3FF) || (c >= 0xE0020 && c <= 0xE007F)) continue
    if (c >= 0x1F1E6 && c <= 0x1F1FF) { if (flag++ % 2 === 0) n++; joined = false; continue }
    // 键帽表情 1️⃣ #️⃣：数字后面跟着键帽符号才算表情，普通数字仍是文字
    const keycap = KEYCAP_BASE.indexOf(ch) >= 0 && (chars[i + 1] === '\u20E3' || (chars[i + 1] === '\uFE0F' && chars[i + 2] === '\u20E3'))
    if (!keycap && !isPictograph(c)) return 0
    if (!joined) n++
    joined = false; flag = 0
  }
  return n
}
const isEmojiOnly = text => emojiCount(text) > 0
const isSticker = text => { const n = emojiCount(text); return n >= 1 && n <= 3 }
// 建档问答要用文字回答，只发表情会被拦下。
const EMOJI_ONLY_TIP = '先用文字回答这一题，答完就能发表情啦'
module.exports = { emojiCount, isEmojiOnly, isSticker, EMOJI_ONLY_TIP }
