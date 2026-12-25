// 검색 요청 한도와 캐릭터 데이터의 유효시간은 별개다.
// 연결 환경에서 고른 IP 또는 전체 서버 키로 요청을 제한한다.
import { createHash } from 'node:crypto'
import { ServiceError } from './service-error.mjs'
import { readPower } from './power.mjs'

// 각 구간의 끝에서 요청이 몰리지 않도록 최근 요청 시각만 보관한다.
// 한도 조절은 아래 [밀리초, 허용 횟수] 두 쌍을 수정한다.
const defaultWindows = [
  [60000, 10],
  [600000, 30],
]
export function createLimiter(clock = Date.now, windows = defaultWindows) {
  const clients = new Map()
  const horizon = windows.at(-1)[0]
  let sweep = 0
  return (address) => {
    const now = clock()
    if (now >= sweep) {
      for (const [ip, times] of clients)
        if (times.at(-1) <= now - horizon) clients.delete(ip)
      sweep = now + 60000
    }
    // 메모리가 한없이 증가하지 않게 제한한다. 차단된 요청은 대기 시간을 연장하지 않는다.
    if (!clients.has(address) && clients.size >= 10000) return 60
    const times = (clients.get(address) || []).filter((t) => t > now - horizon)
    let wait = 0
    for (const [span, max] of windows) {
      if (times.length >= max)
        wait = Math.max(wait, times.at(-max) + span - now)
    }
    if (wait > 0) return Math.ceil(wait / 1000)
    times.push(now)
    clients.set(address, times)
    return 0
  }
}

// 5분은 조회가 끝난 시점부터 센다. 조회할 때마다 연장하지 않는다.
// 오늘의 기본 정보·전투력·장비·안드로이드를 한 묶음으로 공유해 만료 시점 차이를 없앤다.
export const refreshMs = 5 * 60 * 1000
// 서로 다른 API에서 공통으로 제공한 항목만 검증한다. 직업 변경·레벨업 도중 서로 다른
// 응답이 섞인 경우 잘못된 전투력과 장비를 한 세트로 5분간 저장하지 않는다.
export function validateSnapshot([basic, stats, equipment]) {
  const inconsistent = [stats, equipment].some(
    (part) =>
      (basic?.character_class &&
        part?.character_class &&
        part.character_class !== basic.character_class) ||
      (basic?.character_level &&
        part?.character_level &&
        Number(part.character_level) !== Number(basic.character_level)),
  )
  if (
    inconsistent ||
    (basic?.character_exp_rate != null &&
      !(
        Number(basic.character_exp_rate) >= 0 &&
        Number(basic.character_exp_rate) <= 100
      ))
  )
    throw new ServiceError(
      'upstream',
      '넥슨의 최신 캐릭터 정보가 서로 달라요. 잠시 후 다시 검색해 주세요.',
    )
}

export function createLiveCache(store, clock = Date.now) {
  const pending = new Map(),
    recent = new Map()
  const warn = () => console.warn('오늘 기록 캐시 DB 접근 실패 · 메모리 사용')
  return function snapshot(ocid, date, load) {
    const key = createHash('sha256')
      .update(JSON.stringify(['today-v2', ocid, date]))
      .digest('hex')
    if (pending.has(key)) return pending.get(key)
    const task = (async () => {
      const local = recent.get(key)
      if (local?.refreshAt > clock()) return local
      const saved = await store?.get?.(key).catch(warn)
      if (saved?.refreshAt > clock()) return saved
      const day = await load()
      validateSnapshot(day)
      const [basic, stats, equipment] = day
      // 핵심 세 응답이 누락되면 갱신을 잠그지 않는다. 빈 장비 배열은 정상적인 미착용이다.
      if (!basic?.character_level || readPower(stats) == null || !equipment)
        return { day }
      const fetchedAt = clock()
      const result = { day, fetchedAt, refreshAt: fetchedAt + refreshMs }
      if (recent.size >= 64) recent.delete(recent.keys().next().value)
      recent.set(key, result)
      await store?.put?.(key, result, refreshMs).catch(warn)
      return result
    })().finally(() => pending.delete(key))
    pending.set(key, task)
    return task
  }
}
