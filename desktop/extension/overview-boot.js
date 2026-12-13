(() => {
  const qs = new URLSearchParams(location.search)
  if (qs.get('collage') === '1' || qs.get('shot')) {
    document.documentElement.classList.add('cc-direct-collage')
  }
})()
