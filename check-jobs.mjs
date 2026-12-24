// 사용법: node --env-file=.env check-jobs.mjs 닉네임1 닉네임2 ...
// 같은 캐릭터의 이전 상태로 다음 장비를 가상 장착한다. 정답인 다음 날 능력치는
// 예측이 끝난 뒤에만 비교한다. 장비 외의 성장·버프 변화도 오차에 포함된다.
import { openStore, cachedApi } from './storage.mjs'
import { compare, readPower } from './power.mjs'
import { recordDates } from './history.mjs'
import { refinePower, distance } from './observed-power.mjs'
import presets from './public/presets.js'

const store = await openStore()
const read = cachedApi(null, store).cached
const results = []
// 추정 오차와 별개로 실제 장착 번호의 전투력이 원본 그대로 유지되는지도 확인한다.
const actual = new Map()
try {
  for (const name of new Set(process.argv.slice(2))) {
    const id = await read('id', { character_name: name })
    if (!id) {
      console.log('닉네임 캐시 없음 · 먼저 7일 검색 필요')
      continue
    }
    const prior = []
    for (const date of recordDates(false).slice(0, -1)) {
      const params = { ocid: id.ocid, date }
      const [basic, stats, gear] = await Promise.all(
        ['basic', 'stat', 'item-equipment'].map((p) =>
          read('character/' + p, params),
        ),
      )
      if (!basic || !gear?.item_equipment?.length || !(readPower(stats) > 0))
        continue
      const job = basic.character_class,
        level = basic.character_level,
        worn = gear.item_equipment
      if ([1, 2, 3].includes(Number(gear.preset_no))) {
        if (
          compare(stats, gear, job, level)[gear.preset_no - 1] !==
          readPower(stats)
        )
          throw Error(job + ' 실제 착용값 불일치')
        actual.set(job, (actual.get(job) || 0) + 1)
      }
      const prev = prior[0]
      // 새로 착용한 목록 자체를 가상 2번에 넣는다. 사냥 장비 교체와 보스 장비 착용을 구분한다.
      const slots = worn.map((_, i) => i)
      const target = presets.fixedPreset({
        catalogue: worn,
        records: [{ preset: 1, sets: [slots, slots, [], []] }],
      })
      if (prev && prev.job === job && prev.level === level && target) {
        const simulated = {
          item_equipment: prev.worn,
          item_equipment_preset_2: worn,
          preset_no: 1,
        }
        const powers = compare(prev.stats, simulated, job, level)
        const row = {
          job,
          level,
          date,
          preset: 1,
          power: readPower(prev.stats),
          powers,
        }
        const baseline = powers[1]
        refinePower(row, simulated, prior)
        if (powers[1] > 0) {
          const error = (value) => 100 * Math.abs(value / readPower(stats) - 1)
          results.push({
            job,
            // 전투력에 쓰이는 부위·옵션이 같은 날은 날짜 사이의 외부 변동을 재는 대조군이다.
            changed: distance(worn, prev.worn) !== 0,
            switched: prev.preset !== gear.preset_no,
            // 직전 장비창에 실제로 존재했던 조합만 따로 집계해 가상 조합과 구분한다.
            available: prev.sets.some((items) => distance(worn, items) === 0),
            date,
            reference: row.references[1]?.date,
            base: error(baseline),
            error: error(powers[1]),
          })
        }
      }
      prior.unshift({
        date,
        job,
        level,
        stats,
        worn,
        preset: gear.preset_no,
        sets: [1, 2, 3].map((n) => gear['item_equipment_preset_' + n]),
      })
    }
  }
  // 표본 수가 적으므로 평균과 최댓값을 같이 출력한다. 추정 불가를 0%로 처리하지 않는다.
  console.log('실제 장착 원본 일치', Object.fromEntries(actual))
  if (process.env.DETAIL) console.table(results)
  if (!results.length)
    throw Error('같은 레벨의 비교 가능한 과거 기록이 없습니다.')
  function report(job, rows) {
    if (!rows.length) return console.log(job, '표본 없음')
    const mean = (k) =>
      (rows.reduce((s, r) => s + r[k], 0) / rows.length).toFixed(3)
    console.log(
      job,
      rows.length,
      '건 · 장비 계산',
      mean('base'),
      '착용 보정',
      mean('error'),
      '최대',
      Math.max(...rows.map((r) => r.error)).toFixed(3),
      '%',
    )
  }
  for (const job of new Set(results.map((r) => r.job)))
    report(
      job,
      results.filter((r) => r.job === job),
    )
  report('전체', results)
  report(
    '동일 장비',
    results.filter((r) => !r.changed),
  )
  report(
    '장비 변경',
    results.filter((r) => r.changed),
  )
  report(
    '제논 장비 변경',
    results.filter((r) => r.changed && r.job === '제논'),
  )
  report(
    '직전 프리셋 재현',
    results.filter((r) => r.changed && r.switched && r.available),
  )
} finally {
  await store.close()
}
