// 직접 실행하는 휴대폰 테스트 모드다. 신뢰할 수 있는 집 안 네트워크에서만 사용한다.
// 외부 공개용 인증이나 HTTPS를 대신하지 않는다. 관리자 서버는 이 모듈을 쓰지 않는다.
import { networkInterfaces } from 'node:os'
import { randomBytes, randomInt } from 'node:crypto'
import { createLimiter } from './search-policy.mjs'

// 가상 장치나 공인 IP로 의도치 않게 열리지 않도록 사설 IPv4 주소 하나만 고른다.
export function phoneAddress(interfaces = networkInterfaces()) {
  const options = Object.entries(interfaces)
    .filter(
      ([name]) =>
        !/virtual|vEthernet|WSL|VPN|docker|vmware|tailscale/i.test(name),
    )
    .sort(
      ([a], [b]) =>
        Number(/wi-fi|wlan|무선/i.test(b)) - Number(/wi-fi|wlan|무선/i.test(a)),
    )
  for (const [, addresses] of options)
    for (const info of addresses || []) {
      if (
        info.family === 'IPv4' &&
        !info.internal &&
        /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(info.address)
      )
        return info.address
    }
  throw Error(
    '사용 가능한 사설 IP가 없어요. PC의 와이파이나 유선 연결을 확인하세요.',
  )
}

// 번호를 주소에 남기지 않고 폼으로 제출한다. 재실행하면 기존 인증 쿠키는 무효가 된다.
export function createPhoneGate() {
  const pin = String(randomInt(10000000, 100000000))
  const cookie = 'moments_phone=' + randomBytes(32).toString('hex')
  const wait = createLimiter()
  function allow(req, res, host) {
    if (
      req.headers.host !== host ||
      (req.headers.origin && req.headers.origin !== 'http://' + host)
    ) {
      res.writeHead(403).end()
      return false
    }
    if (req.headers.cookie?.split(/;\s*/).includes(cookie)) return true
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; form-action 'self'; frame-ancestors 'none'; style-src 'unsafe-inline'",
    )
    if (req.url === '/unlock' && req.method === 'POST') {
      if (wait(req.socket.remoteAddress)) {
        res
          .writeHead(429, { 'Content-Type': 'text/plain; charset=utf-8' })
          .end('입력 횟수를 초과했어요. 잠시 후 다시 시도하세요.')
        return false
      }
      let body = ''
      req.setEncoding('utf8')
      req.on('data', (part) => {
        if (body.length < 64) body += part.slice(0, 64)
      })
      req.on('end', () => {
        if (body === 'pin=' + pin)
          res.setHeader(
            'Set-Cookie',
            cookie + '; Path=/; HttpOnly; SameSite=Strict',
          )
        res
          .writeHead(303, { Location: body === 'pin=' + pin ? '/' : '/?retry' })
          .end()
      })
      return false
    }
    if (req.url !== '/' && req.url !== '/?retry') {
      res.writeHead(403).end()
      return false
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      .end(`<!doctype html><html lang="ko"><meta name="viewport" content="width=device-width,initial-scale=1"><title>메이플 모먼트</title>
  <style>body{background:#101432;color:white;text-align:center;font:16px sans-serif;margin:20vh 16px}h1{color:#ffba67}input,button{display:block;padding:14px;width:min(100%,320px);box-sizing:border-box;border:0;border-radius:12px;font-size:18px;margin:14px auto;text-align:center}button{background:#ffad50;color:#1b1431;font-weight:bold}</style>
  <h1>Maple Moments</h1><p>${req.url === '/?retry' ? '접속 번호를 다시 확인하세요.' : 'PC 터미널에 표시된 접속 번호를 입력하세요.'}</p>
  <form action="/unlock" method="post"><input name="pin" required autocomplete="off" inputmode="numeric" maxlength="8" pattern="[0-9]{8}" placeholder="접속 번호 8자리" aria-label="접속 번호"><button>성장 기록 열기</button></form></html>`)
    return false
  }
  return { pin, allow }
}
