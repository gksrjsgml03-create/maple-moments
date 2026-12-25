// 넥슨의 장비 외 프리셋 네 종류를 별개로 고른다. 장비 번호와 같다고 가정하지 않는다.
// 현재 능력치에 이미 포함된 수치를 빼기 위해 현재와 후보 양쪽을 읽을 수 있어야 한다.
export const paths = [
  'user/union-raider',
  'character/link-skill',
  'character/hyper-stat',
  'character/ability',
]
const fields = [
  'STR',
  'DEX',
  'INT',
  'LUK',
  'HP',
  '공격력',
  '마력',
  'damage',
  'crit',
  'allRate',
  'hpRate',
  'boss',
  'hunt',
]
const empty = () => Object.fromEntries(fields.map((k) => [k, 0]))

// 효과 설명에서 상시 적용되는 줄만 읽는다. 수치는 고정 스탯 또는 퍼센트포인트다.
// 지속시간·공격 적중·상태 이상 등 발동 조건이 붙은 효과는 상시 보너스로 세지 않는다.
function effects(lines) {
  const out = empty()
  for (const text of lines) {
    for (const raw of String(text ?? '').split(/\r?\n/)) {
      const line = raw
        .replace(/\s/g, '')
        .replace(/^영구적으로/, '')
        .replace(/％/g, '%')
      if (/경험치|아이템드[롭랍]|메소획득|일반몬스터공격시/.test(line))
        out.hunt++
      const match = line.match(
        /^(보스몬스터공격시데미지|크리티컬데미지|데미지|모든능력치|올스탯|최대HP|MaxHP|STR|DEX|INT|LUK|힘|민첩성|지력|운|공격력과마력|공격력|마력)[:+]*(\d+(?:\.\d+)?)(%?)(?:증가|상승)?[.]?$/,
      )
      if (!match) continue
      const [, key, value, pct] = match,
        n = Number(value)
      if (key === '보스몬스터공격시데미지') {
        out.boss += n
        out.damage += n
      } else if (key === '데미지') out.damage += n
      else if (key === '크리티컬데미지') out.crit += n
      else if (key === '최대HP' || key === 'MaxHP')
        out[pct ? 'hpRate' : 'HP'] += n
      else if (key === '모든능력치' || key === '올스탯') {
        if (pct) out.allRate += n
        else for (const k of fields.slice(0, 4)) out[k] += n
      } else if (!pct) {
        if (key === '공격력과마력') {
          out.공격력 += n
          out.마력 += n
        } else
          out[
            { 힘: 'STR', 민첩성: 'DEX', 지력: 'INT', 운: 'LUK' }[key] || key
          ] += n
      }
    }
  }
  return out
}

// 신규 유니온 능력치와 종전 점령 효과는 같은 용도이므로 둘 중 하나만 사용한다.
// 링크는 공통 보유 스킬을 중복 합산하지 않고 전수받은 목록을 비교한다.
function groups([u, l, h, a]) {
  const three = [1, 2, 3]
  const link = (items) => items?.map((x) => x.skill_effect)
  const hyper = (i) =>
    h?.['hyper_stat_preset_' + i]?.map((x) => x.stat_increase)
  const ability = (p) => p?.ability_info?.map((x) => x.ability_value)
  const modern = u?.union_state_stat_preset?.some(
    (p) => p.union_state_stat?.length,
  )
  return [
    [
      'union',
      modern ? u.union_state_stat : u?.union_occupied_stat,
      modern
        ? u.union_state_stat_preset.map((p) => [
            p.preset_no,
            p.union_state_stat,
          ])
        : [1, 2, 3, 4, 5].map((i) => [
            i,
            u?.['union_raider_preset_' + i]?.union_occupied_stat,
          ]),
    ],
    [
      'link',
      link(l?.character_link_skill),
      three.map((i) => [i, link(l?.['character_link_skill_preset_' + i])]),
    ],
    ['hyper', hyper(h?.use_preset_no), three.map((i) => [i, hyper(i)])],
    [
      'ability',
      ability(a),
      three.map((i) => [i, ability(a?.['ability_preset_' + i])]),
    ],
  ]
}

// 선택 점수는 보공·데미지와 크뎀의 대략적인 효율 순위용이다. 전투력에 직접 곱하지 않는다.
// 비슷한 세팅에서는 주스탯과 해당 직업의 공·마를 보고 사냥 옵션이 많은 세팅은 후순위로 둔다.
export function chooseSupport(data, stats, job) {
  const s = Object.fromEntries(
    (stats?.final_stat || []).map((x) => [
      x.stat_name,
      Number(x.stat_value) || 0,
    ]),
  )
  const main = fields.slice(0, 4).sort((a, b) => (s[b] || 0) - (s[a] || 0))[0]
  const attack = main === 'INT' && job !== '제논' ? '마력' : '공격력'
  const strength = (x) =>
    job === '제논'
      ? x.STR + x.DEX + x.LUK
      : job === '데몬어벤져'
        ? x.HP / 20 + x.hpRate * 10
        : x[main]
  const score = (x) =>
    x.damage + 2 * x.crit + x.allRate + x[attack] / 5 + strength(x) / 100
  const delta = empty(),
    choices = {}
  for (const [key, current, candidates] of groups(data)) {
    if (!current?.length) continue
    const base = effects(current)
    const options = candidates
      .filter(([, lines]) => lines?.some(Boolean))
      .map(([id, lines]) => ({ id, value: effects(lines) }))
      .filter(({ value }) => score(value) > 0 && value.hunt <= base.hunt)
      .sort(
        (a, b) =>
          a.value.hunt - b.value.hunt ||
          score(b.value) - score(a.value) ||
          b.value.boss - a.value.boss,
      )
    const best = options[0]
    if (
      !best ||
      (best.value.hunt === base.hunt && score(best.value) < score(base))
    )
      continue
    choices[key] = Number(best.id)
    for (const k of fields) delta[k] += best.value[k] - base[k]
  }
  return { choices, delta }
}

// 같은 장비인데 계산값이 10% 이상 다르면 과거 착용일의 보조 설정을 확인한다.
// 사냥 옵션이 두 줄 이상 줄고 상시 데미지가 30%p 이상 늘어나는 경우만 혼합 세팅으로 판단한다.
// 임계값은 불필요한 조회와 오판을 줄이기 위한 앱의 경험적 기준이다.
export function needsReview(previous, current, ref, choices) {
  return (
    ref?.changed === 0 &&
    previous > 0 &&
    current > 0 &&
    Object.keys(choices).length === 4 &&
    Math.abs(current / previous - 1) >= 0.1
  )
}
export function mixedSupport(support) {
  return (
    Object.keys(support.choices).length === 4 &&
    support.delta.hunt <= -2 &&
    support.delta.damage >= 30
  )
}

// 과거 보스 원본 기반 추정과 현재 프리셋 기반 추정은 같은 효과를 포함하므로 더하지 않는다.
// 바뀐 부위가 하나면 과거 기준을 두 배 신뢰하고 두 부위면 동등하게 섞는 경험적 가정이다.
// 완전히 같은 장비의 원본은 유지하며 일부 요청이 누락되면 기존 착용 근거를 우선한다.
export function combinePower(previous, current, reference, choices) {
  if (
    !Number.isSafeInteger(current) ||
    current <= 0 ||
    !Object.keys(choices).length
  )
    return previous
  if (!reference || reference.mixed) return current
  if (!reference.changed || Object.keys(choices).length < 4) return previous
  const weight = reference.changed === 1 ? 2 : 1
  return Math.round((previous * weight + current) / (weight + 1))
}
