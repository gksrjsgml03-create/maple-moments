// 프리셋 선택 규칙은 화면이나 전역 검색 상태를 읽지 않는다.
// 입력 데이터는 그대로 두고 카드와 장비창이 공유할 날짜별 결과를 한 번만 만든다.
const presets = (() => {
  // 실제 착용 목록은 0번 인덱스에 들어 있다. 사냥 옵션과 장비 구성을 함께 기록한다.
  function candidates(row, data) {
    const choices = []
    for (const id of [1, 2, 3]) {
      const ids =
        id === row.preset && row.sets?.[0]?.length
          ? row.sets[0]
          : row.sets?.[id]
      if (!ids?.length) continue
      let farming = 0
      const slots = new Map()
      for (const index of ids) {
        const item = data.catalogue[index]
        if (!item || item.item_equipment_slot === '예비 특수 반지') continue
        // 같은 장비 이름이라도 잠재 구성이 다르면 사냥·보스 장비를 구분한다.
        const options = Object.keys(item)
          .filter((k) => /^(additional_)?potential_option_[123]$/.test(k))
          .sort()
          .map((k) => item[k])
        slots.set(
          item.item_equipment_slot,
          JSON.stringify([item.item_name, ...options]),
        )
        for (const [key, text] of Object.entries(item)) {
          if (!/^(additional_)?potential_option_[123]$/.test(key)) continue
          const found = String(text)
            .replace(/\s/g, '')
            .match(/(?:아이템드[롭랍](?:률|율)|메소획득량)[:+]*(\d+)[%％]/)
          if (found) farming += Number(found[1])
        }
      }
      if (slots.size)
        choices.push({
          id,
          slots,
          farming,
          power: row.powers?.[id - 1],
          worn: id === row.preset,
        })
    }
    return choices
  }
  // 비어 있는 프리셋과 일부 장비만 저장한 프리셋은 비교에서 제외한다.
  // 사냥 옵션이 최소치보다 20%p 이상 많은 장비는 추정 전투력이 높아도 제외한다.
  // 모든 후보에 드롭·메소 잠재가 두 줄(40%p) 이상이면 보스 세팅을 단정하지 않는다.
  function bossChoices(options) {
    if (!options.length) return []
    const max = Math.max(...options.map((o) => o.slots.size))
    const full = options.filter((o) => o.slots.size >= Math.ceil(max * 0.8))
    const minimum = Math.min(...full.map((o) => o.farming))
    if (minimum >= 40) return []
    return full.filter((o) => o.farming < minimum + 20)
  }
  function strongest(choices) {
    if (!choices.length) return null
    // 일부만 계산됐을 때 실제 착용값 하나가 무조건 이기지 않도록 사냥 옵션으로 비교한다.
    const complete = choices.every((c) => Number.isFinite(c.power))
    choices.sort(
      (a, b) =>
        (complete ? b.power - a.power : 0) ||
        a.farming - b.farming ||
        (b.power ?? 0) - (a.power ?? 0) ||
        Number(b.worn) - Number(a.worn) ||
        a.id - b.id,
    )
    return choices[0]
  }
  function fixedPreset(data) {
    for (const row of [...data.records].reverse()) {
      const best = strongest(bossChoices(candidates(row, data)))
      if (best) return best.id
    }
    return null
  }
  // 최신 최강 세팅부터 과거 방향으로 인접 카드의 슬롯을 대조한다.
  // 전투력만 잠깐 역전되면 번호를 유지한다. 두 부위 이상 일치도가 개선되고
  // 사냥 옵션이 늘지 않는 후보를 찾는다. 사냥 세팅으로 변한 번호는 후보에서 미리 제외한다.
  function track(options, anchor, id) {
    const same = options.find((c) => c.id === id)
    if (!anchor) return same
    const matches = (c) =>
      [...c.slots].filter(([slot, item]) => anchor.slots.get(slot) === item)
        .length
    const base = same ? matches(same) : 0
    const alternatives = options.filter((c) => {
      if (c.id === id || !Number.isFinite(c.power)) return false
      const count = matches(c)
      if (count < Math.ceil(anchor.slots.size / 2)) return false
      if (!same) return count >= 2 && c.farming <= anchor.farming
      return (
        (count >= base + 2 && c.farming <= same.farming) ||
        (count > base &&
          same.farming - c.farming >= 20 &&
          c.farming <= anchor.farming)
      )
    })
    return (
      alternatives.sort(
        (a, b) => matches(b) - matches(a) || b.power - a.power,
      )[0] || same
    )
  }
  function choose(row, requested, fixedId) {
    // 자동은 그날 착용이 확인된 보스 최고값을 우선한다. 전체 최고와 최신 착용은
    // 별도 선택지다. 최고점 이후 같은 번호의 장비가 바뀌었어도 당시 장비를 보여 준다.
    const peak =
      requested === 'peak'
        ? row.peak
        : requested === 'auto'
          ? row.bossPeak
          : null
    if (peak) {
      return {
        ...row,
        power: peak.power,
        originalPower: row.power,
        actual: true,
        selected: peak.preset,
        preset: peak.preset,
        automatic: requested === 'auto',
        source: requested === 'auto' ? 'boss' : 'all',
        estimated: false,
        reference: null,
        sets: [peak.items],
        accessories: peak.accessories,
        androidAvailable: peak.androidAvailable,
        // 다른 시점의 미착용 추정치를 실측값 옆에 섞지 않는다.
        powers: [1, 2, 3].map((n) => (n === peak.preset ? peak.power : null)),
      }
    }
    if (requested === 'peak') requested = '0'
    const values = row.powers || []
    // 모든 프리셋이 같은 사냥 옵션을 공유하거나 번호가 누락돼도 장착 목록(0번)은 유효하다.
    // 보스 판별 실패와 실제 미착용을 구별하고 수동으로 선택한 빈 번호는 그대로 둔다.
    const fallback = requested === 'auto' && fixedId == null
    const selected = fallback
      ? row.preset
      : requested === 'auto'
        ? fixedId
        : Number(requested) || row.preset
    const actual =
      fallback ||
      requested === '0' ||
      (selected != null && selected === row.preset)
    // 판별 불가 시 사냥 전투력이 보스 전투력처럼 표시되는 것을 막는다.
    const power = actual
      ? row.power
      : selected
        ? (values[selected - 1] ?? null)
        : null
    return {
      ...row,
      originalPower: row.power,
      actual,
      selected,
      fallback,
      automatic: requested === 'auto' && !fallback,
      reference: actual || !selected ? null : row.references?.[selected - 1],
      power,
      estimated: !actual && power != null,
    }
  }

  function select(data, requested) {
    // 자동 선택 표시에는 최신 날짜를 판별할 수 없는 경우도 그대로 전달한다.
    const fixedId = fixedPreset(data)
    let id = fixedId,
      anchor = null
    const rows = [...data.records]
      .reverse()
      .map((row) => {
        let selected = id
        if (requested === 'auto') {
          const options = bossChoices(candidates(row, data))
          const match = row.bossPeak
            ? options.find((o) => o.id === row.bossPeak.preset && o.worn)
            : track(options, anchor, id) || strongest(options)
          selected = match?.id ?? null
          if (match) {
            anchor = match
            id = match.id
          }
        }
        return {
          ...choose(row, requested, selected),
          tracked:
            requested === 'auto' &&
            !row.bossPeak &&
            selected != null &&
            selected !== fixedId,
        }
      })
      .reverse()
    return {
      fixedId:
        requested === 'auto'
          ? rows.at(-1)?.fallback
            ? null
            : rows.at(-1)?.selected
          : fixedId,
      rows,
    }
  }
  return { select, fixedPreset }
})()

// Node 서버의 미리보기와 브라우저 카드가 같은 판정 규칙을 사용한다.
if (typeof module !== 'undefined') module.exports = presets
