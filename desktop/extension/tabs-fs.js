// 标签收纳本地目录实时同步（File System Access API + IndexedDB 句柄持久化）。
// 仅在支持 showDirectoryPicker 的浏览器（Chrome / Edge）启用；Firefox 自动降级为空操作。

const ccTabStashFS = (() => {
  const DB_NAME = 'cc-tabstash-fs'
  const STORE = 'handles'
  const KEY = 'syncDir'

  const supported = () => typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function' && typeof indexedDB !== 'undefined'

  function openDb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE)
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  }

  async function saveHandle(handle) {
    const db = await openDb()
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).put(handle, KEY)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  }

  async function getHandle() {
    if (!supported()) return null
    try {
      const db = await openDb()
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readonly')
        const req = tx.objectStore(STORE).get(KEY)
        req.onsuccess = () => resolve(req.result || null)
        req.onerror = () => reject(req.error)
      })
    } catch {
      return null
    }
  }

  async function clearHandle() {
    if (!supported()) return
    const db = await openDb()
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).delete(KEY)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  }

  async function pickDirectory() {
    if (!supported()) throw new Error('当前浏览器不支持直接绑定本地目录，请使用下方的“下载文件”导出')
    const handle = await window.showDirectoryPicker({ mode: 'readwrite' })
    await saveHandle(handle)
    return handle
  }

  async function ensurePermission(handle, interactive = false) {
    if (!handle) return false
    const opts = { mode: 'readwrite' }
    if ((await handle.queryPermission(opts)) === 'granted') return true
    if (interactive && (await handle.requestPermission(opts)) === 'granted') return true
    return false
  }

  /** 将当前标签收纳数据写入绑定的本地目录（index.json + 各分类 .md + snapshots/）。 */
  async function syncToDirectory(state, interactive = false) {
    const handle = await getHandle()
    if (!handle) throw new Error('尚未绑定本地目录')
    const ok = await ensurePermission(handle, interactive)
    if (!ok) throw new Error('需要重新授权访问该本地目录（请点击“立即同步”确认授权）')

    const files = ccTabStashIO.toFolderFiles(state)
    let written = 0
    for (const [name, content] of Object.entries(files)) {
      const fh = await handle.getFileHandle(name, { create: true })
      const w = await fh.createWritable()
      await w.write(content)
      await w.close()
      written++
    }
    return { dirName: handle.name, written }
  }

  return {
    supported,
    getHandle,
    clearHandle,
    pickDirectory,
    ensurePermission,
    syncToDirectory,
  }
})()
