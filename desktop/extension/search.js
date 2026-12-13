// 上传本地图片到搜索引擎：支持拖拽、Ctrl+V 剪贴板粘贴、搜前局部框选裁剪；只在点击时发给被点的那个引擎。
;(() => {
  const $ = (id) => document.getElementById(id)
  const cv = $('cv')
  const ctx = cv.getContext('2d')
  let curFile = null
  let curImg = null
  let crop = null // { x, y, w, h } in natural pixels
  let dragStart = null

  function setMsg(t, cls = '') {
    $('msg').textContent = t
    $('msg').className = cls
  }

  function postForm(action, fields, files = {}) {
    const f = document.createElement('form')
    f.method = 'post'
    f.action = action
    f.target = '_blank'
    if (Object.keys(files).length) f.enctype = 'multipart/form-data'
    for (const [k, v] of Object.entries(fields)) {
      const i = document.createElement('input')
      i.type = 'hidden'
      i.name = k
      i.value = v
      f.append(i)
    }
    for (const [k, file] of Object.entries(files)) {
      const i = document.createElement('input')
      i.type = 'file'
      i.name = k
      const dt = new DataTransfer()
      dt.items.add(file)
      i.files = dt.files
      f.append(i)
    }
    document.body.append(f)
    f.submit()
    f.remove()
  }

  const toBase64 = (file) =>
    new Promise((ok, no) => {
      const r = new FileReader()
      r.onload = () => ok(String(r.result).split(',')[1] || '')
      r.onerror = () => no(r.error)
      r.readAsDataURL(file)
    })

  function draw() {
    if (!curImg) return
    ctx.clearRect(0, 0, cv.width, cv.height)
    ctx.drawImage(curImg, 0, 0, cv.width, cv.height)
    if (crop && crop.w > 4 && crop.h > 4) {
      ctx.fillStyle = 'rgba(0,0,0,0.45)'
      ctx.fillRect(0, 0, cv.width, cv.height)
      ctx.drawImage(curImg, crop.x, crop.y, crop.w, crop.h, crop.x, crop.y, crop.w, crop.h)
      ctx.strokeStyle = '#3b82f6'
      ctx.lineWidth = Math.max(2, Math.round(cv.width / 250))
      ctx.strokeRect(crop.x, crop.y, crop.w, crop.h)
      $('cropInfo').textContent = `已框选局部区域：${Math.round(crop.w)} × ${Math.round(crop.h)} px`
    } else {
      $('cropInfo').textContent = `原图：${curImg.naturalWidth} × ${curImg.naturalHeight} px（拖动可框选局部区域）`
    }
  }

  function loadFile(file) {
    if (!file || !file.type.startsWith('image/')) return setMsg('请选择或粘贴一张图片', 'err')
    curFile = file
    crop = null
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      curImg = img
      cv.width = img.naturalWidth
      cv.height = img.naturalHeight
      $('stageWrap').classList.remove('hidden')
      draw()
      setMsg('')
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      setMsg('图片无法解码', 'err')
    }
    img.src = url
  }

  async function getSearchFile() {
    if (!curFile) return null
    if (!crop || crop.w <= 8 || crop.h <= 8 || !curImg) return curFile
    const c = document.createElement('canvas')
    c.width = Math.round(crop.w)
    c.height = Math.round(crop.h)
    c.getContext('2d').drawImage(curImg, crop.x, crop.y, crop.w, crop.h, 0, 0, c.width, c.height)
    const blob = await new Promise((ok) => c.toBlob(ok, 'image/png'))
    return blob ? new File([blob], 'crop.png', { type: 'image/png' }) : curFile
  }

  const canvasPt = (e) => {
    const r = cv.getBoundingClientRect()
    return { x: ((e.clientX - r.left) / r.width) * cv.width, y: ((e.clientY - r.top) / r.height) * cv.height }
  }

  cv.addEventListener('mousedown', (e) => {
    if (!curImg) return
    dragStart = canvasPt(e)
    crop = { x: dragStart.x, y: dragStart.y, w: 0, h: 0 }
  })
  window.addEventListener('mousemove', (e) => {
    if (!dragStart) return
    const p = canvasPt(e)
    crop = { x: Math.max(0, Math.min(dragStart.x, p.x)), y: Math.max(0, Math.min(dragStart.y, p.y)), w: Math.abs(p.x - dragStart.x), h: Math.abs(p.y - dragStart.y) }
    draw()
  })
  window.addEventListener('mouseup', () => {
    if (!dragStart) return
    dragStart = null
    if (crop && (crop.w < 8 || crop.h < 8)) crop = null
    draw()
  })

  $('resetCrop').onclick = () => {
    crop = null
    draw()
  }

  const drop = $('drop')
  drop.onclick = () => $('file').click()
  $('file').onchange = () => $('file').files[0] && loadFile($('file').files[0])
  drop.ondragover = (e) => (e.preventDefault(), drop.classList.add('over'))
  drop.ondragleave = () => drop.classList.remove('over')
  drop.ondrop = (e) => {
    e.preventDefault()
    drop.classList.remove('over')
    if (e.dataTransfer?.files?.[0]) loadFile(e.dataTransfer.files[0])
  }
  document.addEventListener('paste', (e) => {
    const item = [...(e.clipboardData?.items || [])].find((it) => it.type.startsWith('image/'))
    if (item) loadFile(item.getAsFile())
  })

  const ENGINES = {
    tineye: (file) => postForm('https://tineye.com/search', {}, { image: file }),
    google: (file) => postForm('https://www.google.com/searchbyimage/upload', { image_content: '' }, { encoded_image: file }),
    bing: async (file) => postForm('https://www.bing.com/images/search?view=detailv2&iss=sbiupload&FORM=SBIHMP', { imageBin: await toBase64(file) }),
    yandex: () => window.open('https://yandex.com/images/', '_blank', 'noopener'),
    baidu: () => window.open('https://graph.baidu.com/pcpage/index?tpl_from=pc', '_blank', 'noopener'),
  }

  for (const b of document.querySelectorAll('button[data-e]')) {
    b.onclick = async () => {
      const eng = b.dataset.e
      if (eng === 'yandex' || eng === 'baidu') {
        const f = await getSearchFile()
        if (f) {
          try {
            await navigator.clipboard.write([new ClipboardItem({ [f.type || 'image/png']: f })])
            setMsg('已把图片复制到剪贴板，在新标签页按 Ctrl+V 粘贴即可识图', 'ok')
          } catch {
            setMsg('已打开引擎页面，请在页面中上传图片')
          }
        }
        return ENGINES[eng]()
      }
      const file = await getSearchFile()
      if (!file) return setMsg('先选择、拖入或粘贴一张图片', 'err')
      setMsg('')
      await ENGINES[eng](file)
    }
  }
})()
