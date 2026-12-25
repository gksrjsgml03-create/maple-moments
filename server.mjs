// HTTP 진입점. 로컬 설정과 공개 파일, 검색 서비스 연결만 담당한다.
import { webAdmin } from './web-admin.mjs'
import { ownerReader, reportPath } from './owner-report.mjs'
import { hosting, visitor, previewPage } from './hosting.mjs'
import { createNexonClient } from './nexon.mjs'
import { createSpecs } from './spec.mjs'
import { createLookup, recordDates } from './history.mjs'
import { cacheSearch } from './search-cache.mjs'
import { createLimiter } from './search-policy.mjs'
import { phoneAddress, createPhoneGate } from './phone.mjs'
import { registerAvatar, portrait } from './portrait.mjs'
import http from 'node:http'
import { readFile } from 'node:fs/promises'
import { ServiceError } from './service-error.mjs'
import { cachedApi, openStore } from './storage.mjs'
// 입력 오류와 외부 서비스 장애를 구분해야 추후 운영 로그에서 원인을 찾을 수 있다.
const statuses = {
  input: 400,
  missing: 404,
  busy: 503,
  limit: 429,
  upstream: 502,
  config: 503,
}
const phoneMode = process.argv.includes('--phone')
const { cloud, preview, port: configuredPort } = hosting(process.env, phoneMode)
const key = process.env.NEXON_API_KEY?.trim()

// 로컬은 메모리로 복구한다. 공개 검색은 DB가 연결되어야 시작하고, 소개 화면은 DB가 필요 없다.
let store
if (!preview && process.env.CACHE_MODE !== 'memory') {
  try {
    store = await openStore()
    console.log(
      '날짜별 캐시',
      process.env.DATABASE_URL ? 'PostgreSQL' : 'SQLite',
    )
  } catch {
    if (cloud)
      throw Error('운영 DB 연결 실패 · DATABASE_URL과 접속 권한을 확인하세요.')
    console.warn('DB 캐시 연결 실패 · 메모리 캐시만 사용합니다.')
  }
}
// 캐시 적중은 제외하고 넥슨으로 나가는 실제 요청 시도만 집계한다.
const client = createNexonClient(key, {
  request: async (...args) => {
    await store?.count('api')
    return fetch(...args)
  },
})
// 로컬에서 검증한 직업별 계수만 읽는다. 보정 파일이 없는 새 설치에서도 검색은 가능하다.
let models = new Map()
try {
  const saved = JSON.parse(
    await readFile(
      new URL('./.cache/conversion.json', import.meta.url),
      'utf8',
    ),
  )
  models = new Map(saved.map((m) => [m.job, m]))
} catch (error) {
  if (error.code !== 'ENOENT')
    console.warn('환산 모델을 읽지 못했어요. 보정 자료를 확인해 주세요.')
}
// 직업별 비교는 넥슨 실측 집계만 사용한다. 개인 식별자와 개별 표본 파일은 읽지 않는다.
let baselines = new Map()
try {
  const saved = JSON.parse(
    await readFile(
      new URL('./.cache/job-baselines.json', import.meta.url),
      'utf8',
    ),
  )
  baselines = new Map(saved.map((g) => [g.job, g]))
} catch (error) {
  if (error.code !== 'ENOENT') console.warn('직업별 비교 자료를 읽지 못했어요.')
}
const retryAfter = createLimiter()
// 프록시 식별자가 바뀌어도 전체 요청 상한을 둔다. 단일 무료 서버의 메모리를 보호한다.
const overallLimit = createLimiter(Date.now, [
  [60000, 120],
  [600000, 600],
])
const api = cachedApi(client, store),
  specs = createSpecs(api, Date.now, models, baselines),
  conversionLimit = createLimiter(),
  specLimit = createLimiter()
const search = cacheSearch(
  createLookup(api, registerAvatar, store, Date.now, specs.register),
  // 완성된 화면은 재사용하지 않는다. 캐릭터별 오늘 원본만 5분간 공유한다.
  { ttl: 0 },
)
const files = {
  '/conversion.js': 'conversion.js',
  '/spec.js': 'spec.js',
  '/spec.css': 'spec.css',
  '/mobile.css': 'mobile.css',
  '/search.js': 'search.js',
  '/cards.js': 'cards.js',
  '/scene.js': 'scene.js',
  '/sound.js': 'sound.js',
  '/gear.js': 'gear.js',
  '/gear.css': 'gear.css',
  '/': 'index.html',
  '/app.js': 'app.js',
  '/style.css': 'style.css',
  '/sky.png': 'sky.png',
  '/Galmuri11-Bold.woff2': 'Galmuri11-Bold.woff2',
  '/LICENSE.txt': 'LICENSE.txt',
  '/leaf.svg': 'leaf.svg',
}
// 일반 공개 파일과 분리된 서명 검증 전용 경로다. 인증 실패 시 보고서 존재도 노출하지 않는다.
const dashboard = cloud && webAdmin(store, process.env.ADMIN_TOKEN_DIGEST)
const owner = cloud && ownerReader(process.env.OWNER_PUBLIC_KEY, store)
const reportLimit = createLimiter(Date.now, [[60000, 60]])
const server = http.createServer(async (req, res) => {
  try {
    if (phone && !phone.allow(req, res, host + ':' + server.address().port))
      return
    const { pathname, searchParams: q } = new URL(req.url, 'http://localhost')
    if (cloud) {
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Referrer-Policy', 'no-referrer')
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; img-src 'self' data: https://open.api.nexon.com; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      )
      // 배포 서버의 관리자 로그인은 별도로 처리하고 일반 정적 파일 목록은 유지한다.
      if (
        dashboard &&
        (pathname === '/admin' || pathname.startsWith('/admin/'))
      )
        return await dashboard(req, res, pathname, visitor(req, cloud))
      if (owner && req.url === reportPath && req.method === 'POST') {
        res.setHeader('Cache-Control', 'no-store')
        const signature = req.headers.authorization || ''
        if (
          !/^Signature [\w-]{86}$/.test(signature) ||
          req.headers.origin ||
          reportLimit(visitor(req, cloud))
        )
          return res.writeHead(404).end()
        let body = ''
        req.setEncoding('utf8')
        for await (const part of req) {
          body += part
          if (body.length > 1024) return res.writeHead(413).end()
        }
        try {
          const data = await owner(signature, body)
          if (!data) return res.writeHead(404).end()
          return res
            .writeHead(200, {
              'Content-Type': 'application/json; charset=utf-8',
            })
            .end(JSON.stringify(data))
        } catch {
          return res.writeHead(503).end()
        }
      }
      if (!['GET', 'HEAD'].includes(req.method))
        return res.writeHead(405, { Allow: 'GET, HEAD' }).end()
    }
    // 상태 확인이 무료 DB를 계속 깨우거나 넥슨 호출량을 쓰지 않도록 외부 요청은 하지 않는다.
    if (pathname === '/healthz')
      return res
        .writeHead(200, {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
        })
        .end(JSON.stringify({ status: preview ? 'preview' : 'ok' }))
    if (preview && pathname.startsWith('/api'))
      throw new ServiceError('config', '캐릭터 검색을 준비하고 있어요.')
    // 원본 파일이나 .env에 접근하는 경로는 열지 않는다.
    if (pathname.startsWith('/portrait/')) {
      const result = await portrait(pathname.slice(10))
      res.writeHead(result ? 200 : 404, {
        'Content-Type': 'application/json',
        'Cache-Control': 'private, max-age=900',
      })
      return res.end(JSON.stringify(result))
    }
    if (pathname === '/api' || pathname === '/api/spec') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.setHeader('Cache-Control', 'no-store')
      // 검색 대기열과 DB·넥슨 호출보다 먼저 제한한다. 스트림도 시작 전에 429를 받는다.
      const detail = pathname === '/api/spec'
      const wait =
        (cloud && overallLimit('all')) ||
        (detail
          ? q.get('tab') === 'conversion'
            ? conversionLimit
            : specLimit
          : retryAfter)(visitor(req, cloud))
      if (wait) {
        res.writeHead(429, { 'Retry-After': String(wait) })
        return res.end(
          JSON.stringify({
            error: '검색이 많아요. ' + wait + '초 후 다시 시도해 주세요.',
          }),
        )
      }
      // 상세 탭은 별도 요청 한도를 적용한다.
      if (detail)
        return res.end(
          JSON.stringify(await specs.get(q.get('id'), q.get('tab'))),
        )
      await store?.count('search')
      const name = q.get('name'),
        annual = q.get('period') === 'year'
      if (!key)
        throw new ServiceError('config', '서버에 넥슨 API 키를 설정해 주세요.')
      if (!/^[가-힣a-zA-Z0-9]{2,12}$/.test(name || ''))
        throw new ServiceError('input', '닉네임을 확인해 주세요.')
      const dates = recordDates(annual)
      // 일반 JSON 조회는 유지하고 웹 화면에서 요청한 경우에만 진행 상황을 한 줄씩 보낸다.
      if (req.headers.accept === 'application/x-ndjson') {
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8')
        const send = (event) => {
          if (!res.destroyed) res.write(JSON.stringify(event) + '\n')
        }
        const result = await search(name, dates, send)
        return res.end(JSON.stringify({ result }) + '\n')
      }
      return res.end(JSON.stringify(await search(name, dates)))
    }
    if (!Object.hasOwn(files, pathname)) return res.writeHead(404).end()
    const file = files[pathname]
    let body = await readFile(new URL('./public/' + file, import.meta.url))
    if (preview && pathname === '/') body = previewPage(body.toString('utf8'))
    if (cloud)
      res.setHeader(
        'Cache-Control',
        pathname === '/'
          ? 'no-cache'
          : /\.(woff2|png|svg)$/.test(pathname)
            ? 'public, max-age=86400'
            : 'public, max-age=0, must-revalidate',
      )
    res.writeHead(200, {
      'Content-Type': {
        html: 'text/html; charset=utf-8',
        css: 'text/css',
        js: 'text/javascript',
        woff2: 'font/woff2',
        png: 'image/png',
        svg: 'image/svg+xml',
        txt: 'text/plain',
      }[file.split('.').pop()],
    })
    res.end(body)
  } catch (e) {
    // 오류 본문이나 검색어를 로그 테이블에 남기지 않는다.
    if (req.url.split('?')[0] === '/api')
      await store?.count(e instanceof ServiceError ? e.reason : 'internal')
    // 예외 메시지의 언어에 의존하지 않고 명시적으로 분류한 오류만 노출한다.
    const known = e instanceof ServiceError
    if (res.headersSent) {
      return res.end(
        JSON.stringify({
          error: known
            ? e.message
            : '기록 조회가 중단됐어요. 다시 시도해 주세요.',
        }) + '\n',
      )
    }
    const status = known
      ? statuses[e.reason]
      : e.name === 'TimeoutError'
        ? 504
        : 500
    res
      .writeHead(status ?? 500, {
        'Content-Type': 'application/json; charset=utf-8',
      })
      .end(
        JSON.stringify({
          error: known
            ? e.message
            : '조회에 실패했어요. 잠시 후 다시 시도해 주세요.',
        }),
      )
  }
})

// Render 컨테이너에서만 전체 인터페이스에 바인딩한다. PC에서는 기본 루프백 주소를 유지한다.
const phone = phoneMode ? createPhoneGate() : null
const host = cloud ? '0.0.0.0' : phone ? phoneAddress() : '127.0.0.1'
let port = configuredPort
const limit = Math.min(port + 20, 65535)
server.on('error', (error) => {
  if (!cloud && error.code === 'EADDRINUSE' && port < limit) {
    console.log(`${port}번 포트가 사용 중이라 다음 포트로 연결합니다.`)
    server.listen(++port, host)
    return
  }
  console.error('서버를 시작하지 못했어요.', error.message)
  process.exitCode = 1
})
server.on('listening', () => {
  if (cloud) {
    console.log(
      preview ? '공개 소개 화면 준비 완료' : '공개 검색 서버 준비 완료',
    )
    return
  }
  if (phone)
    console.log(
      '같은 와이파이에서 아래 주소를 여세요. 휴대폰 접속 번호  ' + phone.pin,
    )
  console.log(
    `메이플 모먼트 실행 주소  http://${host}:${server.address().port}/`,
  )
  console.log(
    key
      ? '넥슨 API 키를 불러왔어요.'
      : '검색하려면 .env에 넥슨 API 키를 설정해 주세요.',
  )
  console.log('서버 종료  Ctrl+C')
})
server.on('close', () => store?.close())
server.listen(port, host)
// 배포를 교체할 때 처리 중인 검색 응답을 마치고 DB 연결을 닫는다.
if (cloud) process.once('SIGTERM', () => server.close())
// 실데이터 확인 스크립트는 임시 포트에 연 이 서버만 종료한다.
export { server }
