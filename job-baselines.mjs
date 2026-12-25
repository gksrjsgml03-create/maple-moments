// 넥슨 실측만으로 만드는 직업별 비교 기준. 380 환산의 정답이나 훈련 자료와 분리한다.
// 동직업 표본 중앙값을 100으로 삼는다. 예를 들어 120은 그 표본 중앙값보다 20% 높다는 뜻이다.
import { readFile, writeFile, rename } from 'node:fs/promises'

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const i = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[i] : (sorted[i - 1] + sorted[i]) / 2
}

// 코어 정규화 값을 레벨로 되돌린다. 직업마다 공용 코어 선택이 달라 직업 전용 세 종류만 합한다.
// 합계는 강화 진행량이며 실제 데미지 배율이나 기여도로 해석하지 않는다.
export function classLevels(cores) {
  if (!cores) return null
  let sum = 0,
    found = false
  for (const [key, value] of Object.entries(cores)) {
    if (!/^(스킬|마스터리|강화) 코어\//.test(key)) continue
    if (!Number.isFinite(value) || value < 0 || value > 1) return null
    found = true
    sum += Math.round(value * 30)
  }
  return found ? sum : null
}

// 같은 캐릭터는 한 번만 센다. 열 명부터 참고값을 표시하며 표본 수와 기준일을 항상 함께 보여준다.
export function summarize({ date, rows }) {
  const groups = new Map(),
    seen = new Set()
  for (const { job, key, power, cores } of rows) {
    const levels = classLevels(cores)
    if (
      !job ||
      !key ||
      seen.has(key) ||
      !Number.isSafeInteger(power) ||
      power <= 0 ||
      !(levels > 0)
    )
      continue
    seen.add(key)
    if (!groups.has(job)) groups.set(job, [])
    groups.get(job).push({ power, levels })
  }
  return [...groups]
    .filter(([, values]) => values.length >= 10)
    .map(([job, values]) => ({
      date,
      job,
      count: values.length,
      power: median(values.map((v) => v.power)),
      levels: median(values.map((v) => v.levels)),
    }))
}

// 서버에는 표본의 상세 정보가 아닌 집계값만 전달한다. 재수집 도중에는 이전 집계를 유지한다.
export async function publishBaselines(state) {
  const groups = summarize(state)
  const file = '.cache/job-baselines.json'
  const previous = await readFile(file, 'utf8')
    .then(JSON.parse)
    .catch((e) => {
      if (e.code === 'ENOENT') return []
      throw e
    })
  const active = new Map(previous.map((g) => [g.job, g]))
  for (const g of groups) {
    const old = active.get(g.job)
    if (
      !old ||
      old.date < g.date ||
      (old.date === g.date && old.count <= g.count)
    )
      active.set(g.job, g)
  }
  await writeFile(file + '.tmp', JSON.stringify([...active.values()]))
  await rename(file + '.tmp', file)
  return groups
}

export function jobComparison(base, power, cores) {
  if (!base || !(power > 0) || !(base.power > 0) || !(base.levels > 0))
    return null
  const levels = classLevels(cores)
  return {
    date: base.date,
    count: base.count,
    medianPower: base.power,
    medianLevels: base.levels,
    levels,
    powerIndex: Math.round((1000 * power) / base.power) / 10,
    coreIndex:
      levels == null ? null : Math.round((1000 * levels) / base.levels) / 10,
  }
}

// 개발 키의 기본 일일 한도를 적용한다. 잘못된 설정은 무제한 실행으로 이어지지 않게 한다.
// 하루 집계의 30%는 일반 검색에 남기고, 프로세스 하나의 최대 호출량도 따로 제한한다.
export function canCollect(used, calls, env = process.env) {
  const limit = Number(env.NEXON_DAILY_LIMIT || 1000)
  const budget = Number(env.SAMPLE_BUDGET || 600)
  return (
    [limit, budget, used, calls].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) &&
    calls < budget &&
    used < Math.floor(limit * 0.7)
  )
}
