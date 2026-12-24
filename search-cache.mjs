// 검색 단위의 짧은 메모리 캐시. 날짜별 DB 캐시와 달리 완성된 화면 결과를 재사용한다.
import { ServiceError } from './service-error.mjs'
export function cacheSearch(
  lookup,
  {
    maxActive = 2,
    maxWaiting = 6,
    capacity = 60,
    ttl = 900000,
    clock = Date.now,
  } = {},
) {
  const entries = new Map(),
    queue = []
  let active = 0
  // 먼저 들어온 검색부터 시작한다. 넥슨 호출 간격은 모든 작업이 공유하는 nexon.mjs에서 보장한다.
  function pump() {
    while (active < maxActive && queue.length) {
      const job = queue.shift()
      active++
      job().finally(() => {
        active--
        pump()
      })
    }
  }
  return async function search(name, dates, listener) {
    const key = JSON.stringify([name, ...dates])
    const now = clock()
    for (const [id, item] of entries) if (item.until <= now) entries.delete(id)
    let item = entries.get(key)
    if (!item) {
      if (active >= maxActive && queue.length >= maxWaiting)
        throw new ServiceError(
          'busy',
          '조회가 몰리고 있어요. 잠시 후 다시 시도해 주세요.',
        )
      if (entries.size >= capacity) {
        const oldest = [...entries].find(([, e]) => e.until !== Infinity)
        if (oldest) entries.delete(oldest[0])
      }
      item = { until: Infinity, listeners: new Set() }
      entries.set(key, item)
      // 중간 결과는 요청을 공유하는 모든 사용자에게 전달한다. 오류는 저장하지 않는다.
      const publish = (event) => {
        item.latest = event
        for (const notify of item.listeners) notify(event)
      }
      item.data = new Promise((resolve, reject) => {
        if (active >= maxActive) item.latest = { waiting: queue.length + 1 }
        queue.push(async () => {
          try {
            const data = await lookup(name, dates, publish)
            if (data?.partial) entries.delete(key)
            else item.until = clock() + ttl
            resolve(data)
          } catch (error) {
            entries.delete(key)
            reject(error)
          } finally {
            item.latest = null
            item.listeners.clear()
          }
        })
      })
    }
    if (listener && item.until === Infinity) {
      if (item.latest) listener(item.latest)
      item.listeners.add(listener)
    }
    pump()
    return item.data
  }
}
