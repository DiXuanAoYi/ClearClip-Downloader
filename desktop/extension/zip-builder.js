// 零依赖纯 JS ZIP 打包器（Store 无压缩模式 + CRC-32 + UTF-8 文件名支持）。
// 供媒体总览批量打包图片、Markdown 网页保存打包图文等使用；不依赖浏览器接口，可单元测试。
const ccZip = (() => {
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256)
    for (let i = 0; i < 256; i++) {
      let c = i
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      t[i] = c >>> 0
    }
    return t
  })()

  function crc32(bytes) {
    let c = 0xffffffff
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }

  const enc = new TextEncoder()

  function dosTimeDate(date = new Date()) {
    const d = date instanceof Date ? date : new Date(date)
    const yr = Math.max(1980, Math.min(2107, d.getFullYear()))
    const time = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((d.getSeconds() >> 1) & 0x1f)
    const dt = (((yr - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0x0f) << 5) | (d.getDate() & 0x1f)
    return { time, date: dt }
  }

  /** 清理 ZIP 条目名：保留子目录斜杠，去掉非法字符和路径穿越。 */
  function safeEntryName(name, fallback = 'file.bin') {
    const parts = String(name || '')
      .replace(/\\/g, '/')
      .split('/')
      .map((s) => s.replace(/[<>:"|?*\x00-\x1f]/g, '_').replace(/^\.+$/, '').trim())
      .filter(Boolean)
    return parts.length ? parts.join('/') : fallback
  }

  /** 去重条目名：重复时在扩展名前加 (2)、(3)。 */
  function dedupNames(entries) {
    const used = new Set()
    return entries.map((e, idx) => {
      const base = safeEntryName(e.name, `item_${idx + 1}.bin`)
      let cur = base
      let n = 2
      while (used.has(cur.toLowerCase())) {
        const dot = base.lastIndexOf('.')
        const slash = base.lastIndexOf('/')
        cur = dot > slash + 1 ? `${base.slice(0, dot)} (${n})${base.slice(dot)}` : `${base} (${n})`
        n++
      }
      used.add(cur.toLowerCase())
      return { ...e, name: cur }
    })
  }

  /**
   * 打包为 Uint8Array。
   * entries: [{ name: string, data: Uint8Array | ArrayBuffer | string, date?: Date }]
   */
  function buildZip(entries) {
    const list = dedupNames(entries || []).map((e) => {
      let bytes
      if (e.data instanceof Uint8Array) bytes = e.data
      else if (e.data instanceof ArrayBuffer) bytes = new Uint8Array(e.data)
      else if (typeof e.data === 'string') bytes = enc.encode(e.data)
      else bytes = new Uint8Array(0)
      return { nameBytes: enc.encode(e.name), bytes, crc: crc32(bytes), dt: dosTimeDate(e.date) }
    })

    let localTotal = 0
    let cdTotal = 0
    for (const f of list) {
      localTotal += 30 + f.nameBytes.length + f.bytes.length
      cdTotal += 46 + f.nameBytes.length
    }
    const out = new Uint8Array(localTotal + cdTotal + 22)
    const dv = new DataView(out.buffer)
    const offsets = []
    let pos = 0

    // Local file headers + file data
    for (const f of list) {
      offsets.push(pos)
      dv.setUint32(pos, 0x04034b50, true) // signature
      dv.setUint16(pos + 4, 20, true) // version needed (2.0)
      dv.setUint16(pos + 6, 0x0800, true) // UTF-8 flag
      dv.setUint16(pos + 8, 0, true) // compression: store
      dv.setUint16(pos + 10, f.dt.time, true)
      dv.setUint16(pos + 12, f.dt.date, true)
      dv.setUint32(pos + 14, f.crc, true)
      dv.setUint32(pos + 18, f.bytes.length, true)
      dv.setUint32(pos + 22, f.bytes.length, true)
      dv.setUint16(pos + 26, f.nameBytes.length, true)
      dv.setUint16(pos + 28, 0, true)
      pos += 30
      out.set(f.nameBytes, pos)
      pos += f.nameBytes.length
      out.set(f.bytes, pos)
      pos += f.bytes.length
    }

    const cdStart = pos
    // Central directory headers
    for (let i = 0; i < list.length; i++) {
      const f = list[i]
      dv.setUint32(pos, 0x02014b50, true) // signature
      dv.setUint16(pos + 4, 20, true) // version made by
      dv.setUint16(pos + 6, 20, true) // version needed
      dv.setUint16(pos + 8, 0x0800, true) // UTF-8 flag
      dv.setUint16(pos + 10, 0, true) // store
      dv.setUint16(pos + 12, f.dt.time, true)
      dv.setUint16(pos + 14, f.dt.date, true)
      dv.setUint32(pos + 16, f.crc, true)
      dv.setUint32(pos + 20, f.bytes.length, true)
      dv.setUint32(pos + 24, f.bytes.length, true)
      dv.setUint16(pos + 28, f.nameBytes.length, true)
      dv.setUint16(pos + 30, 0, true) // extra len
      dv.setUint16(pos + 32, 0, true) // comment len
      dv.setUint16(pos + 34, 0, true) // disk start
      dv.setUint16(pos + 36, 0, true) // internal attrs
      dv.setUint32(pos + 38, 0, true) // external attrs
      dv.setUint32(pos + 42, offsets[i], true)
      pos += 46
      out.set(f.nameBytes, pos)
      pos += f.nameBytes.length
    }

    // End of central directory record
    dv.setUint32(pos, 0x06054b50, true)
    dv.setUint16(pos + 4, 0, true)
    dv.setUint16(pos + 6, 0, true)
    dv.setUint16(pos + 8, list.length, true)
    dv.setUint16(pos + 10, list.length, true)
    dv.setUint32(pos + 12, cdTotal, true)
    dv.setUint32(pos + 16, cdStart, true)
    dv.setUint16(pos + 20, 0, true)

    return out
  }

  return { crc32, safeEntryName, dedupNames, buildZip }
})()
globalThis.ccZip = ccZip
