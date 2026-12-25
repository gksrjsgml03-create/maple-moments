// 카드 이동과 스펙 창이 같은 요청을 공유한다. 느린 응답은 원래 카드의 DOM만 갱신한다.
const conversions = (() => {
  const requests = new WeakMap()
  const keys = [
    ['converted', '템환산'],
    ['hexaConverted', '헥사환산'],
  ]
  const fmt = (n) => n.toLocaleString('ko-KR')
  function load(row) {
    if (!row?.conversion || row.conversion.hexaConverted != null)
      return Promise.resolve()
    if (requests.has(row)) return requests.get(row)
    const task = fetch(
      '/api/spec?' + new URLSearchParams({ id: row.specId, tab: 'conversion' }),
    )
      .then(async (res) => {
        if (!res.ok) return
        const result = await res.json()
        if (Number.isSafeInteger(result.hexaConverted)) row.conversion = result
      })
      // 코어가 없어도 템환산은 유지한다. 카드를 다시 열면 실패한 조회를 재시도할 수 있다.
      .catch(() => {})
      .finally(() => requests.delete(row))
    requests.set(row, task)
    return task
  }
  function paint(root, row, prev, full) {
    root.replaceChildren()
    for (const [key, title] of keys) {
      const cell = document.createElement('span')
      const value = row.conversion[key],
        old = prev?.conversion?.[key]
      const label = title + (full ? ' (380)' : '')
      cell.textContent = label + (value == null ? ' —' : ' ≈ ' + fmt(value))
      if (full && value != null && old != null) {
        const change = value - old
        const delta = document.createElement('small')
        delta.textContent =
          change === 0 ? '변동 없음' : (change > 0 ? '+' : '') + fmt(change)
        delta.className = change > 0 ? 'gain' : change < 0 ? 'loss' : ''
        cell.append(delta)
      }
      root.append(cell)
    }
  }
  function show(rows, stage, index) {
    const row = rows[index]
    if (!row?.conversion) return
    const strip = stage
      .querySelectorAll('article')
      [index].querySelector('.compare')
    if (!strip.classList.contains('conversionStrip'))
      strip.title =
        strip.textContent + ' · 380 기준 실험 추정 · 스펙 보기에서 상세 확인'
    strip.classList.add('conversionStrip')
    paint(strip, row, null, false)
    load(row).then(() => paint(strip, row, null, false))
  }
  function panel(body, row, prev) {
    const root = document.createElement('div')
    root.className = 'conversionPanel'
    body.append(root)
    if (!row.conversion) {
      root.textContent = '템환산·헥사환산 (380) · 이 직업의 보정 자료가 없어요.'
      return
    }
    const values = document.createElement('div'),
      note = document.createElement('small')
    root.append(values, note)
    const explain = () => {
      note.textContent =
        row.job +
        ' · 보정 ' +
        row.conversion.count +
        '건 · 실험 추정' +
        (row.conversion.count === 1 ? ' · 다른 캐릭터 검증 전' : '') +
        (row.conversion.outside ? ' · 자료 범위 밖 전투력' : '') +
        (row.conversion.hexaConverted == null ? ' · 코어 확인 불가' : '') +
        ' · 보스 전투력으로 템환산을 추정하고 HEXA 코어별 강화 레벨로 헥사환산을 조정해요.'
    }
    paint(values, row, prev, true)
    note.textContent = '380 기준 실험 추정 · 코어 확인 중…'
    Promise.all([load(row), load(prev)]).then(() => {
      paint(values, row, prev, true)
      explain()
    })
  }
  return { show, panel }
})()
