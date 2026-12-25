/**
 * 전투력 비교기. 같은 날의 실제 전투력을 기준값으로 유지한다.
 * 공식 가이드 https://maplestory.nexon.com/Guide/N23GameInformation/Articles/390
 * 미착용 프리셋은 서버가 전투력을 제공하지 않으므로 아래 비율을 이용한 추정이다.
 * 추가 프리셋 자료가 있으면 상시 효과의 차이만 적용한다. 조건부 스킬, 최종 데미지, 칠흑·여명 외 세트 효과는 고정한다. 특히 무기가
 * 바뀌거나 조건부 잠재가 발동하면 실제 게임과 차이가 커질 수 있다.
 */
const axes = ['STR', 'DEX', 'INT', 'LUK', 'HP', '공격력', '마력']
const number = (x) => Number(String(x ?? 0).replaceAll(',', '')) || 0

// 넥슨 character/set-effect의 set_option_full 단계별 증가량을 누적한다.
// 미착용 프리셋에는 세트 응답이 없어 장비 이름으로 계산한다. 럭키 아이템은 추측하지 않는다.
// 같은 종류의 마도서·엠블렘은 하나로 세고 예비 반지는 제외한다.
function accessories(items) {
  const names = new Set(
    items
      .filter((i) => i.item_equipment_slot !== '예비 특수 반지')
      .map((i) =>
        i.item_name
          ?.split(' : ')[0]
          .replace(/^저주받은 [적녹청황]의 마도서$/, '마도서'),
      ),
  )
  const count = (list) => list.filter((n) => names.has(n)).length
  const dark = count([
    '루즈 컨트롤 머신 마크',
    '마력이 깃든 안대',
    '몽환의 벨트',
    '거대한 공포',
    '고통의 근원',
    '커맨더 포스 이어링',
    '창세의 뱃지',
    '미트라의 분노',
    '마도서',
    '컴플리트 언더컨트롤',
  ])
  const dawn = count([
    '여명의 가디언 엔젤 링',
    '트와일라이트 마크',
    '에스텔라 이어링',
    '데이브레이크 펜던트',
  ])
  // 올스탯과 공·마는 같은 수치이며 HP는 그 25배다. 보공·크뎀은 %포인트 단위다.
  return {
    points:
      [0, 0, 10, 20, 35, 50, 65, 80, 95, 110, 130][dark] +
      10 * Math.max(0, dawn - 1),
    damage:
      10 * ([2, 5, 8, 10].filter((n) => dark >= n).length + Number(dawn >= 2)),
    crit: 5 * [4, 7, 9].filter((n) => dark >= n).length,
  }
}

// 토드/스타포스/추가옵션 등이 합산된 total만 읽는다. base를 또 더하면 중복된다.
function gear(items, level) {
  const flat = Object.fromEntries(axes.map((k) => [k, 0]))
  const rate = { ...flat }
  let { points, damage, crit } = accessories(items)
  // 사냥 세팅의 강도를 구분할 때만 사용한다. 드롭·메소 자체는 전투력에 더하지 않는다.
  let farming = 0
  for (const k of axes) flat[k] = points * (k === 'HP' ? 25 : 1)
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
    // 넥슨 장비 응답에서 소울의 고정 공·마와 옵션은 무기 합산 수치 밖에 있다.
    // 활성 표시가 있는 경우에만 더하고, 소울 잠재도 같은 파서로 처리한다.
    const lines = []
    for (let i = 1; i <= 3; i++)
      lines.push(
        item['potential_option_' + i],
        item['additional_potential_option_' + i],
      )
    if (Number(item.soul_active) === 1) {
      flat.공격력 += number(item.soul_pad)
      flat.마력 += number(item.soul_mad)
      lines.push(item.soul_option)
      for (let i = 1; i <= 3; i++)
        lines.push(item['soul_potential_option_' + i])
    }
    for (const line of lines) {
      const text = (line || '').replace(/\s/g, '').replaceAll('％', '%')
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
      const hunt = text.match(
        /^(?:아이템드[롭랍][률율]|메소획득량):?\+?(\d+)%$/,
      )
      if (hunt) farming += Number(hunt[1])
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
  return { flat, rate, damage, crit, farming }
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
    // 제논은 세 축에 각각 올스탯을 적용한 뒤 합산한다. 두 세팅에 공통인
    // 배수는 비율 계산에서 약분된다. 넥슨의 직업 보정식 자체를 복원한 값은 아니다.
    if (job === '제논') return s.STR + s.DEX + s.LUK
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

export function compare(statsResponse, equipment, job, level, support, models) {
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
    // 출발점은 현재 넥슨 전투력이다. 장비와 독립적인 네 프리셋은 교체 전후 차이만 더한다.
    const delta = support?.delta
    if (delta) {
      next.damage += delta.damage
      next.crit += delta.crit
      for (const k of axes.slice(0, 4)) next.rate[k] += delta.allRate
      next.rate.HP += delta.hpRate
      next.flat.공격력 += delta.공격력
      next.flat.마력 += delta.마력
    }
    const adjusted = {}
    for (const k of axes) {
      // 고정 심볼 등에는 %가 적용되지 않는다. AP와 기존 장비 수치를 이용해
      // 배율을 적용할 원본을 근사하고, 구분할 수 없는 나머지는 그대로 둔다.
      const value = stats[k] || 0
      const multiplier = 1 + base.rate[k] / 100
      const ap = stats['AP 배분 ' + k]
      // AP+장비만 쓰면 장비 밖의 고정 수치를 모두 제외해 올스탯 잠재를 과소평가한다.
      // 네 기본 스탯은 AP+장비와 최종값 역산치 사이의 중간값으로 추정한다.
      // 심볼·스킬의 실제 기여분은 알 수 없다. 표시 상한에 닿는 HP는 아래에서 추가로 처리한다.
      const upper = value / multiplier
      const lower = ap > 0 ? Math.min(upper, ap + base.flat[k]) : upper
      const raw = axes.slice(0, 4).includes(k) ? (upper + lower) / 2 : lower
      const flatDelta = next.flat[k] - base.flat[k]
      const rateDelta = (next.rate[k] - base.rate[k]) / 100
      adjusted[k] = Math.max(
        0,
        // 유니온·하이퍼의 고정 스탯에는 장비 잠재 비율을 재적용하지 않는다.
        value +
          flatDelta * multiplier +
          (raw + flatDelta) * rateDelta +
          (delta && axes.indexOf(k) < 5 ? delta[k] : 0),
      )
    }
    // HP가 50만으로 잘린 데몬어벤져 표본에서 사냥→보스 교체 시 HP 증가분이 과대 추정됐다.
    // 네 종류의 효과가 모두 확인된 경우에 한해 증가분만 20% 줄인다. 소수 표본의 임시 계수로
    // 실제 HP나 원본 전투력은 바꾸지 않으며 장비만 비교하는 기존 검증 경로에도 적용하지 않는다.
    if (
      job === '데몬어벤져' &&
      stats.HP === 500000 &&
      adjusted.HP > stats.HP &&
      base.farming >= 60 &&
      next.farming < 40 &&
      Object.keys(support?.choices || {}).length === 4
    ) {
      adjusted.HP = stats.HP + (adjusted.HP - stats.HP) * 0.8
    }
    // UI에 전달할 추정치도 전투력 비율과 동일한 중간값에서 만든다. 분리하기 어려운
    // 데미지와 보공은 합산 %로만 표시하며, 원본에 없는 수치를 0으로 채우지 않는다.
    if (models) {
      const values = {}
      for (const k of axes)
        if (Number.isFinite(stats[k])) values[k] = Math.round(adjusted[k])
      if (
        Number.isFinite(stats.데미지) &&
        Number.isFinite(stats['보스 몬스터 데미지'])
      )
        values['데미지 + 보공'] = damage - 100 + next.damage - base.damage
      if (Number.isFinite(stats['크리티컬 데미지']))
        values['크리티컬 데미지'] = critical - 135 + next.crit - base.crit
      models[id] = values
    }
    // 공통 계수를 상쇄하면 실제 전투력에 변한 네 항의 비율만 곱하면 된다.
    const ratio =
      (((weighted(adjusted) / weighted(stats)) * adjusted[attack]) /
        stats[attack]) *
      (1 + (next.damage - base.damage) / damage) *
      (1 + (next.crit - base.crit) / critical)
    // 2026년 12월 상위권 표본에서 사냥→보스 전환 시 장비만으로 설명되지 않는
    // 차이를 보수적으로 10%까지만 보정한다. 공식 계수가 아니며 과거 착용 근거가 우선한다.
    // 제논·비숍·보우마스터에서 반복된 과소 추정에만 적용한다. 아델·히어로 등
    // 다른 직업은 역으로 오차가 커지거나 근거가 부족했다. 작은 장비 변화에는 적용하지 않는다.
    // 실제 프리셋 차이를 적용하면 기존 경험 보정을 겹쳐서 적용하지 않는다.
    const transition =
      !Object.keys(support?.choices || {}).length &&
      ['제논', '비숍', '보우마스터'].includes(job) &&
      level >= 290 &&
      base.farming >= 200 &&
      next.farming < 40 &&
      items.length >= Math.max(20, current.length * 0.8) &&
      ratio >= 1.5
    return Number.isFinite(ratio) && ratio > 0
      ? Math.round(actual * ratio * (transition ? 1.1 : 1))
      : null
  })
}
