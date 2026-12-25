// 운영 사이트 전용 관리자 로그인. 공개 가입이나 비밀번호 재설정 경로는 제공하지 않는다.
// 이 PC에서 생성한 256비트 난수의 검증값만 Render에 두고 원문은 기록하지 않는다.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createLimiter } from './search-policy.mjs'

const origin = 'https://maple-moments.onrender.com'
const cookie = '__Host-moments'
const lifetime = 30 * 60000 // 로그인 후 최대 30분. 서버 교체·재시작 시에도 세션이 만료된다.
const assets = new Map([
  ['/admin', ['admin.html', 'text/html']],
  ['/admin/', ['admin.html', 'text/html']],
  ['/admin/admin.js', ['admin.js', 'text/javascript']],
  ['/admin/admin.css', ['admin.css', 'text/css']],
])

// 관리자 경로에서만 공통 화면을 서비스한다. 인증 전에는 빈 화면 틀만 내려간다.
async function asset(res, path) {
  const [file, mime] = assets.get(path)
  let data = await readFile(new URL('./' + file, import.meta.url), 'utf8')
  if (file === 'admin.html')
    data = data
      .replaceAll('="/admin.', '="/admin/admin.')
      .replace('PC 전용 관리자', '운영 관리자')
      .replace(
        '관리자 터미널에 표시된 이번 실행의 접속 키를 입력하세요.',
        '관리자 전용 비밀번호로 로그인하세요. 로그인은 30분간 유지됩니다.',
      )
      .replaceAll('접속 키', '관리자 비밀번호')
      .replace('autocomplete="off"', 'autocomplete="current-password"')
      .replace('잠그기', '로그아웃')
  res.writeHead(200, { 'Content-Type': mime + '; charset=utf-8' }).end(data)
}

// 주소·쿼리에는 비밀값과 검색어를 남기지 않는다. 폼 본문은 최대 1 KiB까지 읽는다.
async function fields(req) {
  let body = ''
  for await (const chunk of req) {
    body += chunk
    if (body.length > 1024) return null
  }
  return new URLSearchParams(body)
}

export function webAdmin(store, digest, clock = Date.now) {
  // 설정이 비어 있거나 운영 DB가 없으면 로그인 경로 자체를 비활성화한다.
  if (!store || !/^[a-f0-9]{64}$/.test(digest ?? '')) return null
  const expected = Buffer.from(digest, 'hex')
  const sessions = new Map()
  const attempts = createLimiter(clock, [[5 * 60000, 8]])
  const requests = createLimiter(clock, [[60000, 60]])
  return async function handle(req, res, path, address) {
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('X-Robots-Tag', 'noindex, nofollow')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    )
    if (req.method === 'GET' && assets.has(path)) return asset(res, path)
    if (
      req.method !== 'POST' ||
      !['/admin/login', '/admin/report', '/admin/logout'].includes(path)
    )
      return res.writeHead(404).end()
    // 브라우저가 보낸 출처와 전용 헤더를 모두 확인해 타 사이트의 폼 요청을 막는다.
    if (req.headers.origin !== origin || req.headers['x-moments-admin'] !== '1')
      return res.writeHead(403).end()
    const now = clock()
    for (const [key, expiry] of sessions)
      if (expiry <= now) sessions.delete(key)
    const id = req.headers.cookie
      ?.split(/;\s*/)
      .find((v) => v.startsWith(cookie + '='))
      ?.slice(cookie.length + 1)
    // 쿠키는 HTTPS에서만 전송하며 스크립트와 다른 호스트에는 노출하지 않는다.
    const setCookie = (value, seconds) =>
      res.setHeader(
        'Set-Cookie',
        cookie +
          '=' +
          value +
          '; Path=/; Max-Age=' +
          seconds +
          '; HttpOnly; Secure; SameSite=Strict',
      )
    if (path === '/admin/logout') {
      sessions.delete(id)
      setCookie('', 0)
      return res.writeHead(204).end()
    }
    if (path === '/admin/login') {
      const wait = attempts(address)
      if (wait) return res.writeHead(429, { 'Retry-After': String(wait) }).end()
      const input = (await fields(req))?.get('password') ?? ''
      // 고정 길이의 무작위 접근 키 전용이다. 사용자가 고른 짧은 암호는 허용하지 않는다.
      const check = createHash('sha256').update(input).digest()
      if (
        !timingSafeEqual(check, expected) ||
        !/^[-_a-zA-Z0-9]{43}$/.test(input)
      )
        return res.writeHead(401).end()
      sessions.delete(id)
      if (sessions.size >= 8) sessions.delete(sessions.keys().next().value)
      const fresh = randomBytes(32).toString('base64url')
      sessions.set(fresh, now + lifetime)
      setCookie(fresh, lifetime / 1000)
      return res.writeHead(204).end()
    }
    if (!sessions.has(id)) return res.writeHead(401).end()
    if (requests(id)) return res.writeHead(429).end()
    const q = await fields(req)
    if (!q) return res.writeHead(413).end()
    const filter = q.get('name') || '',
      offset = Number(q.get('offset')),
      key = q.get('key') || ''
    if (
      !/^[가-힣a-zA-Z0-9]{0,12}$/.test(filter) ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset > 2147483647 ||
      !/^([a-f0-9]{64})?$/.test(key)
    )
      return res.writeHead(400).end()
    // 기존 읽기 전용 집계만 노출한다. 세션 만료·로그아웃과 동시에 진행된 요청도 다시 검사한다.
    const data = await store.report(filter, offset, key)
    const remaining = (sessions.get(id) ?? 0) - clock()
    if (remaining <= 0) return res.writeHead(401).end()
    const limit = Number(process.env.PRODUCTION_DAILY_LIMIT)
    return res
      .writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      .end(
        JSON.stringify({
          ...data,
          production: true,
          remaining,
          limit: Number.isSafeInteger(limit) && limit > 0 ? limit : null,
        }),
      )
  }
}
