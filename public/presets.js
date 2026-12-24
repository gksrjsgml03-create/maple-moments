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
            .match(/(?:아이템드[롭랍]률|메소획득량)[:+]*(\d+)%/)
          if (found) farming += Number(found[1])
        }
      }
      choices.push({ id, slots, farming, power: row.powers?.[id - 1] })
    }
    return choices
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
        a.id - b.id,
    )
    return choices[0]
  }
  function fixedPreset(data) {
    for (const row of [...data.records].reverse()) {
      const best = strongest(candidates(row, data))
      if (best) return best.id
    }
    return null
  }
  // 최신 최강 세팅부터 과거 방향으로 인접 카드의 슬롯을 대조한다.
  // 전투력만 잠깐 역전되면 번호를 유지한다. 두 부위 이상 일치도가 개선되고
  // 사냥 옵션이 늘지 않거나, 사냥 옵션이 20%p 이상 줄며 구성도 더 비슷할 때만 바꾼다.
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
    const values = row.powers || []

    const selected =
      requested === 'auto' ? fixedId : Number(requested) || row.preset
    const actual =
      requested === '0' ||
      (requested === 'auto' && !fixedId) ||
      (selected != null && selected === row.preset)
    const power = actual ? row.power : (values[selected - 1] ?? null)
    return {
      ...row,
      originalPower: row.power,
      actual,
      selected,
      power,
      estimated: !actual && power != null,
    }
  }

  function select(data, requested) {
    const fixedId = fixedPreset(data)
    let id = fixedId,
      anchor = null
    const rows = [...data.records]
      .reverse()
      .map((row) => {
        if (requested === 'auto' && fixedId) {
          const match = track(candidates(row, data), anchor, id)
          if (match) {
            anchor = match
            id = match.id
          }
        }
        return {
          ...choose(row, requested, id),
          tracked: requested === 'auto' && id !== fixedId,
        }
      })
      .reverse()
    return { fixedId, rows }
  }
  return { select, fixedPreset }
})()
