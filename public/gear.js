// 장비판은 날짜가 바뀔 때만 갱신한다. 좌측 위부터 다섯 칸씩, 빈 문자열은 여백이다.
const gearUI = (() => {
  const slots = [
    '반지1',
    '얼굴장식',
    '',
    '모자',
    '망토',
    '반지2',
    '눈장식',
    '무기',
    '상의',
    '장갑',
    '반지3',
    '귀고리',
    '벨트',
    '하의',
    '신발',
    '반지4',
    '펜던트2',
    '보조무기',
    '어깨장식',
    '엠블렘',
    '포켓 아이템',
    '펜던트',
    '',
    '안드로이드',
    '기계 심장',
    '뱃지',
    '훈장',
    '',
    '칭호',
    '예비 특수 반지',
  ]
  const colors = {
    레전드리: '#a4ff32',
    유니크: '#ffd45a',
    에픽: '#d58dff',
    레어: '#74caff',
  }
  const fields = {
    str: 'STR',
    dex: 'DEX',
    int: 'INT',
    luk: 'LUK',
    max_hp: '최대 HP',
    max_mp: '최대 MP',
    attack_power: '공격력',
    magic_power: '마력',
    armor: '방어력',
    speed: '이동속도',
    jump: '점프력',
    damage: '데미지',
    boss_damage: '보스 몬스터 데미지',
    ignore_monster_armor: '몬스터 방어율 무시',
    all_stat: '올스탯',
    max_hp_rate: '최대 HP',
    max_mp_rate: '최대 MP',
    equipment_level_decrease: '착용 레벨 감소',
  }
  const percent = new Set([
    'damage',
    'boss_damage',
    'ignore_monster_armor',
    'all_stat',
    'max_hp_rate',
    'max_mp_rate',
  ])
  const find = (id) => document.getElementById(id)
  const dock = find('gearDock'),
    inventory = find('inventory'),
    details = find('details'),
    toggle = find('openGear')
  const compact = matchMedia('(max-width: 1030px), (max-height: 560px)')
  // API 문자열은 HTML로 해석하지 않고 그대로 표시한다.
  function el(tag, text, cls) {
    const node = document.createElement(tag)
    if (text != null) node.textContent = text
    if (cls) node.className = cls
    return node
  }
  // 일반 기록은 한 장, 결산은 두 장을 한 묶음으로 이동한다.
  const panels = el('div', null, 'gearGroup')
  function place() {
    if (!compact.matches && inventory.open) inventory.close()
    ;(compact.matches ? inventory : dock).append(panels)
  }
  place()
  compact.addEventListener('change', place)
  toggle.onclick = () => inventory.showModal()
  for (const modal of [details, inventory]) {
    modal.querySelector('.dismiss').onclick = () => modal.close()
    modal.onclick = (e) => {
      const rect = modal.getBoundingClientRect()
      if (
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      )
        modal.close()
    }
  }
  function icon(item) {
    const box = el('span', item.item_equipment_slot, 'itemIcon')
    box.style.setProperty(
      '--grade',
      colors[item.potential_option_grade] || '#b4bdd1',
    )
    if (item.item_icon) {
      const img = new Image()
      img.alt = ''
      img.onload = () => box.replaceChildren(img)
      img.src = item.item_icon
    }
    return box
  }
  // 넥슨의 총합을 기준으로 보여준다. 항목별로 제공되지 않는 수치를 임의로 역산하지 않는다.
  function options(item, root) {
    const parts = ['base', 'etc', 'starforce', 'add', 'exceptional']
    const legend = el('div', null, 'legend')
    ;['기본', '작·기타', '스타포스', '추옵', '익셉셔널'].forEach((label, i) =>
      legend.append(el('span', label, parts[i])),
    )
    root.append(legend)
    for (const [key, label] of Object.entries(fields)) {
      const n = Number(item.item_total_option?.[key])
      if (!n) continue
      const unit = percent.has(key) ? '%' : ''
      const line = el('div', null, 'optionLine')
      line.append(el('b', label + ' ' + (n > 0 ? '+' : '') + n + unit))
      const values = parts.map(
        (k) => Number(item['item_' + k + '_option']?.[key]) || 0,
      )
      if (values.slice(1).some(Boolean)) {
        line.append(' (')
        values.forEach((v, i) => {
          if (v || i === 0)
            line.append(
              el('span', (v > 0 && i ? ' +' : '') + v + unit, parts[i]),
            )
        })
        line.append(')')
      }
      root.append(line)
    }
  }
  // 레어 R, 에픽 E, 유니크 U, 레전드리 L은 각 잠재의 개별 등급을 따른다.
  function rank(grade, label, tag) {
    const title = el(tag, '', 'rank')
    title.style.setProperty('--grade', colors[grade] || '#ccc')
    const code = { 레어: 'R', 에픽: 'E', 유니크: 'U', 레전드리: 'L' }[grade]
    if (code) title.append(el('span', code, 'rankBadge'))
    title.append(label)
    return title
  }
  function describe(item, root) {
    const stars = Number(item.starforce) || 0
    if (stars) {
      const strip = el('div', null, 'stars')
      strip.ariaLabel = '스타포스 ' + stars + '성'
      for (let n = 0; n < stars; n += 5)
        strip.append(el('span', '★'.repeat(Math.min(stars - n, 5))))
      root.append(strip)
    }
    // 소울 수식어와 실제 아이템명을 분리한다. 장비명에 이미 포함된 경우 중복하지 않는다.
    const soul = item.soul_name?.replace(/\s*소울\s*적용$/, '')
    if (soul && !item.item_name.startsWith(soul))
      root.append(el('div', soul, 'soulTitle'))
    const name = el(
      'h2',
      item.item_name +
        (Number(item.scroll_upgrade) ? ' (+' + item.scroll_upgrade + ')' : ''),
    )
    name.className = 'itemName'
    root.append(name)
    if (item.potential_option_grade)
      root.append(
        rank(
          item.potential_option_grade,
          item.potential_option_grade + ' 아이템',
          'div',
        ),
      )
    const summary = el('div', null, 'summary')
    summary.append(
      icon(item),
      el(
        'b',
        '장비분류 · ' + (item.item_equipment_part || item.item_equipment_slot),
      ),
    )
    root.append(summary)
    // 칭호와 안드로이드는 일반 장비 강화 옵션이 없어 전용 설명만 표시한다.
    if (!item.item_total_option) {
      root.append(el('p', '해당 날짜 실제 착용', 'equippedNote'))
      if (item.item_description) root.append(el('p', item.item_description))
      return
    }
    options(item, root)
    if (item.soul_name || item.soul_option) {
      const soulBonus = [
        item.soul_option,
        Number(item.soul_pad) > 0 ? '공격력 +' + item.soul_pad : '',
        Number(item.soul_mad) > 0 ? '마력 +' + item.soul_mad : '',
      ].filter(Boolean)
      root.append(
        el('h3', item.soul_name || '소울'),
        el('div', soulBonus.join(', ')),
      )
    }
    // 잠재능력과 에디셔널은 서로 다른 등급으로 표시한다.
    for (const [prefix, label] of [
      ['potential', '잠재옵션'],
      ['additional_potential', '에디셔널 잠재옵션'],
      ['soul_potential', '소울 잠재옵션'],
    ]) {
      const lines = [1, 2, 3]
        .map((i) => item[prefix + '_option_' + i])
        .filter(Boolean)
      if (!lines.length) continue
      const grade =
        item[prefix + '_option_grade'] || item[prefix + '_grade'] || ''
      const amp =
        prefix === 'soul_potential' &&
        Number(item.soul_potential_amplified_grade) > 0
          ? ' · 증폭 ' + item.soul_potential_amplified_grade + '단계'
          : ''
      const title = rank(grade, label + ' · ' + grade + amp, 'h3')
      root.append(title, ...lines.map((line) => el('div', line)))
    }
    if (item.special_ring_level)
      root.append(el('div', '특수 반지 레벨 ' + item.special_ring_level))
    if (item.item_description) root.append(el('p', item.item_description))
  }
  // 결산에서도 같은 장비 상세 UI를 사용한다. 증감 계산표 대신 날짜별 원본 두 장을 보여준다.
  function show(slot, sets) {
    const root = find('stats')
    root.replaceChildren()
    details.classList.toggle('paired', sets.length === 2)
    details.setAttribute('aria-label', slot + ' 장비 정보')
    for (const set of sets) {
      const column = el('div', null, 'gearColumn')
      if (sets.length === 2)
        column.append(el('b', set.title + ' · ' + set.date, 'columnDate'))
      const item = set.map.get(slot)
      if (item) describe(item, column)
      else
        column.append(
          el('p', set.unavailable(slot) ? '조회 기록 없음' : '미착용'),
        )
      root.append(column)
    }
    details.showModal()
    details.scrollTop = 0
  }
  function collect(row, catalogue, title) {
    const worn = row.actual
    const ids =
      worn && row.sets?.[0]?.length ? row.sets[0] : row.sets?.[row.selected]
    const items = [...(ids || []), ...(row.accessories || [])].map(
      (id) => catalogue[id],
    )
    const map = new Map(items.map((item) => [item.item_equipment_slot, item]))
    const subtitle =
      (row.source === 'boss'
        ? '보스 착용 최고'
        : row.source === 'all'
          ? '일일 최고'
          : worn
            ? '실제 착용'
            : '비교 장비') + (row.selected ? ' ' + row.selected + '번' : '')
    // 별도 조회에 실패했을 때 아이템이 사라진 것처럼 변경 표시를 붙이지 않는다.
    const unavailable = (slot) =>
      slot === '안드로이드'
        ? row.androidAvailable === false
        : slot === '칭호'
          ? !row.sets?.[0]?.length
          : !ids?.length
    return { title, date: row.date, subtitle, map, unavailable }
  }
  // 아이콘 주소, 설명, 교환 횟수 등 외형·관리 정보가 달라진 경우는 제외한다.
  // 객체 키 순서가 달라도 같은 옵션이면 같은 장비로 간주한다.
  function signature(item) {
    if (!item) return ''
    const keys = Object.keys(item)
      .filter((k) =>
        /^(item_name$|starforce$|scroll_upgrade$|special_ring_level$|item_.*_option$|.*potential_option_|soul_)/.test(
          k,
        ),
      )
      .sort()
    return JSON.stringify(
      keys.map((k) => [
        k,
        typeof item[k] === 'object' && item[k]
          ? Object.entries(item[k]).sort()
          : item[k],
      ]),
    )
  }
  function draw(set, sets, layout, changes, daily) {
    const { map, title, date, subtitle } = set
    const panel = el('div', null, 'gearPanel')
    panels.append(panel)
    const grid = el('div', null, 'slotGrid')
    panel.append(
      el('h3', daily ? 'EQUIPMENT' : title),
      el('small', date + ' · ' + subtitle),
    )
    if (!map.size) {
      panel.append(el('p', '이 프리셋의 장비 기록이 없어요.'))
      return
    }
    // 신규 직업이나 업데이트로 추가된 미지정 슬롯도 아래에 이어서 노출한다.
    for (const slot of layout) {
      const item = map.get(slot)
      if (!item && !changes.has(slot)) {
        const blank = el('span', slot, slot ? 'emptySlot' : 'gap')
        blank.title = set.unavailable(slot) ? '조회 기록 없음' : '미착용'
        grid.append(blank)
        continue
      }
      const button = el('button', null, 'slot')
      button.dataset.slot = slot
      button.title =
        slot +
        ' · ' +
        (item?.item_name || '미착용') +
        (changes.has(slot) ? ' · 변경' : '')
      button.ariaLabel = button.title
      button.style.setProperty(
        '--grade',
        colors[item?.potential_option_grade] || '#b4bdd1',
      )
      if (changes.has(slot)) button.classList.add('changed')
      button.append(item ? icon(item) : '미착용')
      // 변경이 없는 부위는 기존처럼 한 장만 열고, 해제된 부위도 비교 버튼을 유지한다.
      if (daily && changes.has(slot)) button.classList.add('dailyChange')
      button.onclick = () =>
        show(slot, daily && !changes.has(slot) ? [set] : sets)
      grid.append(button)
    }
    const note =
      daily && sets.every((s) => s.map.size)
        ? changes.size
          ? '✦ 변경 ' + changes.size + '부위 · 클릭해서 비교'
          : '이전 기록과 변경 없음'
        : sets.length === 1
          ? '장비를 클릭하면 옵션이 열려요'
          : !sets.every((s) => s.map.size)
            ? '한쪽 기록이 없어 비교할 수 없어요'
            : changes.size
              ? '◆ 변경 ' + changes.size + '부위 · 클릭해서 비교'
              : '변경 없음 · 클릭해서 비교'
    panel.append(grid, el('small', note))
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
      panel.animate(
        [
          { opacity: 0.35, transform: 'translateY(30px) scale(.9)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 420, easing: 'ease-out' },
      )
  }
  // 전달받은 장비 사전과 선택된 날짜만 사용한다. 검색 결과 전체를 참조하지 않는다.
  function update({ row, catalogue, first, last, previous }) {
    // 오늘 처음 생성한 캐릭터의 결산은 단일 장비창으로 연결한다.
    if (!row && first === last) row = first
    const compare = !row
    toggle.textContent = compare ? '장비 비교' : '장비 보기'
    panels.replaceChildren()
    dock.classList.toggle('paired', compare)
    inventory.classList.toggle('paired', compare)
    const sets = compare
      ? [
          collect(first, catalogue, '첫날 장비'),
          collect(last, catalogue, '마지막 날 장비'),
        ]
      : previous
        ? [
            collect(previous, catalogue, '이전 기록'),
            collect(row, catalogue, '현재 기록'),
          ]
        : [collect(row, catalogue, 'EQUIPMENT')]
    // 두 날짜에 슬롯이 추가되거나 사라져도 같은 위치에 보이도록 합집합으로 배치한다.
    const layout = [
      ...slots,
      ...new Set(
        sets
          .flatMap((s) => [...s.map.keys()])
          .filter((k) => !slots.includes(k)),
      ),
    ]
    const changes = new Set()
    if (sets.length === 2 && sets.every((s) => s.map.size)) {
      for (const slot of layout)
        if (
          !sets.some((set) => set.unavailable(slot)) &&
          signature(sets[0].map.get(slot)) !== signature(sets[1].map.get(slot))
        )
          changes.add(slot)
    }
    // 일반 화면은 현재 장비창만 그린다. 이전 장비는 클릭 시 비교할 때 사용한다.
    if (!compare) draw(sets.at(-1), sets, layout, changes, !!previous)
    else for (const set of sets) draw(set, sets, layout, changes, false)
  }
  return { update }
})()
