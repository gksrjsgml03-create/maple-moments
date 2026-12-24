// 같은 캐릭터가 보스 장비를 직접 착용했던 날의 넥슨 전투력을 기준으로 삼는다.
// 다른 장비 세트 전체를 바꾸는 것보다 같은 세트 안의 작은 변화만 계산하는 편이
// 세트 효과, 길드 효과, 무기 보정 등 알 수 없는 변수에 덜 민감하다.
import { compare, readPower } from './power.mjs'

// 장비 표시 순서와 관계없이 같은 부위를 찾는다. 예비 반지는 전투력에서 제외한다.
function loadout(items) {
  return new Map(
    (items || [])
      .filter((item) => item.item_equipment_slot !== '예비 특수 반지')
      .map((item) => [item.item_equipment_slot, item]),
  )
}

// 옵션 값의 순서나 아이콘 주소만 바뀌면 같은 장비로 본다. 옵션 비교는 합산 수치,
// 잠재, 소울, 스타포스와 특수 반지 레벨을 포함한다.
function signature(item) {
  return JSON.stringify(
    Object.keys(item)
      .sort()
      .filter((k) =>
        /^(item_total_option|starforce|special_ring_level|scroll_upgrade|.*potential_option_.*|soul_.*)$/.test(
          k,
        ),
      )
      .map((k) => [
        k,
        k === 'item_total_option'
          ? Object.entries(item[k] || {}).sort()
          : item[k],
      ]),
  )
}

// 장비 이름이 하나라도 바뀌면 세트 효과가 달라질 수 있다. 무기·소울·특수 반지의
// 강화 방식이 다르거나 세 부위 이상 바뀐 경우에도 이전 착용값을 적용하지 않는다.
export function distance(items, worn) {
  const goal = loadout(items),
    base = loadout(worn)
  if (!goal.size || goal.size !== base.size) return Infinity
  let changed = 0
  for (const [slot, item] of goal) {
    const old = base.get(slot)
    if (!slot || !item.item_name || item.item_name !== old?.item_name)
      return Infinity
    if (signature(item) === signature(old)) continue
    if (
      slot === '무기' ||
      item.special_ring_level !== old.special_ring_level ||
      ++changed > 2
    )
      return Infinity
  }
  return changed
}

// 최신 날짜부터 읽은 기록에 더 과거의 근거만 적용한다. 같은 레벨·직업으로 제한하고
// 6일 이내 동일 장비를 우선한다. 이 기간과 허용 부위 수는 앱의 보수적인 선택 기준이다.
export function refinePower(row, equipment, prior) {
  if (!equipment || !Number.isFinite(row.power)) return
  row.references ??= [null, null, null]
  for (const id of [1, 2, 3]) {
    if (id === row.preset) continue
    const items = equipment['item_equipment_preset_' + id]
    if (!items?.length) continue
    // 장비 구성이 완전히 같은 복제 프리셋은 이전 날짜보다 오늘 원본을 우선한다.
    if (distance(items, equipment.item_equipment) === 0) {
      row.powers[id - 1] = row.power
      row.references[id - 1] = null
      continue
    }
    for (const ref of prior) {
      const last = row.references[id - 1]
      const age = (Date.parse(row.date) - Date.parse(ref.date)) / 86400000
      if (
        !(age > 0 && age <= 6) ||
        row.job !== ref.job ||
        row.level !== ref.level
      )
        continue
      const actual = readPower(ref.stats)
      if (!(actual > 0)) continue
      const changed = distance(items, ref.worn)
      if (!Number.isFinite(changed)) continue
      if (
        last &&
        (last.changed < changed ||
          (last.changed === changed && last.date >= ref.date))
      )
        continue
      const power =
        changed === 0
          ? actual
          : compare(
              ref.stats,
              {
                preset_no: 1,
                item_equipment: ref.worn,
                item_equipment_preset_2: items,
              },
              row.job,
              row.level,
            )[1]
      if (!(power > 0)) continue
      row.powers[id - 1] = power
      row.references[id - 1] = { date: ref.date, changed }
    }
  }
}
