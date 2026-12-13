// 稍后看：列表存在扩展本地（离线也能用），同一链接只留一条。支持标签、备注、归档、搜索、按域名筛选、导出 Markdown / HTML 书签。
// 纯函数部分可以单元测试，存取用 storage.local。

const LATER_MAX = 300

/** 判断是不是同一个页面：忽略 # 后面的部分和末尾的斜杠。 */
function laterKey(url) {
  try {
    const u = new URL(url)
    u.hash = ''
    return u.href.replace(/\/$/, '')
  } catch {
    return String(url || '')
  }
}

function laterHost(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase()
  } catch {
    return ''
  }
}

function cleanLaterTags(tags) {
  const arr = Array.isArray(tags) ? tags : typeof tags === 'string' ? tags.split(/[,，\s]+/) : []
  return [...new Set(arr.map((t) => String(t || '').trim().slice(0, 24)).filter(Boolean))].slice(0, 12)
}

/** 加一条。已经有的不重复添加，只把它提到最前面并重新标成未看（保留已有标签和备注）。返回 { list, added }。 */
function laterAdd(list, item, now = Date.now()) {
  const url = String(item.url || '')
  if (!/^https?:\/\//i.test(url)) return { list, added: false, invalid: true }
  const key = laterKey(url)
  const prev = list.find((x) => laterKey(x.url) === key)
  const rest = list.filter((x) => laterKey(x.url) !== key)
  const had = !!prev
  const entry = {
    url,
    title: String(item.title || prev?.title || '').slice(0, 200),
    icon: item.icon || prev?.icon || '',
    at: now,
    seen: false,
    tags: item.tags !== undefined ? cleanLaterTags(item.tags) : cleanLaterTags(prev?.tags),
    note: item.note !== undefined ? String(item.note || '').slice(0, 500) : String(prev?.note || ''),
  }
  return { list: [entry, ...rest].slice(0, LATER_MAX), added: !had }
}

const laterRemove = (list, url) => list.filter((x) => laterKey(x.url) !== laterKey(url))
const laterSeen = (list, url, seen = true) => list.map((x) => (laterKey(x.url) === laterKey(url) ? { ...x, seen } : x))
const laterUnseen = (list) => list.filter((x) => !x.seen).length

function laterUpdateMeta(list, url, patch = {}) {
  const k = laterKey(url)
  return list.map((x) => {
    if (laterKey(x.url) !== k) return x
    return {
      ...x,
      ...(patch.title !== undefined ? { title: String(patch.title || '').slice(0, 200) } : {}),
      ...(patch.tags !== undefined ? { tags: cleanLaterTags(patch.tags) } : {}),
      ...(patch.note !== undefined ? { note: String(patch.note || '').slice(0, 500) } : {}),
      ...(patch.seen !== undefined ? { seen: !!patch.seen } : {}),
    }
  })
}

function laterFilter(list, { q = '', tag = '', host = '', state = 'all' } = {}) {
  const qq = String(q || '').trim().toLowerCase()
  const tg = String(tag || '').trim().toLowerCase()
  const hs = String(host || '').trim().toLowerCase()
  return (list || []).filter((x) => {
    if (state === 'unseen' && x.seen) return false
    if (state === 'seen' && !x.seen) return false
    if (hs && laterHost(x.url) !== hs) return false
    if (tg && !cleanLaterTags(x.tags).some((t) => t.toLowerCase() === tg)) return false
    if (qq) {
      const hay = `${x.title || ''} ${x.url || ''} ${x.note || ''} ${cleanLaterTags(x.tags).join(' ')}`.toLowerCase()
      if (!hay.includes(qq)) return false
    }
    return true
  })
}

function laterToMarkdown(list) {
  const lines = ['# 稍后看清单', '']
  for (const x of list || []) {
    const chk = x.seen ? 'x' : ' '
    const tags = cleanLaterTags(x.tags).map((t) => `#${t}`).join(' ')
    lines.push(`- [${chk}] [${x.title || x.url}](${x.url})${tags ? ` ${tags}` : ''}`)
    if (x.note) lines.push(`  > ${x.note.replace(/\n/g, '\n  > ')}`)
  }
  return lines.join('\n') + '\n'
}

function laterToBookmarksHtml(list) {
  const escH = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
  const items = (list || [])
    .map((x) => `    <DT><A HREF="${escH(x.url)}" ADD_DATE="${Math.floor((x.at || Date.now()) / 1000)}" TAGS="${escH(cleanLaterTags(x.tags).join(','))}">${escH(x.title || x.url)}</A>${x.note ? `\n    <DD>${escH(x.note)}` : ''}`)
    .join('\n')
  return `<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>ClearClip 稍后看</TITLE>\n<H1>ClearClip 稍后看</H1>\n<DL><p>\n${items}\n</DL><p>\n`
}

async function getLater() {
  if (typeof ccTabStash !== 'undefined') {
    const st = await ccTabStash.loadState()
    return st.items.map((it) => ({ url: it.url, title: it.title, icon: it.favIconUrl, at: it.createdAt, seen: it.seen, tags: it.tags || [], note: it.note || '' }))
  }
  const { later } = await api.storage.local.get('later')
  return Array.isArray(later) ? later : []
}

async function saveLater(list) {
  const arr = Array.isArray(list) ? list : []
  if (typeof ccTabStash !== 'undefined') {
    let st = await ccTabStash.loadState()
    const byKey = new Map()
    for (const x of arr) byKey.set(laterKey(x.url), x)
    // 保留已有条目的分类/打开次数等扩展字段，同步删除、已看、标签、备注与标题修改
    const nextItems = []
    const seenKeys = new Set()
    for (const it of st.items) {
      const k = laterKey(it.url)
      const matched = byKey.get(k)
      if (!matched) continue
      seenKeys.add(k)
      nextItems.push({
        ...it,
        title: matched.title !== undefined ? String(matched.title).slice(0, 200) : it.title,
        seen: !!matched.seen,
        tags: cleanLaterTags(matched.tags),
        note: String(matched.note || '').slice(0, 500),
      })
    }
    st = { ...st, items: nextItems }
    // 若 list 中包含 tabStash 里尚无的新条目，补入默认收集箱
    const extra = arr.filter((x) => !seenKeys.has(laterKey(x.url)))
    if (extra.length) {
      const r = ccTabStash.addItems(
        st,
        extra.map((x) => ({ url: x.url, title: x.title, favIconUrl: x.icon, tags: x.tags, note: x.note })),
        { catId: ccTabStash.INBOX_ID, dedupeMode: 'merge' },
      )
      st = r.state
    }
    await ccTabStash.saveState(st)
    return
  }
  await api.storage.local.set({ later: arr })
}

/** 加进稍后看列表（发送前去掉追踪参数）。返回 { added, invalid }。 */
async function addLater(item) {
  const cleanUrl = typeof tidyUrl === 'function' ? await tidyUrl(item.url) : item.url
  if (typeof ccTabStash !== 'undefined') {
    const st = await ccTabStash.loadState()
    const r = ccTabStash.addItems(st, [{ url: cleanUrl, title: item.title, favIconUrl: item.icon, tags: item.tags, note: item.note }], { catId: ccTabStash.INBOX_ID, dedupeMode: 'merge' })
    if (r.invalid) return { added: false, invalid: true }
    await ccTabStash.saveState(r.state)
    return { added: r.added > 0, invalid: false }
  }
  const r = laterAdd(await getLater(), { ...item, url: cleanUrl })
  if (!r.invalid) await saveLater(r.list)
  return { added: r.added, invalid: !!r.invalid }
}
