// 실행 예시는 README 참고. 검색으로 저장된 캐시만 사용하며 닉네임과 OCID는 출력하지 않는다.
// 전환 전 사냥 상태의 보스 후보를 가상 착용한다. 이후 실제로 같은 장비를 착용했을 때만 채점한다.
import { openStore, cachedApi } from './storage.mjs'
import { compare, readPower } from './power.mjs'
import { distance, refinePower } from './observed-power.mjs'
import { classifyEquipment, profile } from './loadout.mjs'
import {
  paths,
  chooseSupport,
  combinePower,
  needsReview,
  mixedSupport,
} from './boss-support.mjs'
import { today } from './operations.mjs'
import { pathToFileURL } from 'node:url'

// 전날까지 알 수 있는 정보로 세 가지 계산 결과를 미리 확정한다. 선택에 정답을 쓰지 않는다.
async function predict(read, params, gear, stats, job, level, prior) {
  const data = await Promise.all(paths.map((path) => read(path, params)))
  if (!data.every(Boolean)) return null
  const support = chooseSupport(data, stats, job)
  const raw = compare(stats, gear, job, level)
  const old = {
    date: params.date,
    power: readPower(stats),
    job,
    level,
    preset: Number(gear.preset_no),
    powers: [...raw],
  }
  refinePower(old, gear, prior)
  const next = compare(stats, gear, job, level, support)
  const { roles } = classifyEquipment(gear)
  // 과거 착용 근거를 검토할 때도 예측일보다 앞선 응답만 쓴다.
  for (const [i, ref] of (old.references || []).entries()) {
    if (
      roles[i] !== 'boss' ||
      !needsReview(old.powers[i], next[i], ref, support.choices)
    )
      continue
    const source = prior.find((p) => p.date === ref.date)
    const data = await Promise.all(
      paths.map((path) => read(path, { ocid: params.ocid, date: ref.date })),
    )
    ref.mixed = mixedSupport(chooseSupport(data, source.stats, job))
  }
  return roles
    .map((role, i) => ({
      preset: i + 1,
      role,
      items: gear['item_equipment_preset_' + (i + 1)],
      previous: old.powers[i],
      direct: next[i],
      power: combinePower(
        old.powers[i],
        next[i],
        old.references?.[i],
        support.choices,
      ),
      choices: support.choices,
    }))
    .filter(
      (p) => p.role === 'boss' && p.power > 0 && p.previous > 0 && p.direct > 0,
    )
    .sort((a, b) => b.power - a.power)
}

// 캐릭터별 첫 대응쌍을 기본으로 사용한다. 같은 직업·레벨, 6일 이내, 동일 장비로 제한한다.
export async function verify(read, names, all = false) {
  const rows = []
  for (const name of new Set(names)) {
    const id = await read('id', { character_name: name })
    if (!id) continue
    const prior = []
    let candidate
    for (let i = 12; i > 0; i--) {
      const date = new Date(Date.parse(today()) - i * 86400000)
        .toISOString()
        .slice(0, 10)
      const params = { ocid: id.ocid, date }
      const gear = await read('character/item-equipment', params)
      if (!gear?.item_equipment?.length) continue
      const basic = await read('character/basic', params),
        stats = await read('character/stat', params)
      if (!basic || !readPower(stats)) continue
      const job = basic.character_class,
        level = basic.character_level
      if (profile(gear.item_equipment).farming >= 60) {
        const predictions = await predict(
          read,
          params,
          gear,
          stats,
          job,
          level,
          prior,
        )
        candidate = predictions?.length
          ? { date, job, level, predictions }
          : null
      }
      if (classifyEquipment(gear).role !== 'boss') continue
      if (
        candidate &&
        candidate.job === job &&
        candidate.level === level &&
        Date.parse(date) - Date.parse(candidate.date) <= 6 * 86400000
      ) {
        // 1순위가 실제 장비와 다르면 정답을 보고 다른 후보로 바꾸지 않는다.
        const match = candidate.predictions[0]
        if (distance(match.items, gear.item_equipment) === 0) {
          const target = readPower(stats)
          const error = (value) => 100 * Math.abs(value / target - 1)
          rows.push({
            job,
            from: candidate.date,
            date,

            target,
            predicted: match.power,
            previous: error(match.previous),
            direct: error(match.direct),
            error: error(match.power),
            choices: Object.values(match.choices).join('/'),
          })
          if (!all) break
          candidate = null
        }
      }
      prior.push({ job, level, date, stats, worn: gear.item_equipment })
    }
  }
  return rows
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const db = await openStore()
  try {
    const rows = await verify(
      cachedApi(null, db).cached,
      process.argv.slice(2),
      process.env.DETAIL === '1',
    )
    if (!rows.length) throw Error('캐시에 비교할 전환 기록이 없습니다.')
    console.table(rows)
    for (const key of ['previous', 'direct', 'error'])
      console.log(
        key,
        '평균 절대백분율오차',
        (rows.reduce((a, b) => a + b[key], 0) / rows.length).toFixed(3),
        '%',
      )
  } finally {
    await db.close()
  }
}
