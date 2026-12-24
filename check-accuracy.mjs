// 실행 예시: node --env-file=.env check-accuracy.mjs 아델
// 넥슨 추가 호출 없이 DB에 남아 있는 과거 장비의 착용 전투력을 가려 본다.
// 오늘의 미착용 프리셋은 관측값이 없으므로 이 검증에 포함하지 않는다.
import { openStore, cachedApi } from './storage.mjs'
import { recordDates } from './history.mjs'
import { readPower } from './power.mjs'
import { refinePower } from './observed-power.mjs'
import presets from './public/presets.js'

const store = await openStore()
try {
  const read = cachedApi(null, store).cached
  const name = process.argv[2] || '아델'
  const id = await read('id', { character_name: name })
  if (!id) throw Error('먼저 해당 닉네임으로 7일 성장 일기를 검색해 주세요.')
  const prior = [],
    errors = []
  for (const date of recordDates(false).slice(0, -1)) {
    const params = { ocid: id.ocid, date }
    const [basic, stats, gear] = await Promise.all(
      ['basic', 'stat', 'item-equipment'].map((path) =>
        read('character/' + path, params),
      ),
    )
    const actual = readPower(stats)
    if (!basic || !gear?.item_equipment?.length || !(actual > 0)) continue
    const job = basic.character_class,
      level = basic.character_level
    const worn = gear.item_equipment
    // 실제로 착용한 세팅이 드롭/메소 위주이면 비교 표본에서 뺀다.
    const indices = worn.map((_, i) => i)
    if (
      !presets.fixedPreset({
        catalogue: worn,
        records: [{ preset: 1, sets: [indices, indices, [], []] }],
      })
    )
      continue
    // 오늘의 전투력과 스탯은 모델에 전달하지 않는다. 1은 결측 방지용이고
    // 기준값은 오직 비교 날짜보다 먼저 착용한 장비에서 읽는다.
    const row = {
      job,
      level,
      date,
      power: 1,
      preset: null,
      powers: [null, null, null],
    }
    refinePower(row, { item_equipment_preset_1: worn }, prior)
    const predicted = row.powers[0]
    if (predicted > 0) {
      const diff = Math.abs(predicted / actual - 1) * 100
      errors.push(diff)
      console.log(
        date,
        '기준일',
        row.references[0].date,
        '예측',
        predicted,
        '원본',
        actual,
        '절대 오차율',
        diff.toFixed(3) + '%',
      )
    }
    prior.unshift({ job, level, date, stats, worn })
  }
  if (errors.length)
    console.log(
      '비교',
      errors.length,
      '건 · 평균 절대 오차율',
      (errors.reduce((a, b) => a + b, 0) / errors.length).toFixed(3) + '%',
    )
  else
    console.log(
      '같은 장비를 직접 착용한 과거 기록이 부족해 오차율을 계산하지 않았습니다.',
    )
} finally {
  await store.close()
}
