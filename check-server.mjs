// 브라우저 테스트에서 가로채는 경로와 별개로 실제 HTTP 공개 목록을 점검한다.
// 임시 포트를 사용하고 잘못된 닉네임만 요청하므로 넥슨 호출은 발생하지 않는다.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import http from 'node:http'
import { createPhoneGate, phoneAddress } from './phone.mjs'
process.env.PORT = '0'
process.env.CACHE_MODE = 'memory'
process.env.NEXON_API_KEY = 'offline-test'
const { server } = await import('./server.mjs')
if (!server.listening) await once(server, 'listening')
try {
  const get = (path) =>
    fetch('http://127.0.0.1:' + server.address().port + path)
  const html = await (await get('/')).text()
  for (const [, asset] of html.matchAll(
    /(?:src|href)="([^"]+\.(?:js|css|svg))"/g,
  )) {
    const response = await get('/' + asset)
    assert.equal(response.status, 200, asset)
    await response.arrayBuffer()
  }
  assert.equal((await get('/api?name=x')).status, 400)
  for (const path of ['/admin', '/admin.js', '/report', '/phone.mjs'])
    assert.equal((await get(path)).status, 404)
  // 잘못된 검색도 한도에 포함한다. 전달 헤더를 바꿔도 직접 연결 주소로 제한한다.
  for (let i = 1; i < 10; i++)
    assert.equal((await get('/api?name=x')).status, 400)
  const blocked = await fetch(
    'http://127.0.0.1:' + server.address().port + '/api?name=x',
    {
      headers: {
        'X-Forwarded-For': '192.0.2.1',
        Accept: 'application/x-ndjson',
      },
    },
  )
  assert.equal(blocked.status, 429)
  assert.ok(Number(blocked.headers.get('retry-after')) > 0)
  for (const path of ['/.env', '/server.mjs', '/metrics.js', '/metrics.css']) {
    assert.equal((await get(path)).status, 404, path)
  }
  console.log('PASS  로컬 HTTP 경로와 닉네임 입력 검사')
} finally {
  server.close()
}

// 집 안 네트워크로 포트를 열지 않고 접속 번호, 인증 쿠키, 재시작 후 무효화를 점검한다.
assert.throws(() => phoneAddress({}))
let gate = createPhoneGate()
const test = http.createServer((req, res) => {
  if (gate.allow(req, res, '127.0.0.1:' + test.address().port)) res.end('ok')
})
test.listen(0, '127.0.0.1')
await once(test, 'listening')
try {
  const url = 'http://127.0.0.1:' + test.address().port
  const submit = (pin) =>
    fetch(url + '/unlock', {
      method: 'POST',
      body: 'pin=' + pin,
      redirect: 'manual',
    })
  assert.equal((await fetch(url + '/api')).status, 403)
  assert.equal((await submit('00000000')).headers.get('set-cookie'), null)
  const cookie = (await submit(gate.pin)).headers
    .get('set-cookie')
    .split(';')[0]
  const access = () => fetch(url + '/api', { headers: { cookie } })
  assert.equal(await (await access()).text(), 'ok')
  gate = createPhoneGate()
  assert.equal((await access()).status, 403)
  console.log('PASS  휴대폰 테스트 접속 번호와 세션 만료')
} finally {
  test.close()
}
