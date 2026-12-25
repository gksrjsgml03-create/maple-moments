// 카드 이동과 스펙 창이 같은 요청을 공유한다. 느린 응답은 원래 카드의 DOM만 갱신한다.
const conversions = (() => {
  const requests = new WeakMap()
  const keys = [
    ['converted', '템환산'],
    ['hexaConverted', '헥사환산'],
  ]
  const fmt = (n) => n.toLocaleString('ko-KR')
  function load(row) {
    if (
      (!row?.conversion || row.conversion.hexaConverted != null) &&
      (!row?.peer || row.peer.coreIndex != null)
    )
      return Promise.resolve()
    if (requests.has(row)) return requests.get(row)
    const task = fetch(
      '/api/spec?' + new URLSearchParams({ id: row.specId, tab: 'conversion' }),
    )
      .then(async (res) => {
        if (!res.ok) return
        const result = await res.json()
        if (result.peer) row.peer = result.peer
        if (Number.isSafeInteger(result.hexaConverted)) {
          row.conversion = {
            ...row.conversion,
            hexaConverted: result.hexaConverted,
          }
        }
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
  // 외부 환산 계수가 없는 직업은 넥슨 직업 표본 대비 지수로 명확히 구분한다.
  function paintPeer(root, row) {
    root.replaceChildren()
    for (const [label, value] of [
      ['전투력 지수', row.peer.powerIndex],
      ['코어 지수', row.peer.coreIndex],
    ]) {
      const el = document.createElement('span')
      el.textContent = label + ' ' + (value == null ? '—' : fmt(value))
      root.append(el)
    }
  }
  function show(rows, stage, index) {
    const row = rows[index]
    if (!row?.conversion && !row?.peer) return
    const strip = stage
      .querySelectorAll('article')
      [index].querySelector('.compare')
    if (!strip.classList.contains('conversionStrip'))
      strip.title =
        strip.textContent +
        (row.conversion
          ? ' · 380 기준 실험 추정'
          : ' · 같은 직업 표본 중앙값 100') +
        ' · 스펙 보기에서 상세 확인'
    strip.classList.add('conversionStrip')
    const render = () =>
      row.conversion ? paint(strip, row, null, false) : paintPeer(strip, row)
    render()
    load(row).then(render)
  }
  // 집계 기준과 단위를 함께 표기한다. 표본 중앙값은 전체 서버 순위가 아니다.
  function peerPanel(body, row) {
    const block = document.createElement('div'),
      heading = document.createElement('small'),
      values = document.createElement('div'),
      note = document.createElement('small')
    block.className = 'conversionPanel peerPanel'
    block.append(heading, values, note)
    body.append(block)
    function update() {
      const p = row.peer
      heading.textContent =
        row.job + ' · 넥슨 보스 표본 ' + p.count + '명 · ' + p.date
      paintPeer(values, row)
      note.textContent =
        '표본 중앙값을 100으로 표시해요. 전투력 ' +
        fmt(p.medianPower) +
        ' · 직업 코어 합 ' +
        fmt(p.medianLevels) +
        '레벨. 스킬·마스터리·강화 코어를 합산해요.' +
        (p.levels == null
          ? ''
          : ' 선택한 기록은 ' + fmt(p.levels) + '레벨이에요.')
    }
    update()
    load(row).then(update)
  }
  function panel(body, row, prev) {
    if (row.peer) peerPanel(body, row)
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
        (row.conversion.validation
          ? ' · 별도 검증 ' +
            row.conversion.validation.people +
            '명 · 평균 절대 오차율 템 ' +
            row.conversion.validation.item.toFixed(2) +
            '% / 헥사 ' +
            row.conversion.validation.hexa.toFixed(2) +
            '%'
          : ' · 독립 검증 전') +
        (row.conversion.outside ? ' · 자료 범위 밖 전투력' : '') +
        (row.conversion.hexaConverted == null ? ' · 코어 확인 불가' : '') +
        ' · 보스 전투력으로 템환산을 추정하고 HEXA 코어별 강화 레벨로 헥사환산을 조정해요.'
    }
    paint(values, row, prev, true)
    note.textContent = '380 기준 실험 추정 · 코어 확인 중…'
    Promise.all([load(row), prev?.conversion ? load(prev) : null]).then(() => {
      paint(values, row, prev, true)
      explain()
    })
  }
  return { show, panel }
})()
