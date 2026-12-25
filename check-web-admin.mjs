// 실제 운영 키나 DB를 사용하지 않고 로그인·만료·로그아웃·교차 출처 차단을 검사한다.
import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import { randomBytes, createHash } from 'node:crypto'
import { webAdmin } from './web-admin.mjs'

let now = 1000,
  reads = 0
const key = randomBytes(32).toString('base64url')
const db = { report: async () => ({ total: ++reads }) }
assert.equal(webAdmin(db, ''), null)
const handle = webAdmin(
  db,
  createHash('sha256').update(key).digest('hex'),
  () => now,
)
const server = http.createServer((req, res) =>
  handle(req, res, req.url, 'test'),
)
server.listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  const base = 'http://127.0.0.1:' + server.address().port + '/admin'
  const send = (
    action,
    password = '',
    cookie = '',
    origin = 'https://maple-moments.onrender.com',
  ) =>
    fetch(base + '/' + action, {
      method: 'POST',
      headers: { origin, cookie, 'x-moments-admin': '1' },
      body: new URLSearchParams({ password }),
    })
  const html = await (await fetch(base)).text()
  assert.match(html, /관리자 비밀번호/)
  assert.ok(!html.includes(key))
  assert.equal((await send('report')).status, 401)
  assert.equal((await send('login', 'wrong')).status, 401)
  assert.equal(
    (await send('login', key, '', 'https://example.org')).status,
    403,
  )
  assert.equal(reads, 0)
  const login = async () => {
    const r = await send('login', key)
    assert.equal(r.status, 204)
    const value = r.headers.get('set-cookie')
    assert.match(value, /HttpOnly; Secure; SameSite=Strict/)
    return value.split(';')[0]
  }
  const first = await login()
  assert.equal((await send('report', '', first)).status, 200)
  assert.equal((await send('logout', '', first)).status, 204)
  assert.equal((await send('report', '', first)).status, 401)
  const second = await login()
  now += 1800000
  assert.equal((await send('report', '', second)).status, 401)
  for (let i = 0; i < 8; i++)
    assert.equal((await send('login', 'wrong')).status, 401)
  assert.equal((await send('login', 'wrong')).status, 429)
  assert.equal(reads, 1)
  console.log(
    'PASS  운영 관리자 인증, 출처, 세션 쿠키, 로그아웃, 만료 및 시도 제한',
  )
} finally {
  server.close()
}
