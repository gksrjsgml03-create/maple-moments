import { PNG } from 'pngjs'
import { createHash } from 'node:crypto'

// 넥슨은 가끔 오류 아이콘을 정상 PNG(HTTP 200)로 반환한다.
// 아델의 12/14 응답으로 확인한 아이콘만 거른다. 작은 캐릭터를 크기로 판별하지 않는다.
const broken =
  '16786a52fd1da495eef223378341aec945a2358fec6bad546de37d35c94bbb87'
const cache = new Map()

// 클라이언트가 임의 주소를 요청하지 못하도록 서버가 조회한 캐릭터만 등록한다.
export function registerAvatar(address) {
  if (!address) return null
  // 한 날짜의 잘못된 이미지 주소가 전체 검색을 중단시키지 않게 한다.
  if (!URL.canParse(address)) return null
  const url = new URL(address)
  if (
    url.origin !== 'https://open.api.nexon.com' ||
    !url.pathname.startsWith('/static/maplestory/character/look/')
  )
    return null
  const id = createHash('sha256').update(address).digest('hex')
  // 재등록 시 만료 시간을 갱신한다. 오래된 같은 외형이 등록 직후 삭제되는 상황을 방지한다.
  const entry = cache.get(id) || { url }
  entry.until = Date.now() + 1800000
  cache.delete(id)
  cache.set(id, entry)
  for (const [k, v] of cache)
    if (v.until < Date.now() || cache.size > 1500) cache.delete(k)
  return '/portrait/' + id
}

async function load(url) {
  // 같은 날짜의 외형 경로를 유지한다. 일부 무기 동작(wmotion)은 오류 PNG를
  // 반환하므로 먼저 동작만 해제하고, 마지막으로 서 있는 자세를 지정한다.
  for (const action of [null, 'default-motion', 'A00']) {
    try {
      const source = new URL(url)
      if (action) source.searchParams.delete('wmotion')
      if (action === 'A00') source.searchParams.set('action', action)
      const response = await fetch(source, {
        // 넥슨의 정적 이미지 서버가 CDN으로 이동시키는 경우도 허용한다.
        redirect: 'follow',
        signal: AbortSignal.timeout(4500),
      })
      if (!response.ok) continue
      const bytes = Buffer.from(await response.arrayBuffer())
      if (createHash('sha256').update(bytes).digest('hex') === broken) continue
      const { data, width, height } = PNG.sync.read(bytes)
      // RGBA의 네 번째 값이 투명도다. 실제 픽셀의 경계만 구하고 원본 PNG는 그대로 보낸다.
      let left = width,
        right = -1,
        top = height,
        bottom = -1
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
          if (data[(y * width + x) * 4 + 3] < 25) continue
          left = Math.min(x, left)
          right = Math.max(x, right)
          top = Math.min(y, top)
          bottom = Math.max(y, bottom)
        }
      if (right >= left)
        return {
          src: 'data:image/png;base64,' + bytes.toString('base64'),
          bounds: [left, top, right - left + 1, bottom - top + 1],
          action,
        }
    } catch {
      /* 네트워크 오류나 잘못된 PNG도 같은 재시도 경로를 사용한다. */
    }
  }
  return null
}

// 여러 날짜의 코디가 같을 때 진행 중인 요청까지 공유한다.
export async function portrait(id) {
  const entry = cache.get(id)
  if (!entry || entry.until < Date.now()) return null
  entry.pending ??= load(entry.url)
  const result = await entry.pending
  if (!result) entry.pending = null
  return result
}
