// 빌드 단계의 공개 설정 검사. 실제 환경 변수는 읽거나 출력하지 않는다.
// 운영 DB와 넥슨에 접속하지 않으며 테스트용 서버도 로컬 인터페이스에만 연다.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { hosting, visitor } from './hosting.mjs'
import { createLimiter } from './search-policy.mjs'
const render = { RENDER: 'true', PORT: '10000' }
assert.equal(hosting({}).cloud, false)
assert.equal(hosting(render).preview, true)
assert.equal(hosting(render).port, 10000)
assert.throws(() => hosting(render, true))
assert.throws(() => hosting({ ...render, PORT: 'invalid' }))
const configured = { ...render, NEXON_API_KEY: 'offline' }
assert.throws(() => hosting(configured))
assert.throws(() => hosting({ ...configured, DATABASE_URL: 'invalid' }))
const sampleURL = 'postgresql://db.example.invalid/game?sslmode=verify-full'
assert.equal(hosting({ ...configured, DATABASE_URL: sampleURL }).preview, false)
assert.throws(() =>
  hosting({
    ...configured,
    DATABASE_URL: sampleURL.replace('verify-full', 'disable'),
  }),
)
const req = {
  socket: { remoteAddress: '127.0.0.1' },
  headers: { 'cf-connecting-ip': '192.0.2.9' },
}
assert.equal(visitor(req, false), '127.0.0.1')
assert.equal(visitor(req, true), '192.0.2.9')
req.headers['cf-connecting-ip'] = '192.0.2.9, 192.0.2.2'
assert.equal(visitor(req, true), '127.0.0.1')
const rate = createLimiter(() => 0, [[1000, 1]])
assert.equal(rate('all'), 0)
assert.equal(rate('all'), 1)
// 프로세스 내부에서만 환경을 비워 실제 빌드의 비밀값이 테스트에 사용되지 않게 한다.
process.env.RENDER = 'true'
process.env.PORT = '0'
delete process.env.NEXON_API_KEY
delete process.env.DATABASE_URL
// 개발 PC에서 모든 인터페이스로 노출하지 않도록 테스트 서버의 listen 호출만 루프백으로 제한한다.
import http from 'node:http'
const listen = http.Server.prototype.listen
http.Server.prototype.listen = function (port, host) {
  assert.equal(host, '0.0.0.0')
  return listen.call(this, port, '127.0.0.1')
}
const { server } = await import('./server.mjs')
http.Server.prototype.listen = listen
if (!server.listening) await once(server, 'listening')
try {
  const get = (path, opts) =>
    fetch('http://127.0.0.1:' + server.address().port + path, opts)
  const home = await get('/')
  assert.equal(home.status, 200)
  assert.match(
    home.headers.get('content-security-policy'),
    /frame-ancestors 'none'/,
  )
  const page = await home.text()
  assert.match(page, /캐릭터 검색 준비 중/)
  assert.match(page, /<form hidden>/)
  assert.equal((await (await get('/healthz')).json()).status, 'preview')
  assert.equal((await get('/api?name=offline')).status, 503)
  assert.equal((await get('/api/spec')).status, 503)
  assert.equal((await get('/', { method: 'POST' })).status, 405)
  for (const path of [
    '/.env',
    '/admin',
    '/admin.html',
    '/.cache/conversion.json',
    '/server.mjs',
    '/render.yaml',
    '/report',
    '/.git/config',
  ])
    assert.equal((await get(path)).status, 404, path)
  console.log('PASS  공개 주소 준비 화면·키와 DB 분리·관리자 차단·상태 확인')
} finally {
  server.close()
}
