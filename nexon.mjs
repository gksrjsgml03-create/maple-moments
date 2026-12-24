// 모든 검색과 재시도가 같은 출발 순서를 공유한다. 이벤트 루프가 늦어져도
// 미리 예약된 요청이 한꺼번에 출발하지 않도록 직전 실제 출발 시각을 기준으로 삼는다.
import { ServiceError } from './service-error.mjs'
import { setTimeout as sleep } from 'node:timers/promises'
export function createNexonClient(
  key,
  { request = fetch, wait = sleep, clock = Date.now } = {},
) {
  let next = 0,
    paused = 0,
    block = 0,
    tail = Promise.resolve()
  const limit = () =>
    new ServiceError(
      'limit',
      '넥슨 조회 한도에 도달했어요. 잠시 후 다시 검색해 주세요.',
    )
  function turn() {
    const ticket = tail.then(async () => {
      while (true) {
        const now = clock()
        if (now < block) throw limit()
        const delay = Math.max(next, paused) - now
        if (delay <= 0) break
        await wait(delay)
      }
      next = clock() + 260
    })
    tail = ticket.catch(() => {})
    return ticket
  }
  return async function api(path, params) {
    const url =
      'https://open.api.nexon.com/maplestory/v1/' +
      path +
      '?' +
      new URLSearchParams(params)
    for (let attempt = 0; attempt < 2; attempt++) {
      await turn()
      const res = await request(url, {
        headers: { 'x-nxopen-api-key': key },
        signal: AbortSignal.timeout(9000),
      })
      if (res.status === 400 || res.status === 404) return null
      if (res.ok) return res.json()
      if (res.status === 429) {
        // Retry-After는 초 또는 날짜다. 긴 대기 지시나 반복된 429는 즉시 사용자에게 알린다.
        const value = res.headers.get('retry-after')
        const delay = Number.isFinite(Number(value))
          ? Number(value) * 1000
          : Date.parse(value) - clock()
        paused = Math.max(paused, clock() + Math.max(2000, delay || 0))
        if (attempt === 0 && paused - clock() <= 5000) continue
        block = Math.max(paused, clock() + 60000)
        throw limit()
      }
      throw new ServiceError(
        'upstream',
        res.status === 403 || res.status === 401
          ? '서버의 API 키를 확인해 주세요.'
          : '넥슨에서 기록을 가져오지 못했어요.',
      )
    }
  }
}
