import { createSpecs, measuredStats } from './spec.mjs'
import {
  chooseSupport,
  combinePower,
  paths,
  needsReview,
  mixedSupport,
} from './boss-support.mjs'
import { classify } from './loadout.mjs'
// 외부 API와 서버를 띄우지 않고 날짜, 요청 수, 전투력과 캐시의 경계를 검증한다.
import assert from 'node:assert/strict'
import { createLookup, recordDates } from './history.mjs'
import { cacheSearch } from './search-cache.mjs'
import { createNexonClient } from './nexon.mjs'
import { openStore, cachedApi } from './storage.mjs'
import { unlink, mkdir } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { readPower, compare } from './power.mjs'
import { refinePower } from './observed-power.mjs'
import { createLimiter, refreshMs, validateSnapshot } from './search-policy.mjs'

// 직업이나 레벨이 서로 다를 때만 실패한다. 제공하지 않은 필드는 비교에서 제외한다.
assert.throws(
  () =>
    validateSnapshot([{ character_level: 290 }, { character_level: 291 }, {}]),
  /서로 달라/,
)
assert.throws(
  () =>
    validateSnapshot([
      { character_class: '아델' },
      null,
      { character_class: '렌' },
    ]),
  /서로 달라/,
)
assert.doesNotThrow(() =>
  validateSnapshot([{ character_level: 290 }, {}, { character_level: '290' }]),
)
const boundary = Date.parse('2024-04-01T02:00:00+09:00')
// 동일 IP만 제한하고 창 경계에서 정확히 만료되는지 가짜 시계로 확인한다.
let tick = 0
const allow = createLimiter(() => tick)
for (let batch = 0; batch < 3; batch++) {
  tick = batch * 60000
  for (let i = 0; i < 10; i++) assert.equal(allow('가'), 0)
  assert.equal(allow('가'), batch === 2 ? 480 : 60)
}
assert.equal(allow('나'), 0)
tick = 600000
assert.equal(allow('가'), 0)
// 두 기간이 동시에 열려도 오늘 묶음은 한 번만 조회하고, 만료 시점에는
// 전투력과 장비가 함께 바뀌어야 한다. 과거 원본은 DB에서 읽어 호출량을 검증한다.
{
  const db = await openStore({ url: null, file: ':memory:' })
  try {
    let now = boundary,
      version = 1,
      calls = 0,
      liveCalls = 0
    const api = cachedApi(async (path, params) => {
      calls++
      if (path === 'id') return { ocid: 'cache-test' }
      if (!params.date) liveCalls++
      if (path === 'character/basic')
        return { character_level: 280, character_class: '아델' }
      if (path === 'character/stat')
        return { final_stat: [{ stat_name: '전투력', stat_value: version }] }
      if (path === 'character/item-equipment')
        return {
          preset_no: 1,
          item_equipment: [
            { item_equipment_slot: '무기', item_name: '무기' + version },
            { item_equipment_slot: '반지1', item_name: '컨티뉴어스 링' },
          ],
        }
      return {}
    }, db)
    const lookup = createLookup(
      api,
      () => null,
      db,
      () => now,
    )
    const run = (annual) => lookup('테스트', recordDates(annual, now))
    const [week, year] = await Promise.all([run(false), run(true)])
    assert.equal(liveCalls, 4)
    assert.equal(week.refreshAt, year.refreshAt)
    const before = calls
    version = 2
    now += refreshMs - 1
    assert.equal((await run(false)).records.at(-1).power, 1)
    assert.equal(calls, before)
    now++
    const updated = await run(false)
    assert.equal(calls - before, 4)
    const row = updated.records.at(-1)
    assert.equal(row.power, 2)
    assert.equal(updated.catalogue[row.sets[0][0]].item_name, '무기2')
    console.log(
      'PASS  주간·연간 공유, 만료 직전 0건, 5분 후 오늘 장비·전투력 등 4건 갱신',
    )
  } finally {
    await db.close()
  }
}
// 한국 시간 2시 전에는 어제가 제외되어도 오늘이 마지막이어야 한다.
assert.equal(recordDates(false, boundary - 1).at(-2), '2024-03-30')
assert.equal(recordDates(true, boundary - 86400000).at(-2), '2024-02-29')
assert.equal(recordDates(false, boundary).at(-2), '2024-03-31')
assert.equal(recordDates(false, boundary).at(-1), '2024-04-01')
const missing = { final_stat: [{ stat_name: '전투력', stat_value: '' }] }
assert.equal(readPower(missing), null)
assert.deepEqual(compare(missing, { preset_no: 1 }, '아델'), [null, null, null])
for (const annual of [false, true]) {
  let calls = 0
  const lookup = createLookup(
    async (path, params) => {
      calls++
      if (path !== 'id') assert.equal('date' in params, calls > 5)
      switch (path) {
        case 'id':
          return { ocid: 'test' }
        case 'character/basic':
          return { character_level: 280 }
        case 'character/stat':
          return {
            final_stat: [{ stat_name: '전투력', stat_value: '123,456' }],
          }
        case 'character/item-equipment':
          return { preset_no: 1 }
        case 'character/android-equipment':
          return null
        default:
          throw Error(path)
      }
    },
    () => null,
  )
  const { records } = await lookup('테스트', recordDates(annual, boundary))
  assert.equal(calls, annual ? 53 : 29)
  assert.equal(records.length, annual ? 13 : 7)
  for (const row of records) {
    // 전투력만 있고 보스 판정 근거가 없는 날짜는 공개 수치를 비운다.
    assert.equal(row.power, null)
    assert.equal(row.bossDate, null)
    assert.ok(!('powers' in row) && !('references' in row))
    for (const key of ['stats', 'cores', 'conversion']) assert.ok(!(key in row))
  }
}
// 한국 자정에 생성한 캐릭터는 UTC로 전날이다. 생성 전 요청·가짜 기록이 없는지 확인한다.
for (const days of [1, 2, 3, 4, 5, 6]) {
  const requested = recordDates(false, boundary)
  const start = requested.at(-days)
  let calls = 0
  const lookup = createLookup(
    async (path, params) => {
      calls++
      if (path === 'id') return { ocid: 'new' }
      assert.ok(!params.date || params.date >= start)
      if (path === 'character/basic')
        return {
          character_level: 10,
          character_date_create: new Date(
            start + 'T00:00:00+09:00',
          ).toISOString(),
        }
      return {}
    },
    () => null,
  )
  const data = await lookup('신규', requested)
  assert.equal(calls, 1 + 4 * days)
  assert.equal(data.createdDate, start)
  assert.equal(data.shortHistory, true)
  assert.deepEqual(
    data.records.map((r) => r.date),
    requested.slice(-days),
  )
}
// 동시 요청은 합치되 새 날짜와 실패한 검색은 다시 요청한다.
let count = 0,
  now = 0
const search = cacheSearch(
  async (name) => {
    count++
    if (name === '실패') throw Error('실패')
    return count
  },
  { clock: () => now, ttl: 50, maxActive: 1 },
)
const dates = recordDates(false, boundary)
assert.deepEqual(
  await Promise.all([search('하나', dates), search('하나', dates)]),
  [1, 1],
)
assert.equal(await search('하나', dates), 1)
now = 50
assert.equal(await search('하나', dates), 2)
assert.equal(await search('하나', recordDates(false, boundary - 1)), 3)
await assert.rejects(search('실패', dates), /실패/)
await assert.rejects(search('실패', dates), /실패/)
assert.equal(count, 5)
console.log('PASS  날짜 경계, API 요청 수, 전투력 누락과 검색 캐시')

// 9레벨당 주스탯, 소수점 크리티컬 데미지, 보공의 축약 표기를 독립적으로 대조한다.
const stats = {
  final_stat: Object.entries({
    STR: 1000,
    DEX: 200,
    공격력: 100,
    전투력: 420000,
  }).map(([stat_name, stat_value]) => ({ stat_name, stat_value })),
}
const equip = {
  preset_no: 1,
  item_equipment: [{}],
  item_equipment_preset_2: [
    { potential_option_1: '캐릭터 기준 9레벨당 STR +1(최대 300레벨)' },
  ],
  item_equipment_preset_3: [
    {
      potential_option_1: '보스 데미지 +10%',
      additional_potential_option_1: '크리티컬 데미지 +1.5%',
    },
  ],
}
assert.deepEqual(compare(stats, equip, '아델', 280), [
  420000,
  432400,
  Math.round((420000 * 1.1 * 136.5) / 135),
])

// 공격력 100에서 소울 고정 20과 3%+7%가 적용되면 132가 된다. 비활성 소울은 제외한다.
const soul = {
  soul_active: '1',
  soul_pad: '20',
  soul_option: '공격력 +3%',
  soul_potential_option_1: '공격력 +7%',
}
assert.deepEqual(
  compare(
    stats,
    {
      ...equip,
      item_equipment_preset_2: [soul],
      item_equipment_preset_3: [{ ...soul, soul_active: '0' }],
    },
    '아델',
    280,
  ),
  [420000, 554400, 420000],
)

// 제논은 세 스탯, 데몬어벤져는 HP와 STR을 함께 사용한다. 예비 반지는 세트 수에서 뺀다.
const specialStats = {
  final_stat: [
    ...stats.final_stat,
    { stat_name: 'LUK', stat_value: 200 },
    { stat_name: 'HP', stat_value: 40000 },
  ],
}
const options = {
  ...equip,
  item_equipment_preset_2: [
    { potential_option_1: '올스탯 +10%', potential_option_2: '최대 HP +10%' },
  ],
  item_equipment_preset_3: [
    { item_name: '여명의 가디언 엔젤 링' },
    { item_name: '데이브레이크 펜던트' },
    { item_name: '에스텔라 이어링', item_equipment_slot: '예비 특수 반지' },
  ],
}
for (const job of ['데몬어벤져', '제논'])
  assert.equal(compare(specialStats, options, job, 280)[1], 462000)
// 여명 2세트로 올스탯 10, 공격력 10, 보공 10%가 각각 한 번씩만 적용된다.
assert.equal(
  compare(specialStats, options, '아델', 280)[2],
  Math.round(425000 * 1.1 * 1.1),
)

// 장비가 충분한 사냥→보스 교체에서만 경험 보정이 작동하고 넥슨 원본은 그대로여야 한다.
const hunting = Array.from({ length: 20 }, (_, i) => ({
  item_equipment_slot: '장비' + i,
  potential_option_1: i < 10 ? '아이템 드롭률 +20%' : null,
}))
const bossSet = hunting.map((item) => ({
  ...item,
  potential_option_1: '공격력 +5',
}))
const swap = {
  preset_no: 1,
  item_equipment: hunting,
  item_equipment_preset_2: bossSet,
  item_equipment_preset_3: hunting,
}
assert.deepEqual(
  compare(specialStats, swap, '제논', 290),
  [420000, 924000, 420000],
)
assert.equal(compare(specialStats, swap, '제논', 289)[1], 840000)
assert.equal(compare(specialStats, swap, '히어로', 290)[1], 840000)

// 동시 작업 한도, 대기열 한도와 순서를 검사한다. 중복 검색은 대기 슬롯을 소비하지 않는다.
const order = []
let unblock
const gate = new Promise((resolve) => {
  unblock = resolve
})
const queued = cacheSearch(
  async (name) => {
    order.push(name)
    await gate
    return name
  },
  { maxActive: 1, maxWaiting: 1 },
)
const pending = [queued('가', dates), queued('나', dates), queued('나', dates)]
await assert.rejects(queued('다', dates), (e) => e.reason === 'busy')
unblock()
assert.deepEqual(await Promise.all(pending), ['가', '나', '나'])
assert.deepEqual(order, ['가', '나'])

// 실제 캐시 파일을 닫았다 다시 열고 중복 날짜와 만료 기록을 확인한다.
// 실행마다 새 파일을 사용하므로 개발 중인 서버의 저장 내용은 변경하지 않는다.
await mkdir(new URL('./.cache/', import.meta.url), { recursive: true })
const file = fileURLToPath(
  new URL('./.cache/test-' + randomUUID() + '.sqlite', import.meta.url),
)
let store = await openStore({ file, url: null })
try {
  let requests = 0
  const api = async () => ({ 번호: ++requests })
  const request = cachedApi(api, store)
  const params = { ocid: 'test', date: dates[0] }
  const read = (fn) => fn('character/stat', params)
  await Promise.all([read(request), read(request)])
  assert.equal(requests, 1)
  await store.put('expired', { 번호: 3 }, -100)
  assert.equal(await store.get('expired'), null)
  // 같은 날 사냥 → 보스 → 더 높은 사냥 → 낮은 보스 순으로 검색한다.
  // 가상 프리셋 추정치가 DB에 저장되거나 이전 장비 인덱스가 섞이면 실패해야 한다.
  const hunt = {
    item_name: '사냥 반지',
    item_equipment_slot: '반지1',
    potential_option_1: '아이템 드롭률 +40%',
  }
  // 서버를 다시 띄워도 5분 안에는 이전 원본을 공유하므로 각 관측은 5분씩 띄운다.
  let observedAt = boundary
  const observe = async (power, preset, name, day = dates[0], third) => {
    observedAt += refreshMs
    const ring = {
      item_name: name,
      item_equipment_slot: '반지1',
      potential_option_1: 'STR +10%',
    }
    const equipment = {
      preset_no: preset,
      item_equipment: preset === 1 ? [ring] : [hunt],
      item_equipment_preset_1: [ring],
      item_equipment_preset_2: [hunt],
      item_equipment_preset_3: third ? [third] : [],
    }
    const replies = {
      id: { ocid: 'test' },
      'character/basic': { character_class: '아델', character_level: 280 },
      'character/stat': {
        final_stat: stats.final_stat.map((s) =>
          s.stat_name === '전투력' ? { ...s, stat_value: power } : s,
        ),
      },
      'character/item-equipment': equipment,
    }
    const events = []
    const data = await createLookup(
      async (path) => replies[path],
      () => null,
      store,
      () => observedAt,
    )('테스트', [day], (event) => events.push(event))
    assert.doesNotMatch(
      JSON.stringify([events, data]),
      /"(calculator|powers|references|estimated|estimate)"/,
    )
    // 로딩 중과 최종 응답 어디에도 사냥 원본·미착용 목록이 없어야 한다.
    assert.ok(events.every((e) => !e.preview || !('power' in e.preview)))
    assert.doesNotMatch(JSON.stringify(data), /사냥 반지|"hunt"|"roles"|"peak"/)
    return { auto: data.records[0], catalogue: data.catalogue }
  }
  // 이전 판정에서 잘못 보스로 저장한 고점이 새 판정의 실측을 막으면 안 된다.
  await store.dailyPower('test', dates[0], 'boss', {
    power: 999,
    items: [hunt],
    preset: 2,
  })
  const initial = await observe(100, 2, '미착용')
  // 월드가 빠진 응답도 관리자 목록에 남아야 한다.
  assert.equal((await store.report('테스트', 0)).total, 1)
  // 원본이 한 번도 없으면 사냥 장비를 제외하고 보스 프리셋 한 벌만 계산해 공개한다.
  assert.equal(initial.auto.calculated, true)
  assert.equal(initial.auto.bossDate, null)
  assert.equal(initial.auto.preset, 1)
  assert.equal(initial.catalogue.length, 1)
  assert.equal(initial.catalogue[0].item_name, '미착용')
  const person = (await store.report('테스트', 0)).people[0]
  assert.ok(person.estimate > 100)
  assert.equal(initial.auto.power, person.estimate)
  assert.equal(JSON.parse(person.calculator)[0].power, person.estimate)
  assert.doesNotMatch(
    JSON.stringify(initial),
    /"(calculator|powers|references|estimated)"/,
  )
  assert.equal((await store.dailyPower('test', dates[0], 'all')).power, 100)
  observedAt -= 1
  const cached = await observe(999, 1, '만료 직전')
  assert.equal(cached.auto.power, initial.auto.power)
  observedAt -= refreshMs - 1
  await observe(200, 1, '최고 반지')
  const later = await observe(300, 2, '다른 반지')
  assert.equal(later.auto.power, 200)
  assert.equal(later.auto.bossDate, dates[0])
  assert.equal((await store.priorBoss('test', dates[1])).power, 200)
  assert.equal(await store.priorBoss('test', dates[0]), null)
  assert.equal(await store.priorBoss('other', dates[1]), null)
  assert.equal(later.catalogue[later.auto.sets[0][0]].item_name, '최고 반지')
  assert.equal((await store.dailyPower('test', dates[0], 'all')).power, 300)
  assert.equal(await store.dailyPower('test', dates[1], 'all'), null)
  assert.equal(await store.dailyPower('other', dates[0], 'all'), null)
  await store.close()
  store = await openStore({ file, url: null })
  const restarted = await observe(150, 1, '낮은 반지')
  // 최신 보스 장비가 낮아져도 카드만 최신값으로 바뀌고 일일 최고는 보존된다.
  assert.equal(restarted.auto.power, 150)
  assert.equal(restarted.auto.currentBoss, true)
  assert.equal(
    restarted.catalogue[restarted.auto.sets[0][0]].item_name,
    '낮은 반지',
  )
  assert.equal((await store.dailyPower('test', dates[0], 'boss')).power, 200)
  // 다음 두 날이 사냥뿐이어도 원래 착용일과 당시 장비를 유지한다. 새 실측으로 저장하지 않는다.
  for (const day of dates.slice(1, 3)) {
    const saved = await observe(500, 2, '최고 반지', day)
    assert.equal(saved.auto.power, 200)
    assert.equal(saved.auto.bossDate, dates[0])
    assert.equal(saved.catalogue[saved.auto.sets[0][0]].item_name, '최고 반지')
    assert.equal(await store.dailyPower('test', day, 'boss'), null)
  }
  // 낮은 전투력이어도 더 최근에 보스로 착용한 세팅을 우선한다.
  await observe(160, 1, '최근 반지', dates[3])
  const recent = await observe(600, 2, '최근 반지', dates[4])
  assert.equal(recent.auto.bossDate, dates[3])
  assert.equal(recent.auto.power, 160)
  assert.equal(recent.catalogue[0].item_name, '최근 반지')
  const changed = await observe(600, 2, '변경된 보스 반지', dates[5])
  assert.equal(changed.auto.calculated, true)
  assert.equal(changed.auto.bossDate, null)
  assert.equal(changed.catalogue[0].item_name, '변경된 보스 반지')
  assert.equal(await store.dailyPower('test', dates[5], 'boss'), null)
  // 더 높은 보스 후보가 있으면 장비와 숫자 모두 그 번호에서 가져온다.
  const higher = await observe(600, 2, '일반 보스 반지', dates[6], {
    item_equipment_slot: '반지1',
    item_name: '강한 보스 반지',
    potential_option_1: '공격력 +50%',
  })
  assert.equal(higher.auto.preset, 3)
  assert.equal(higher.auto.power, 900)
  assert.equal(higher.catalogue.length, 1)
  assert.equal(higher.catalogue[0].item_name, '강한 보스 반지')
  console.log('PASS  일일 실측 최고와 보스 최고 분리, 장비 복원 및 재시작')
  assert.deepEqual(await read(cachedApi(api, store)), { 번호: 1 })
  assert.equal(requests, 1)
} finally {
  await store.close()
  await unlink(file)
}
console.log('PASS  레벨 잠재, 동시 검색 대기열, SQLite 재시작과 만료')

// 가짜 시계로 429 재시도 한 번과 이후 전체 요청의 일시 중단을 확인한다.
let time = 0,
  attempts = 0
const limited = createNexonClient('dummy', {
  clock: () => time,
  wait: async (ms) => {
    time += ms
  },
  request: async () => {
    attempts++
    return new Response(null, { status: 429 })
  },
})
await assert.rejects(limited('id', {}), (e) => e.reason === 'limit')
await assert.rejects(limited('id', {}), (e) => e.reason === 'limit')
assert.equal(attempts, 2)
assert.equal(time, 2000)
console.log('PASS  한도 초과 시 재시도와 공통 대기')

// 사냥용 전투력이 높게 추정되어도 드롭 두 줄뿐인 세팅은 자동으로 채택하지 않는다.
// 어제 보스 장비를 직접 착용한 값은 근거 날짜를 남긴 추정으로만 사용한다.
const boss = {
  item_name: '반지',
  item_equipment_slot: '반지1',
  potential_option_1: 'STR +12%',
}
const farm = {
  ...boss,
  potential_option_1: '아이템 드롭률 +20%',
  potential_option_2: '메소 획득량 +20%',
}
const today = {
  job: '아델',
  level: 280,
  date: '2026-12-24',
  preset: 2,
  power: 500000,
  powers: [310000, 500000, null],
  sets: [[1], [0], [1], []],
}
const gear = { item_equipment_preset_1: [boss], item_equipment: [farm] }
const observed = {
  job: today.job,
  level: 280,
  date: '2026-12-23',
  stats,
  worn: [boss],
}
refinePower(today, gear, [
  { ...observed, date: '2026-12-25' },
  { ...observed, date: '2026-12-17' },
  { ...observed, level: 279 },
])
assert.equal(today.powers[0], 310000)
refinePower(today, gear, [observed])
assert.deepEqual(today.powers, [420000, 500000, null])
// 1번은 사냥, 2번은 전투 잠재 우세, 3번은 예비 반지뿐이라 판정에 쓰지 않는다.
const special = { item_equipment_slot: '반지1', item_name: '리스트레인트 링' }
const spare = { ...special, item_equipment_slot: '예비 특수 반지' }
const table = [farm, boss, spare, special]
assert.deepEqual(
  classify({ preset: 1, sets: [[0], [0], [1], [2]] }, table).roles,
  ['hunt', 'boss', 'unknown'],
)
assert.equal(
  classify({ preset: 1, sets: [[3], [3], [], []] }, table).role,
  'boss',
)
assert.equal(
  classify({ preset: 1, sets: [[2], [2], [], []] }, table).role,
  'unknown',
)
// 장비 번호가 바뀌고 한 부위가 바뀌어도 이전 8부위 중 7개가 같으면 추적한다.
const past = Array.from({ length: 8 }, (_, i) => ({
  item_equipment_slot: '부위' + i,
  item_name: '장비' + i,
}))
const moved = { preset: 3, sets: [[0, 1, 2, 3, 4, 5, 6, 8], [], [], []] }
assert.equal(classify(moved, [...past, boss]).role, 'unknown')
assert.equal(classify(moved, [...past, boss], past).role, 'boss')
console.log('PASS  보스 판별과 과거 착용 근거')

// 서로 다른 번호의 보스 구성을 고르고, 현재 적용 수치와 중복되거나 조건부 효과가 섞이지 않는지 확인한다.
const hyper = (stat_increase) => [{ stat_increase }]
const ability = (ability_value) => ({ ability_info: [{ ability_value }] })
const supportData = [
  {
    union_state_stat: ['크리티컬 데미지 20% 증가'],
    union_state_stat_preset: [
      { preset_no: 1, union_state_stat: ['획득 경험치 10% 증가'] },
      {
        preset_no: 2,
        union_state_stat: [
          '크리티컬 데미지 20% 증가',
          '보스 몬스터 공격 시 데미지 40% 증가',
        ],
      },
    ],
  },
  {
    character_link_skill: [{ skill_effect: '데미지 5% 증가' }],
    character_link_skill_preset_1: [
      { skill_effect: '보스 몬스터 공격 시 데미지 15% 증가' },
      { skill_effect: '10초 동안 데미지 60% 증가' },
    ],
  },
  {
    use_preset_no: '1',
    hyper_stat_preset_1: hyper('일반 몬스터 공격 시 데미지 39% 증가'),
    hyper_stat_preset_3: hyper('보스 몬스터 공격 시 데미지 55% 증가'),
  },
  { ...ability('공격력 10 증가'), ability_preset_2: ability('공격력 20 증가') },
]
const support = chooseSupport(supportData, stats, '아델')
assert.deepEqual(support.choices, { union: 2, link: 1, hyper: 3, ability: 2 })
assert.equal(support.delta.damage, 105)
assert.equal(support.delta.crit, 0)
assert.equal(support.delta.공격력, 10)
const full = compare(
  stats,
  { ...equip, item_equipment_preset_2: [{}] },
  '아델',
  280,
  support,
)
assert.equal(full[0], 420000)
assert.equal(full[1], Math.round(420000 * 2.05 * 1.1))
assert.deepEqual(chooseSupport([], stats, '아델').choices, {})
assert.equal(combinePower(100, 160, { changed: 1 }, support.choices), 120)
assert.equal(combinePower(100, 160, { changed: 0 }, support.choices), 100)
// 과거 장비가 같더라도 사냥 프리셋이 섞였는지 확인하며 근거가 부족하면 실측을 유지한다.
assert.ok(needsReview(100, 160, { changed: 0 }, support.choices))
assert.equal(mixedSupport(support), false)
assert.ok(mixedSupport({ ...support, delta: { ...support.delta, hunt: -2 } }))
assert.equal(
  combinePower(100, 160, { changed: 0, mixed: true }, support.choices),
  160,
)
assert.equal(combinePower(100, 160, { changed: 1 }, { union: 2 }), 100)
// 오늘의 유니온을 다른 장비 조회 시점에 재사용하지 않고, 같은 시점에는 중복 호출을 합친다.
{
  const memory = await openStore({ file: ':memory:', url: null })
  try {
    let calls = 0
    const fetchPreset = cachedApi(async () => ({ version: ++calls }), memory)
    for (const path of paths) {
      const read = (stamp) => fetchPreset(path, { ocid: 'mock' }, stamp)
      const [a, b] = await Promise.all([read(1), read(1)])
      assert.deepEqual(a, b)
      assert.deepEqual(await read(1), a)
      assert.notDeepEqual(await read(2), a)
    }
    assert.equal(calls, 8)
  } finally {
    await memory.close()
  }
}
console.log('PASS  네 프리셋 독립 선택, 상시 효과 차감, 보정과 캐시 분리')

// 실제 검색 흐름에서 네 가지 보조 프리셋이 모두 카드와 같은 날짜를 사용하고,
// 사냥 원본 대신 선택한 보스 장비의 계산값만 공개되는지 검사한다.
{
  const seen = []
  const replies = {
    id: { ocid: 'mock' },
    'character/basic': { character_class: '아델', character_level: 280 },
    'character/stat': stats,
    'character/item-equipment': {
      preset_no: 1,
      item_equipment: [farm],
      item_equipment_preset_2: [boss],
    },
  }
  const lookup = createLookup(
    async (path, params) => {
      const i = paths.indexOf(path)
      if (i < 0) return replies[path] ?? null
      seen.push(params.date)
      return supportData[i]
    },
    () => null,
  )
  const result = await lookup('테스트', dates.slice(0, 2))
  assert.deepEqual(seen, [
    ...Array(4).fill(dates[0]),
    ...Array(4).fill(undefined),
  ])
  for (const card of result.records) {
    assert.equal(card.preset, 2)
    assert.deepEqual(card.support, support.choices)
    assert.ok(card.attributes.STR > 0)
    assert.ok(!('전투력' in card.attributes))
    assert.equal(
      card.power,
      compare(
        stats,
        replies['character/item-equipment'],
        '아델',
        280,
        support,
      )[1],
    )
    assert.equal(card.calculated, true)
  }
}

// 상세 탭은 요청할 때만 API를 호출하고, 사냥 실착이나 만료된 조회 번호를 거른다.
{
  const day = '2025-03-02'
  let time = 0
  const calls = []
  const api = async (path, params) => {
    calls.push(path)
    assert.equal(params.date, day)
    if (path === 'character/stat')
      return { final_stat: [{ stat_name: '전투력', stat_value: '99' }] }
    if (path === 'character/ability')
      return {
        ability_info: [{ ability_value: '사냥' }],
        ability_preset_2: { ability_info: [{ ability_value: '보스' }] },
      }
    if (path === 'character/hexamatrix')
      return {
        character_hexa_core_equipment: [
          { hexa_core_name: '테스트', hexa_core_level: 1 },
        ],
      }
    return {}
  }
  const service = createSpecs(api, () => time)
  const id = service.register(
    'test',
    { date: '2025-03-03', bossDate: day, power: 100, live: true },
    [],
    0,
  )
  assert.equal(calls.length, 0)
  await assert.rejects(service.get(id, 'bad'), (e) => e.reason === 'input')
  assert.match((await service.get(id, 'sets')).notice, /일치하지/)
  assert.equal(calls.length, 2)
  assert.deepEqual((await service.get(id, 'growth')).groups[0].values, [
    '테스트 · Lv. 1',
  ])
  const estimate = service.register(
    'test',
    { date: day, support: { ability: 2 } },
    [],
    0,
  )
  assert.deepEqual((await service.get(estimate, 'buff')).groups, [
    { title: '어빌리티 · 2번', values: ['보스'] },
  ])
  time = 1800000
  await assert.rejects(service.get(id, 'growth'), (e) => e.reason === 'missing')
  const attributes = measuredStats({
    final_stat: [
      { stat_name: 'STR', stat_value: '1,234' },
      { stat_name: 'HP', stat_value: '0' },
      { stat_name: 'DEX', stat_value: null },
      { stat_name: '전투력', stat_value: '99' },
    ],
  })
  assert.deepEqual(attributes, { STR: 1234, HP: 0 })
  console.log('PASS  스탯 결측치·기준일·보스 상세 조회·조회 번호 만료')
}
