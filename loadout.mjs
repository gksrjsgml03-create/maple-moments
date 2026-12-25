// 넥슨 장비 응답에서 용도만 분류한다. 전투력이나 프리셋 번호의 크기는 판정에 쓰지 않는다.
// 사냥 수치는 일반·에디셔널 잠재의 퍼센트포인트 합으로, 실제 획득 확률이 아니다.
export function profile(items = []) {
  const slots = new Map()
  let farming = 0,
    combat = 0,
    ring = false
  for (const item of items) {
    const slot = item?.item_equipment_slot
    if (!slot || slot === '예비 특수 반지' || slots.has(slot)) continue
    const name = item.item_name || ''
    if (
      /^반지[1-4]?$/.test(slot) &&
      /리스트레인트링|컨티뉴어스링|웨폰퍼프|리스크테이커/.test(
        name.replace(/\s/g, ''),
      )
    )
      ring = true
    const options = Object.keys(item)
      .filter((k) => /^(additional_)?potential_option_[123]$/.test(k))
      .sort()
      .map((k) => String(item[k] || '').replace(/\s/g, ''))
      .filter(Boolean)
    slots.set(slot, JSON.stringify([name, ...options]))
    for (const text of options) {
      const match = text.match(
        /(?:아이템드[롭랍][률율]|메소획득량)[:+]*(\d+)[%％]/,
      )
      if (match) farming += Number(match[1])
      else if (
        /STR|DEX|INT|LUK|최대HP|올스탯|공격력|마력|크리티컬데미지|보스.*데미지/.test(
          text,
        )
      )
        combat++
    }
  }
  return { slots, farming, combat, ring }
}

// 번호를 바꿔도 부위·이름·잠재가 85% 이상 같으면 이전 보스 장비로 본다.
// 일부 슬롯만 있는 응답이나 장신구가 대거 교체된 경우는 근거로 쓰지 않는다.
function resembles(set, previous) {
  if (!previous || Math.min(set.slots.size, previous.slots.size) < 8)
    return false
  let matches = 0
  for (const [slot, value] of set.slots)
    if (previous.slots.get(slot) === value) matches++
  return (
    matches >= 0.85 * Math.max(set.slots.size, previous.slots.size) &&
    set.farming <= previous.farming
  )
}

// 0번은 실제 착용 목록이다. 번호가 누락된 경우에도 실착 자체는 별도로 분석한다.
export function classify(row, catalogue, priorItems) {
  const previous = priorItems && profile(priorItems)
  const sets = row.sets.map((ids) => profile(ids.map((i) => catalogue[i])))
  if (row.preset && sets[0].slots.size) sets[row.preset] = sets[0]
  const full = sets.filter(
    (s) =>
      s.slots.size &&
      s.slots.size >= 0.8 * Math.max(...sets.map((x) => x.slots.size)),
  )
  const low = Math.min(...full.map((s) => s.farming))
  function judge(set) {
    if (!full.includes(set)) return 'unknown'
    // 사냥 잠재가 많으면 특수 반지를 함께 장착해도 보스로 승격하지 않는다.
    if (set.farming >= 60 || (set.farming >= 40 && low < set.farming))
      return 'hunt'
    if (set.farming >= 40) return 'unknown'
    const history = resembles(set, previous)
    const cleaner = full.some(
      (s) => s.farming + 20 <= set.farming && s.combat > set.combat,
    )
    if (cleaner) return set.ring || history ? 'unknown' : 'hunt'
    const stronger = full.some(
      (s) => s.farming >= set.farming + 20 && s.combat < set.combat,
    )
    if (set.ring || history || (stronger && set.farming === low)) return 'boss'
    return 'unknown'
  }
  const roles = sets.map(judge)
  return { role: roles[0], roles: roles.slice(1) }
}

// 장비 API 원문만 있는 과거 검증 자료도 공개 카드와 같은 판정기를 거친다.
export function classifyEquipment(gear) {
  const all = []
  const sets = [0, 1, 2, 3].map(
    (n) =>
      (n ? gear?.['item_equipment_preset_' + n] : gear?.item_equipment)?.map(
        (item) => all.push(item) - 1,
      ) ?? [],
  )
  return classify({ preset: Number(gear?.preset_no), sets }, all)
}
