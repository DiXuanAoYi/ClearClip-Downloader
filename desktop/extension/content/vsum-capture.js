// MAIN world 轻量化字幕拦截器：直接捕获 YouTube / B 站播放器已带合法签名与 PO Token 的字幕数据，
// 避免重复拉取 1MB+ 页面 HTML 或因 WBI 签名 / PO Token 缺失导致空返回。
;(() => {
  if (globalThis.__ccVsumCapInstalled) return
  globalThis.__ccVsumCapInstalled = true

  const EVT = 'cc-vsum-cap-data'
  const emit = (detail) => {
    try {
      window.dispatchEvent(new CustomEvent(EVT, { detail: JSON.stringify(detail) }))
    } catch {
      // 忽略序列化异常
    }
  }

  // 1. 主动响应内容脚本查询当前页面实时播放器对象（YouTube SPA 切视频后依然最新）
  window.addEventListener('cc-vsum-cap-query', () => {
    try {
      const mp = document.getElementById('movie_player')
      const pr = mp?.getPlayerResponse?.() || window.ytInitialPlayerResponse
      if (pr && typeof pr === 'object') {
        const cap = pr?.captions?.playerCaptionsTracklistRenderer?.captionTracks
        const vd = pr?.videoDetails || {}
        if (Array.isArray(cap) || vd.videoId) {
          emit({
            kind: 'yt-player',
            videoId: vd.videoId || '',
            title: vd.title || '',
            lengthSec: Number(vd.lengthSeconds) || 0,
            description: vd.shortDescription || '',
            tracks: (cap || []).map((t) => ({
              url: t.baseUrl || '',
              lang: t.languageCode || '',
              name: t.name?.simpleText || (t.name?.runs || []).map((r) => r.text).join('') || t.languageCode || '',
              auto: t.kind === 'asr',
            })).filter((t) => t.url),
          })
        }
      }
      // B 站 __INITIAL_STATE__ 实时信息
      const bs = window.__INITIAL_STATE__
      if (bs?.videoData?.bvid) {
        emit({
          kind: 'bili-state',
          bvid: bs.videoData.bvid,
          cid: bs.videoData.cid || bs.cid || 0,
          title: bs.videoData.title || '',
          duration: bs.videoData.duration || 0,
        })
      }
    } catch {
      // 忽略宿主页面异常
    }
  })

  const isSubUrl = (u) => /api\/timedtext|aisubtitle\.hdslb\.com|x\/player\/(?:wbi\/)?v2|\.(?:vtt|srt)(?:\?|$)/i.test(String(u || ''))

  // 2. 轻量化钩住 fetch，仅在命中的字幕接口上克隆读取文本
  const origFetch = window.fetch
  if (typeof origFetch === 'function') {
    window.fetch = function (...args) {
      const p = origFetch.apply(this, args)
      try {
        const url = typeof args[0] === 'string' ? args[0] : args[0]?.url || ''
        if (isSubUrl(url)) {
          p.then((res) => {
            if (!res?.ok) return
            res.clone().text().then((text) => {
              if (text && text.trim()) emit({ kind: 'net-sub', url, text: text.slice(0, 1_200_000), page: location.href })
            }).catch(() => {})
          }).catch(() => {})
        }
      } catch {}
      return p
    }
  }

  // 3. 轻量化钩住 XHR（B 站部分版本与通用播放器走 XHR）
  const origOpen = XMLHttpRequest.prototype.open
  const origSend = XMLHttpRequest.prototype.send
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__ccSubUrl = typeof url === 'string' ? url : String(url || '')
    return origOpen.call(this, method, url, ...rest)
  }
  XMLHttpRequest.prototype.send = function (...args) {
    if (this.__ccSubUrl && isSubUrl(this.__ccSubUrl)) {
      this.addEventListener('load', () => {
        try {
          const text = typeof this.responseText === 'string' ? this.responseText : ''
          if (text.trim()) emit({ kind: 'net-sub', url: this.__ccSubUrl, text: text.slice(0, 1_200_000), page: location.href })
        } catch {}
      }, { once: true })
    }
    return origSend.apply(this, args)
  }
})()
