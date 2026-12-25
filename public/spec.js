// 검색한 카드의 보스 실측과 추정치를 분리해 보여 준다. 외부 문자열은 textContent만 사용한다.
const openCharacterSpec = (() => {
  const modal = document.querySelector('#spec'),
    nav = modal.querySelector('nav'),
    body = modal.querySelector('#specBody')
  const labels = {
    stats: '환산·능력치',
    gear: '장비',
    buff: '프리셋',
    sets: '세트·펫',
    growth: 'HEXA·심볼',
    account: '유니온·랭킹',
  }
  const percent = new Set([
    '데미지',
    '데미지 + 보공',
    '보스 몬스터 데미지',
    '최종 데미지',
    '방어율 무시',
    '크리티컬 확률',
    '크리티컬 데미지',
    '스탠스',
    '이동속도',
    '점프력',
    '아이템 드롭률',
    '메소 획득량',
    '버프 지속시간',
    '일반 몬스터 데미지',
    '재사용 대기시간 감소 (%)',
    '재사용 대기시간 미적용',
    '속성 내성 무시',
    '상태이상 추가 데미지',
    '무기 숙련도',
    '추가 경험치 획득',
    '소환수 지속시간 증가',
  ])
  const priority = [
    'STR',
    'DEX',
    'INT',
    'LUK',
    'HP',
    'MP',
    '공격력',
    '마력',
    '보스 몬스터 데미지',
    '데미지',
    '데미지 + 보공',
    '크리티컬 데미지',
    '방어율 무시',
    '최종 데미지',
    '크리티컬 확률',
    '아케인포스',
    '어센틱포스',
    '스타포스',
  ]
  const cache = new WeakMap()
  let version = 0
  modal.querySelector('button').onclick = () => modal.close()
  modal.addEventListener('close', () => version++)
  function add(parent, tag, value, cls) {
    const node = document.createElement(tag)
    node.textContent = value ?? ''
    if (cls) node.className = cls
    parent.append(node)
    return node
  }
  const fmt = (n) => n.toLocaleString('ko-KR', { maximumFractionDigits: 6 })
  const dateOf = (row) => row.attributeDate || row.bossDate || row.date
  // 퍼센트 단위 스탯은 두 수치의 차를 %p로 표시한다. 비교값 미수집과 실제 0은 구분한다.
  function metric(parent, key, n, before) {
    const el = add(parent, 'div', '', 'specMetric')
    add(el, 'small', key)
    add(el, 'b', fmt(n) + (percent.has(key) ? '%' : ''))
    if (Number.isFinite(before)) {
      const delta = Number((n - before).toFixed(6))
      if (delta)
        add(
          el,
          'span',
          (delta > 0 ? '+' : '') + fmt(delta) + (percent.has(key) ? '%p' : ''),
          delta > 0 ? 'gain' : 'loss',
        )
    }
  }
  // 외부 환산 점수는 넥슨 실측과 출처가 다르다. 사용자가 선택한 JSON 파일만 읽고
  // 서버로 전송하지 않는다. 같은 닉네임·월드·직업·날짜의 자료만 현재 탭에 연결한다.
  const references = new WeakMap()
  function reference(parent, data, row) {
    const area = add(parent, 'details', '', 'specRef')
    add(area, 'summary', '환산주스탯 기록과 비교')
    const note = add(
      area,
      'p',
      '직접 준비한 JSON 기록을 선택하세요. 환산·헥사환산·DPS는 외부 비교값으로만 표시돼요.',
    )
    const input = add(area, 'input')
    input.type = 'file'
    input.accept = '.json'
    input.setAttribute('aria-label', '비교 기록 JSON')
    const panel = add(area, 'div')
    function show(ref) {
      panel.replaceChildren()
      area.open = true
      const gap = row.power - ref.power
      note.textContent = '외부 기록 · ' + ref.date + ' · ' + ref.name
      add(
        panel,
        'p',
        '기준 전투력 ' +
          fmt(ref.power) +
          ' · ' +
          (row.calculated ? '추정치' : '실측치') +
          ' 차이 ' +
          (gap > 0 ? '+' : '') +
          fmt(gap) +
          ' (' +
          fmt((100 * gap) / ref.power) +
          '%)',
      )
      if (gap !== 0)
        add(panel, 'p', '기준 전투력이 달라요. 조회 시점과 장비를 확인하세요.')
      const grid = add(panel, 'div', '', 'specGrid')
      for (const [key, label] of [
        ['converted', '외부 환산 (380)'],
        ['hexaConverted', '외부 헥사환산 (380)'],
        ['dps', '외부 DPS'],
      ]) {
        if (Number.isSafeInteger(ref[key]) && ref[key] > 0)
          metric(grid, label, ref[key])
      }
    }
    if (references.has(row)) show(references.get(row))
    input.onchange = async () => {
      const file = input.files[0]
      if (!file) return
      references.delete(row)
      panel.replaceChildren()
      try {
        if (file.size > 16384) throw new Error()
        const ref = JSON.parse(await file.text())
        if (!Number.isSafeInteger(ref.power) || ref.power <= 0)
          throw new Error()
        if (
          ref.name !== data.name ||
          ref.world !== row.world ||
          ref.job !== row.job ||
          ref.date !== (row.bossDate || row.date)
        ) {
          note.textContent =
            '닉네임·월드·직업과 전투력 기록일이 일치하는 카드를 선택해 주세요.'
          return
        }
        references.set(row, ref)
        show(ref)
      } catch {
        note.textContent =
          '비교 기록 형식을 확인하세요. JSON 파일은 16KB까지 읽을 수 있어요.'
      }
    }
  }
  function stats(data, row, prev) {
    if (row.power == null) return add(body, 'p', '보스 착용 기록이 없어요.')
    const hero = add(body, 'div', '', 'specPower')
    metric(
      hero,
      row.calculated ? '예상 전투력' : '전투력',
      row.power,
      prev?.power,
    )
    if (prev?.attributeDate)
      add(body, 'p', '이전 스탯 기준일 · ' + prev.attributeDate)
    if (prev?.power != null)
      add(
        hero,
        'small',
        (prev.bossDate || prev.date) +
          (prev.calculated ? ' 추정' : ' 실측') +
          ' 대비',
      )
    if (row.attributeDate)
      add(
        body,
        'p',
        '전투력은 ' +
          row.bossDate +
          ' 기록이에요. 상세 정보는 장비와 전투력이 같은 ' +
          row.attributeDate +
          ' 실측을 참고하세요.',
      )
    conversions.panel(body,row,prev)
    reference(body, data, row)
    if (row.calculated)
      add(
        body,
        'p',
        row.referenceDate
          ? row.referenceDate +
              ' 보스 실측에 장비 변화만 반영한 예상 스탯이에요. 전투력은 보조 프리셋도 함께 검토해요.'
          : '미착용 보스 장비와 확인된 프리셋의 변화량을 적용한 추정치예요.',
      )
    if (!row.attributes)
      return add(body, 'p', '이 착용 기록에는 함께 저장된 스탯이 없어요.')
    const grid = add(body, 'div', '', 'specGrid')
    for (const key of new Set([...priority, ...Object.keys(row.attributes)])) {
      const value = row.attributes[key]
      if (Number.isFinite(value))
        metric(grid, key, value, prev?.attributes?.[key])
    }
  }
  // 장비의 표기 강화 수치와 잠재 등급은 게임 원본을 사용한다. 점수로 환산하지 않는다.
  function gear(data, row, prev) {
    const grid = add(body, 'div', '', 'specGrid')
    for (const id of [...row.sets[0], ...(row.accessories || [])]) {
      const item = data.catalogue[id],
        slot = item.item_equipment_slot
      const button = add(grid, 'button', '', 'specItem')
      // 기존 장비판의 등급 색상과 아이콘 로딩 처리를 공유한다.
      if (item.item_icon) button.append(gearUI.icon(item))
      const title = add(button, 'small', slot)
      if (+item.starforce) add(title, 'span', '  ★ ' + item.starforce)
      add(
        button,
        'b',
        item.item_name +
          (+item.scroll_upgrade ? ' (+' + item.scroll_upgrade + ')' : ''),
      )
      for (const grade of [
        item.potential_option_grade,
        item.additional_potential_option_grade,
      ]) {
        if (grade) add(button, 'span', grade).dataset.grade = grade
      }
      if (+item.special_ring_level)
        add(button, 'span', 'Lv. ' + item.special_ring_level)
      button.onclick = () => gearUI.inspect(row, prev, data.catalogue, slot)
    }
    if (!grid.children.length) add(body, 'p', '확인된 보스 장비가 없어요.')
  }
  // 탭 전환 중 늦게 도착한 응답은 새 화면을 덮어쓰지 않는다. 같은 카드의 성공 응답만 재사용한다.
  async function render(tab, data, row, prev) {
    const current = ++version
    body.replaceChildren()
    body.scrollTop = 0
    for (const btn of nav.children)
      btn.setAttribute('aria-pressed', String(btn.dataset.key === tab))
    if (tab === 'stats') return stats(data, row, prev)
    if (tab === 'gear') return gear(data, row, prev)
    add(body, 'p', '넥슨 기록을 불러오는 중이에요…')
    if (!cache.has(row)) cache.set(row, {})
    const saved = cache.get(row)
    try {
      let result = saved[tab]
      if (!result) {
        const res = await fetch(
          '/api/spec?' + new URLSearchParams({ id: row.specId, tab }),
        )
        result = await res.json()
        if (!res.ok) throw new Error(result.error)
        if (!result.missing && !result.notice) saved[tab] = result
      }
      if (current !== version) return
      body.replaceChildren()
      if (result.notice) add(body, 'p', result.notice)
      else if (result.missing)
        add(
          body,
          'p',
          '일부 자료를 가져오지 못했어요. 탭을 다시 누르면 재시도해요.',
        )
      else if (!result.groups.length)
        add(body, 'p', '해당 날짜의 기록이 없어요.')
      const grid = add(body, 'div', '', 'specGroups')
      for (const group of result.groups) {
        const panel = add(grid, 'section')
        add(panel, 'h3', group.title)
        for (const value of group.values) add(panel, 'div', value)
      }
    } catch (e) {
      if (current === version)
        body.textContent = e.message || '상세 조회에 실패했어요.'
    }
  }
  return (data, row, prev) => {
    modal.querySelector('h2').textContent = [data.name, row.world, row.job]
      .filter(Boolean)
      .join(' · ')
    modal.querySelector('small').textContent =
      (row.attributeDate ? '참고 스탯 · ' : '') +
      dateOf(row) +
      '  /  ' +
      (row.calculated
        ? '보스 추정'
        : row.bossDate
          ? '넥슨 보스 실측'
          : '캐릭터 기록') +
      (row.preset ? ' · 장비 ' + row.preset + '번' : '')
    nav.replaceChildren()
    for (const [tab, label] of Object.entries(labels)) {
      const btn = add(nav, 'button', label)
      btn.dataset.key = tab
      btn.onclick = () => render(tab, data, row, prev)
    }
    render('stats', data, row, prev)
    modal.showModal()
  }
})()
