/**
 * 전투력 비교기. 같은 날의 실제 전투력을 기준값으로 유지한다.
 * 공식 가이드 https://maplestory.nexon.com/Guide/N23GameInformation/Articles/390
 * 미착용 프리셋은 서버가 전투력을 제공하지 않으므로 아래 비율을 이용한 추정이다.
 * 링크, 유니온, 스킬, 최종 데미지, 세트 효과는 고정한다. 특히 세트 또는 무기가
 * 바뀌거나 조건부 잠재가 발동하면 실제 게임과 차이가 커질 수 있다.
 */
const axes = ['STR', 'DEX', 'INT', 'LUK', 'HP', '공격력', '마력']
const number = (x) => Number(String(x ?? 0).replaceAll(',', '')) || 0

// 토드/스타포스/추가옵션 등이 합산된 total만 읽는다. base를 또 더하면 중복된다.
function gear(items, level) {
  const flat = Object.fromEntries(axes.map((k) => [k, 0]))
  const rate = { ...flat }
  let damage = 0,
    crit = 0
  for (const item of items) {
    // 예비 반지는 장착 중인 반지와 동시에 효과를 주지 않는다.
    if (item.item_equipment_slot === '예비 특수 반지') continue
    // 일부 장비는 합산 옵션이 없어도 잠재옵션은 제공된다.
    const opt = item.item_total_option || {}
    for (const k of axes.slice(0, 4)) {
      flat[k] += number(opt[k.toLowerCase()])
      rate[k] += number(opt.all_stat)
    }
    flat.HP += number(opt.max_hp)
    rate.HP += number(opt.max_hp_rate)
    flat.공격력 += number(opt.attack_power)
    flat.마력 += number(opt.magic_power)
    damage += number(opt.damage) + number(opt.boss_damage)
    // 잠재와 에디셔널을 모두 반영하되 방무, 드롭, 크리티컬 확률 등은 제외한다.
    for (const prefix of [
      'potential_option_',
      'additional_potential_option_',
    ]) {
      for (let i = 1; i <= 3; i++) {
        const text = (item[prefix + i] || '')
          .replace(/\s/g, '')
          .replaceAll('％', '%')
        // 레벨당 잠재는 해당 날짜 레벨의 완성된 구간만 반영한다.
        // 예를 들어 9레벨당 +1이면 280레벨에서 31, 최대 레벨이 명시되면 거기서 멈춘다.
        const scaled = text.match(
          /^(?:캐릭터기준|캐릭터)?(\d+)레벨당(STR|DEX|INT|LUK|공격력|마력):?\+?(\d+)(?:\(최대(\d+)레벨\))?$/,
        )
        if (scaled && level > 0 && Number(scaled[1]) > 0) {
          flat[scaled[2]] +=
            Math.floor(
              Math.min(level, Number(scaled[4] || level)) / Number(scaled[1]),
            ) * Number(scaled[3])
          continue
        }
        const match = text.match(
          /^(STR|DEX|INT|LUK|최대HP|MaxHP|HP|올스탯|공격력|마력|데미지|보스(?:몬스터)?(?:공격시)?데미지|크리티컬데미지):?\+?([\d,]+(?:\.\d+)?)(%?)$/,
        )
        if (!match) continue
        const [, key, value, percent] = match,
          n = number(value)
        const dest = percent ? rate : flat
        if (key === '올스탯') for (const k of axes.slice(0, 4)) dest[k] += n
        else if (key === '크리티컬데미지') crit += n
        else if (key.endsWith('데미지')) damage += n
        else dest[key.endsWith('HP') ? 'HP' : key] += n
      }
    }
  }
  return { flat, rate, damage, crit }
}

// AP 투자량으로 주스탯을 찾는다. AP 정보가 없으면 최종 능력치 순으로 대체한다.
function factors(stats, job) {
  const keys = axes.slice(0, 4)
  // AP가 일부만 오면 최종 능력치와 원 AP를 서로 다른 단위로 비교하지 않는다.
  const hasAP =
    keys.every((k) => Number.isFinite(stats['AP 배분 ' + k])) &&
    keys.some((k) => stats['AP 배분 ' + k] > 0)
  const score = (k) => (hasAP ? stats['AP 배분 ' + k] : stats[k]) ?? 0
  const main = keys.sort((a, b) => score(b) - score(a))[0]
  const attack =
    main === 'INT' && !['제논', '데몬어벤져'].includes(job) ? '마력' : '공격력'
  function weighted(s) {
    if (job === '제논') return (s.STR + s.DEX + s.LUK) * 4
    // 심볼 HP를 분리할 수 없을 때의 근삿값. 이 계수는 넥슨 공식 수치가 아니다.
    // https://maple.dwjeong.com/encyclopedia/combat-power
    if (job === '데몬어벤져') return s.HP * 0.175 + s.STR
    const sub = { STR: 'DEX', DEX: 'STR', INT: 'LUK', LUK: 'DEX' }[main]
    return (
      4 * s[main] +
      s[sub] +
      (/듀얼블레이드|듀얼블레이더|섀도어|카데나/.test(job) ? s.STR : 0)
    )
  }
  return { weighted, attack }
}

// 원본과 프리셋 비교표가 같은 값을 쓰도록 단일 경로에서 파싱한다.
// 비공개·누락·빈 문자열은 실제 전투력 0과 구분한다.
export function readPower(response) {
  const raw = response?.final_stat?.find(
    (x) => x.stat_name === '전투력',
  )?.stat_value
  const text = String(raw ?? '')
    .replaceAll(',', '')
    .trim()
  return text && Number.isFinite(Number(text)) ? Number(text) : null
}

export function compare(statsResponse, equipment, job, level) {
  const stats = Object.fromEntries(
    (statsResponse?.final_stat || []).map((x) => [
      x.stat_name,
      number(x.stat_value),
    ]),
  )
  const actual = readPower(statsResponse)
  const worn = Number(equipment?.preset_no)
  const current = equipment?.item_equipment?.length
    ? equipment.item_equipment
    : equipment?.['item_equipment_preset_' + worn]
  const { weighted, attack } = factors(stats, job)
  const base = gear(current || [], level)
  const damage = 100 + (stats.데미지 || 0) + (stats['보스 몬스터 데미지'] || 0)
  const critical = 135 + (stats['크리티컬 데미지'] || 0)
  return [1, 2, 3].map((id) => {
    // 현재 프리셋은 근삿값으로 덮어쓰지 않는다. 빈 프리셋은 비교에서 제외한다.
    if (!Number.isFinite(actual)) return null
    if (id === worn) return actual
    const items = equipment?.['item_equipment_preset_' + id]
    if (
      !current?.length ||
      !items?.length ||
      !stats[attack] ||
      !(weighted(stats) > 0)
    )
      return null
    const next = gear(items, level)
    const adjusted = {}
    for (const k of axes) {
      // 고정 심볼 등에는 %가 적용되지 않는다. AP와 기존 장비 수치를 이용해
      // 배율을 적용할 원본을 근사하고, 구분할 수 없는 나머지는 그대로 둔다.
      const value = stats[k] || 0
      const multiplier = 1 + base.rate[k] / 100
      const ap = stats['AP 배분 ' + k]
      const raw =
        ap > 0
          ? Math.min(value / multiplier, ap + base.flat[k])
          : value / multiplier
      const flatDelta = next.flat[k] - base.flat[k]
      const rateDelta = (next.rate[k] - base.rate[k]) / 100
      adjusted[k] = Math.max(
        0,
        value + flatDelta * multiplier + (raw + flatDelta) * rateDelta,
      )
    }
    // 공통 계수를 상쇄하면 실제 전투력에 변한 네 항의 비율만 곱하면 된다.
    const ratio =
      (((weighted(adjusted) / weighted(stats)) * adjusted[attack]) /
        stats[attack]) *
      (1 + (next.damage - base.damage) / damage) *
      (1 + (next.crit - base.crit) / critical)
    return Number.isFinite(ratio) && ratio > 0
      ? Math.round(actual * ratio)
      : null
  })
}
