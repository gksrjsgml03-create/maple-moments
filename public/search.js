// 한 줄당 JSON 한 개를 사용한다. 네트워크 청크 경계가 글자나 줄 중간이어도 이어 붙여 읽는다.
// 일반 JSON 응답도 계속 지원하므로 기존 테스트와 외부 호출 방법이 유지된다.
async function fetchHistory(name, period, onProgress, signal) {
  const response = await fetch(
    '/api?' + new URLSearchParams({ name, period }),
    {
      signal,
      headers: { Accept: 'application/x-ndjson' },
    },
  )
  if (!response.headers.get('content-type')?.includes('application/x-ndjson'))
    return response.json()
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) throw Error('기록 전송이 끊겼어요. 다시 검색해 주세요.')
    buffer += value
    const lines = buffer.split('\n')
    buffer = lines.pop()
    for (const line of lines) {
      const event = JSON.parse(line)
      if (event.result) return event.result
      if (event.error) throw Error(event.error)
      onProgress(event)
    }
  }
}
