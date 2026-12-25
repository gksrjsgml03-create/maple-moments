import { publishBaselines, canCollect } from './job-baselines.mjs'
// 수동 실행 전용. 넥슨 종합 랭킹의 여러 구간에서 직업별 보스 실착과 HEXA 강화 분포를 조사한다.
// 외부 서비스의 환산 정답은 수집하지 않는다. 닉네임과 원본 식별자를 결과 파일이나 로그에 남기지 않는다.
import { createHash } from 'node:crypto'
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises'
import { openStore, cachedApi } from './storage.mjs'
import { createNexonClient } from './nexon.mjs'
import { classifyEquipment } from './loadout.mjs'
import { readPower } from './power.mjs'
import { coreFeatures } from './conversion.mjs'
import { recordDates } from './history.mjs'

const jobs = [
  '전사-팔라딘',
  '아델-전체 전직',
  '렌-전체 전직',
  '도적-나이트로드',
  '마법사-비숍',
  '레지스탕스-제논',
  '레지스탕스-데몬어벤져',
]
const date =
  process.argv.slice(2).find((x) => !x.startsWith('--')) ||
  recordDates(false).at(-2)
if (
  !/^\d{4}-\d\d-\d\d$/.test(date) ||
  (!process.argv.includes('--offline') && !process.env.NEXON_API_KEY)
)
  throw Error('날짜와 API 설정을 확인하세요.')
await mkdir('.cache', { recursive: true })
const path = '.cache/observations-' + date + '.json'
const state = await readFile(path, 'utf8')
  .then(JSON.parse)
  .catch((e) => {
    if (e.code === 'ENOENT') return { date, rows: [], checked: [] }
    throw e
  })
const checked = new Set(state.checked)
// --offline 옵션은 저장된 표본에서 집계 파일을 재구성한다. 한도 소진 뒤에는 API나 DB에 접근하지 않는다.
if (process.argv.includes('--offline')) {
  console.table(await publishBaselines(state))
  process.exit(0)
}
const store = await openStore()
let calls = 0
// DB 캐시 적중은 호출량에 넣지 않는다. 검색 사용분을 남겨 두고, 한도·장애 시 저장된 위치에서 멈춘다.
const client = createNexonClient(process.env.NEXON_API_KEY, {
  request: async (...args) => {
    const used = await store.apiCount()
    if (!canCollect(used, calls))
      throw Error(
        '검색용 호출량을 남기고 중단했습니다. 같은 날짜로 다시 실행하면 이어집니다.',
      )
    calls++
    await store.count('api')
    return fetch(...args)
  },
})
const api = cachedApi(client, store)
const digest = (text) => createHash('sha256').update(text).digest('hex')
async function save() {
  state.checked = [...checked]
  await writeFile(path + '.tmp', JSON.stringify(state))
  await rename(path + '.tmp', path)
}
// 랭킹 캐릭터와 동일 직업의 실착만 허용한다. 순위 API 필터가 잘못되면 응답 직업으로 다시 거른다.
async function observe(r, job) {
  const id = await api('id', { character_name: r.character_name })
  if (!id?.ocid) return null
  const key = digest(id.ocid)
  if (state.rows.some((x) => x.key === key)) return null
  const p = { ocid: id.ocid, date }
  const gear = await api('character/item-equipment', p)
  if (classifyEquipment(gear).role !== 'boss') return null
  const stats = await api('character/stat', p),
    power = readPower(stats)
  if (!(power > 0) || stats.character_class !== job) return null
  const cores = coreFeatures(await api('character/hexamatrix', p))
  if (!cores) return null
  return { key, job, power, cores, level: r.character_level }
}
try {
  for (const category of jobs) {
    const [main, sub] = category.split('-'),
      job = sub === '전체 전직' ? main : sub
    const target = job === '팔라딘' ? 40 : 20
    const count = () => state.rows.filter((x) => x.job === job).length
    if (count() >= target) continue
    // 교대로 순위 구간을 바꿔 한 구간에 쏠리지 않도록 한다. 순위는 레벨 기반이라 전체 이용자 무작위 표본은 아니다.
    const pages = []
    for (const page of [1, 3, 10, 25, 50]) {
      const result = await api('ranking/overall', {
        date,
        class: category,
        world_type: 0,
        page,
      })
      const rows = (result?.ranking ?? []).filter(
        (r) =>
          (r.sub_class_name || r.class_name) === job &&
          r.character_level >= 260,
      )
      if (rows.length) pages.push(rows)
    }
    if (!pages.length) throw Error(job + ' 랭킹 없음')
    for (let i = 0; i < 100 && count() < target; i++) {
      for (const rows of pages) {
        const r = rows[(i * 37 + 8) % rows.length]
        const token = digest(job + '/' + r.character_name)
        if (checked.has(token)) continue
        const row = await observe(r, job)
        checked.add(token)
        if (row) state.rows.push(row)
        await save()
        if (count() >= target) break
      }
      if (i % 4 === 0) console.log(job, count(), '누적 호출', calls)
      if (i === 7 && !count()) throw Error(job + ' 표본 필드 확인 필요')
    }
    console.log(job, count(), '명 · 누적 호출', calls)
  }
} catch (error) {
  console.warn(
    error.reason === 'limit'
      ? '넥슨 한도 초과 · 다음 실행에서 이어집니다.'
      : error.message,
  )
  process.exitCode = 1
} finally {
  try {
    await publishBaselines(state)
  } finally {
    await store.close()
  }
}
