// 로컬 서버와 Render에서 공통으로 쓰는 배포 설정. 비밀값은 메시지나 응답에 포함하지 않는다.
import { isIP } from 'node:net'

export function hosting(env, phone = false) {
  const cloud = env.RENDER === 'true'
  const port = Number(env.PORT ?? (cloud ? 10000 : 3210))
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw Error('PORT를 확인하세요.')
  if (cloud && phone)
    throw Error('배포 서버에서는 휴대폰 테스트 모드를 사용할 수 없습니다.')
  // 첫 배포 때는 넥슨 서비스 키 신청에 쓸 공개 주소가 먼저 필요하다.
  // 설정이 덜 된 동안은 검색을 막고 소개 화면만 제공한다.
  const preview = cloud && !env.NEXON_API_KEY?.trim()
  if (cloud && !preview) {
    if (!env.DATABASE_URL || env.CACHE_MODE === 'memory')
      throw Error('공개 검색에는 운영용 PostgreSQL 연결이 필요합니다.')
    const db = URL.parse(env.DATABASE_URL)
    if (
      !db ||
      !['postgresql:', 'postgres:'].includes(db.protocol) ||
      ['127.0.0.1', 'localhost', '[::1]'].includes(db.hostname) ||
      !['require', 'verify-full'].includes(db.searchParams.get('sslmode')) ||
      db.searchParams.has('uselibpqcompat')
    )
      throw Error('운영 DB의 주소와 SSL 설정을 확인하세요.')
  }
  return { cloud, preview, port }
}

// 직접 연결에서는 사용자가 전달한 IP 헤더를 무시한다. Render에서만 단일 IP 형식의
// 프록시 정보를 보조 식별자로 쓰며 별도의 서버 전체 요청 상한도 함께 적용한다.
export function visitor(req, cloud) {
  const address = req.headers['cf-connecting-ip']
  return cloud && typeof address === 'string' && isIP(address)
    ? address
    : req.socket.remoteAddress
}

// 공개 주소 발급 단계에 검색창이 작동하는 것처럼 보이지 않게 안내한다.
// 실제 폼은 기존 스크립트에서 참조하므로 DOM에 그대로 둔다.
export function previewPage(html) {
  return html.replace(
    '<form>',
    `<div class="launchNote" role="status">
 <b>캐릭터 검색 준비 중</b>
 <span>곧 닉네임으로 레벨과 보스 전투력, 장비 변화를 확인할 수 있어요.</span>
 <small>Data based on NEXON Open API</small>
 </div><form hidden>`,
  )
}
