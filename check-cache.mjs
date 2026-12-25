// 실제 날짜별 DB를 두 번 열어 검색 진행률과 재시작 후 넥슨 호출 수를 측정한다.
// 키나 OCID를 출력하지 않고 성능 숫자만 남긴다. 기본 테스트에는 포함하지 않는다.
import { once } from 'node:events'
import assert from 'node:assert/strict'
process.env.PORT = '0'
const real = globalThis.fetch
let calls = 0
globalThis.fetch = (url, options) => {
  if (String(url).startsWith('https://open.api.nexon.com/')) calls++
  return real(url, options)
}
for (const run of [1, 2]) {
  const { server } = await import('./server.mjs?test=' + run)
  if (!server.listening) await once(server, 'listening')
  try {
    calls = 0
    const start = Date.now()
    const response = await real(
      'http://127.0.0.1:' +
        server.address().port +
        '/api?name=' +
        encodeURIComponent('아델') +
        '&period=week',
      { headers: { Accept: 'application/x-ndjson' } },
    )
    let buf = '',
      first
    for await (const chunk of response.body.pipeThrough(
      new TextDecoderStream(),
    )) {
      buf += chunk
      if (!first && buf.includes('preview')) first = Date.now() - start
    }
    const events = buf
      .trim()
      .split('\n')
      .map((x) => JSON.parse(x))
    const final = events.at(-1)
    console.log({
      run,
      calls,
      firstMs: first,
      totalMs: Date.now() - start,
      records: final.result?.records.length,
      error: final.error,
    })
    if (final.error) throw Error(final.error)
    assert.equal(final.result.records.length, 7)
    assert.ok(
      final.result.records.every(
        (d) => !('powers' in d) && !('references' in d),
      ),
    )
    // 오늘 묶음은 5분간 DB에도 남으므로 재시작 직후에는 외부 호출이 필요 없다.
    assert.equal(final.result.refreshAt - final.result.fetchedAt, 300000)
    if (run === 2) assert.equal(calls, 0)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}
