// 일반 웹 서버와 분리된 로컬 전용 관리 도구다. 실행할 때마다 새 키를 발급하고
// 종료하면 키가 무효화된다. 외부 공개용 서버나 역방향 프록시에는 연결하지 않는다.
import http from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { productionReports } from './owner-report.mjs'
import { openStore } from './storage.mjs'

export function createAdmin(store) {
  const password = randomBytes(24).toString('base64url')
  const expected = Buffer.from('Bearer ' + password)
  const server = http.createServer(async (req, res) => {
    const host = '127.0.0.1:' + server.address().port
    const url = new URL('http://' + host)
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    )
    // 다른 사이트의 요청, 프록시 전달, DNS 리바인딩으로 들어온 호스트를 거절한다.
    if (
      req.socket.remoteAddress !== '127.0.0.1' ||
      req.headers.host !== host ||
      (req.headers.origin && req.headers.origin !== url.origin) ||
      req.headers.forwarded ||
      req.headers['x-forwarded-for']
    ) {
      return res.writeHead(403).end()
    }
    try {
      const files = {
        '/': ['html', 'text/html'],
        '/admin.css': ['css', 'text/css'],
        '/admin.js': ['js', 'text/javascript'],
      }
      if (req.method === 'GET' && Object.hasOwn(files, req.url)) {
        const [ext, mime] = files[req.url]
        const content = await readFile(
          new URL('./admin.' + ext, import.meta.url),
        )
        return res
          .writeHead(200, { 'Content-Type': mime + '; charset=utf-8' })
          .end(content)
      }
      if (req.method !== 'POST' || req.url !== '/report')
        return res.writeHead(404).end()
      const supplied = Buffer.from(req.headers.authorization || '')
      if (
        supplied.length !== expected.length ||
        !timingSafeEqual(supplied, expected)
      )
        return res.writeHead(401).end()
      // 닉네임은 URL·방문 기록에 남기지 않고 크기를 제한한 요청 본문에서만 읽는다.
      let body = ''
      req.setEncoding('utf8')
      for await (const chunk of req) {
        body += chunk
        if (body.length > 1024) return res.writeHead(413).end()
      }
      const q = new URLSearchParams(body)
      const filter = q.get('name') || ''
      if (!/^[가-힣a-zA-Z0-9]{0,12}$/.test(filter))
        return res.writeHead(400).end()
      const data = await store.report(
        filter,
        Math.max(0, parseInt(q.get('offset')) || 0),
        q.get('key'),
      )
      // 한도는 사용자가 .env에 설정한 경우만 제공한다. 타 도구 사용량은 포함되지 않는다.
      const limit = Number(
        data.production
          ? process.env.PRODUCTION_DAILY_LIMIT
          : process.env.NEXON_DAILY_LIMIT,
      )
      data.limit = Number.isSafeInteger(limit) && limit > 0 ? limit : null
      res
        .writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify(data))
    } catch {
      res.writeHead(503).end()
    }
  })
  return { server, password }
}

// 키는 이 명령을 실행한 터미널에만 표시한다. 공개 서버의 실행 로그에는 출력하지 않는다.
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  // 운영 조회 실패 시 로컬 통계를 운영 수치처럼 보여 주지 않는다.
  const local = process.argv.includes('--local')
  const store = local ? await openStore() : await productionReports()
  console.log(local ? '로컬 개발 DB' : '운영 사이트 · Neon 읽기 전용')
  const { server, password } = createAdmin(store)
  server.on('close', () => store.close())
  server.listen(43210, '127.0.0.1', () => {
    console.log('관리자 페이지  http://127.0.0.1:43210/')
    console.log('이번 실행의 접속 키  ' + password)
    console.log('사용 후 Ctrl+C로 종료하세요. 접속 키를 공유하지 마세요.')
  })
}
