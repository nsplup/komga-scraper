/** 全角字符转半角（含全角空格） */
export function convertFullToHalf (str) {
  if (!str) return ''
  return str
    .replace(/[\uff01-\uff5e]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, ' ')
}

/**
 * 公共归一化基础：全角→半角 → NFC → 去控制字符 → 小写 → 合并空格
 */
export function normalizeBase (input) {
  if (!input) return ''
  return convertFullToHalf(input)
    .normalize('NFC')
    .replace(/\p{C}/gu, '')
    .toLocaleLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

// ==================== 异体字折叠 ====================

/**
 * 常见异体字 / 旧字体 → 常用字形映射（单向折叠，已去重）
 *
 * 数据来源：
 * - JRA-VAN 地方競馬騎手/調教師名異体字変換ルール（冨→富、邉/邊→辺、髙→高、﨑→崎）
 * - 人名用漢字許容字体表 / 常用漢字旧字体（文化庁資料等）
 * - 日本産業規格 JIS X 0213 新旧字体対応
 * - IPA MJ縮退マップ（戸籍統一文字 → JIS X 0213 候选）
 * - 字形通用惯例（嶋/嶌→島、舘→館等）
 *
 * 注意：本表只做单向折叠（异体 → 常用），不做双向等价类；
 * 索引与查询侧需保持一致，规则调整后建议重建索引。
 */
const KANJI_VARIANTS = new Map([
  // ---- 高频人名/地名/字形异体字 ----
  ['冨', '富'],
  ['髙', '高'],
  ['﨑', '崎'],
  ['嵜', '崎'],
  ['㟢', '崎'],
  ['邊', '辺'],
  ['邉', '辺'],
  ['濵', '浜'],
  ['嶋', '島'],
  ['嶌', '島'],
  ['舘', '館'],
  ['會', '会'],
  ['團', '団'],
  ['證', '証'],
  ['轉', '転'],
  ['惡', '悪'],
  ['壓', '圧'],
  ['假', '仮'],
  ['價', '価'],
  ['畫', '画'],
  ['懷', '懐'],
  ['繪', '絵'],
  ['殼', '殻'],
  ['覺', '覚'],
  ['學', '学'],
  ['嶽', '岳'],
  ['樂', '楽'],
  ['勸', '勧'],
  ['卷', '巻'],
  ['歡', '歓'],
  ['罐', '缶'],
  ['觀', '観'],
  ['關', '関'],
  ['顏', '顔'],
  ['歸', '帰'],
  ['氣', '気'],
  ['龜', '亀'],
  ['僞', '偽'],
  ['戲', '戯'],
  ['舊', '旧'],
  ['擧', '挙'],
  ['狹', '狭'],
  ['曉', '暁'],
  ['區', '区'],
  ['驅', '駆'],
  ['勳', '勲'],
  ['徑', '径'],
  ['惠', '恵'],
  ['溪', '渓'],
  ['經', '経'],
  ['繼', '継'],
  ['莖', '茎'],
  ['螢', '蛍'],
  ['輕', '軽'],
  ['鷄', '鶏'],
  ['藝', '芸'],
  ['缺', '欠'],
  ['儉', '倹'],
  ['劍', '剣'],
  ['劒', '剣'],
  ['檢', '検'],
  ['權', '権'],
  ['獻', '献'],
  ['縣', '県'],
  ['險', '険'],
  ['顯', '顕'],
  ['驗', '験'],
  ['嚴', '厳'],
  ['效', '効'],
  ['廣', '広'],
  ['號', '号'],
  ['國', '国'],
  ['濟', '済'],
  ['碎', '砕'],
  ['劑', '剤'],
  ['櫻', '桜'],
  ['雜', '雑'],
  ['參', '参'],
  ['慘', '惨'],
  ['棧', '桟'],
  ['蠶', '蚕'],
  ['贊', '賛'],
  ['殘', '残'],
  ['絲', '糸'],
  ['齒', '歯'],
  ['兒', '児'],
  ['辭', '辞'],
  ['濕', '湿'],
  ['實', '実'],
  ['寫', '写'],
  ['釋', '釈'],
  ['壽', '寿'],
  ['收', '収'],
  ['從', '従'],
  ['澁', '渋'],
  ['獸', '獣'],
  ['縱', '縦'],
  ['肅', '粛'],
  ['處', '処'],
  ['敍', '叙'],
  ['獎', '奨'],
  ['將', '将'],
  ['燒', '焼'],
  ['稱', '称'],
  ['乘', '乗'],
  ['條', '条'],
  ['淨', '浄'],
  ['疊', '畳'],
  ['穗', '穂'],
  ['粹', '粋'],
  ['醉', '酔'],
  ['隨', '随'],
  ['髓', '髄'],
  ['數', '数'],
  ['樞', '枢'],
  ['瀨', '瀬'],
  ['聲', '声'],
  ['齊', '斉'],
  ['雙', '双'],
  ['剩', '剰'],
  ['巢', '巣'],
  ['帶', '帯'],
  ['滯', '滞'],
  ['臺', '台'],
  ['瀧', '滝'],
  ['澤', '沢'],
  ['膽', '胆'],
  ['驛', '駅'],
  ['圓', '円'],
  ['緣', '縁'],
  ['鹽', '塩'],
  ['奧', '奥'],
  ['應', '応'],
  ['歐', '欧'],
  ['毆', '殴'],
  ['穩', '穏'],
  ['壞', '壊'],
])

/** 单字符异体字折叠 */
function foldKanjiVariants (input) {
  if (!input) return ''
  let result = ''
  for (const ch of input) {
    result += KANJI_VARIANTS.get(ch) ?? ch
  }
  return result
}

/**
 * 标题归一化：URL 解码 → 异体字折叠 → normalizeBase → 标点/符号→空格 → 合并空格
 */
export function normalizeStr (input) {
  if (!input) return ''
  let decoded = input
  try {
    if (typeof input === 'string' && input.includes('%')) decoded = decodeURIComponent(input)
  } catch {
    decoded = input
  }
  return normalizeBase(foldKanjiVariants(decoded))
    .replace(/[\p{P}\p{Z}\p{S}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// ==================== 首字母大写 ====================

/** CJK 检测：汉字 / 假名 / CJK 符号 */
const CJK_RE = /[\u3000-\u9FFF\uF900-\uFAFF]/

/**
 * 英文单词首字母大写：空格或短横线分隔的拉丁单词首字母大写
 * 含 CJK 字符时整串跳过，保持小写
 */
function capitalizeLatin (input) {
  if (CJK_RE.test(input)) return input
  return input
    .toLowerCase()
    .replace(/(^|[\s-])([a-z])/g, (_, sep, ch) => sep + ch.toUpperCase())
}

// ==================== 专用归一化函数 ====================

/**
 * 作者归一化：异体字折叠 → normalizeBase → 标点/符号→空格 → CJK 间空格归并 → 英文首字母大写
 * 输出即规范形（key 与输出同源），跨书籍聚合必然一致。
 */
export function normalizeAuthor (input) {
  if (!input) return ''
  return capitalizeLatin(
    normalizeBase(foldKanjiVariants(input))
      .replace(/[\p{P}\p{S}]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/(?<=[\u3000-\u9FFF\uF900-\uFAFF])\s+|\s+(?=[\u3000-\u9FFF\uF900-\uFAFF])/g, '')
  )
}

/**
 * 标签归一化：normalizeBase → 英文首字母大写（保留标点与符号）
 * 标签里异体字场景较少，暂不折叠；如实际遇到可同样加 foldKanjiVariants。
 */
export function normalizeTag (input) {
  if (!input) return ''
  return capitalizeLatin(normalizeBase(input))
}