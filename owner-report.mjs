// 운영 DB 주소를 PC에 복사하지 않고 고정된 보고서만 HTTPS로 조회한다.
// 개인키는 로컬 Node 프로세스만 읽는다. 브라우저의 임시 로그인 키와 별개다.
import { createPublicKey, randomBytes, sign, verify } from 'node:crypto'
import { readFile } from 'node:fs/promises'

export const reportPath = '/owner/report'
const target = 'https://maple-moments.onrender.com' + reportPath
// 다른 용도의 서명이 보고서 요청으로 쓰이지 않도록 대상과 본문을 함께 서명한다.
const message = (body) => Buffer.from(target + '\n' + body)

export async function productionReports() {
  const pem = await readFile(
    new URL('./.owner/admin-owner.pem', import.meta.url),
  )
  return {
    close() {},
    async report(filter, offset, selected) {
      // 매번 다른 난수와 한국 시간대와 무관한 유닉스 시각(밀리초)을 사용한다.
      const body = JSON.stringify({
        filter,
        offset,
        selected,
        at: Date.now(),
        nonce: randomBytes(16).toString('hex'),
      })
      const signature = sign(null, message(body), pem).toString('base64url')
      const res = await fetch(target, {
        method: 'POST',
        body,
        redirect: 'error',
        headers: { Authorization: 'Signature ' + signature },
        signal: AbortSignal.timeout(95000),
      })
      if (!res.ok) throw Error('운영 보고서 조회 실패')
      return res.json()
    },
  }
}

// 공개 서버에는 검증용 공개키만 등록한다. 키가 빠졌거나 잘못되면 경로를 열지 않는다.
export function ownerReader(encoded, store, clock = Date.now) {
  if (!encoded || !store) return null
  let publicKey
  try {
    publicKey = createPublicKey({
      key: Buffer.from(encoded, 'base64'),
      type: 'spki',
      format: 'der',
    })
    if (publicKey.asymmetricKeyType !== 'ed25519') return null
  } catch {
    return null
  }
  const used = new Map()
  return async function read(signature, body) {
    if (
      !/^Signature [\w-]{86}$/.test(signature) ||
      !verify(
        null,
        message(body),
        publicKey,
        Buffer.from(signature.slice(10), 'base64url'),
      )
    )
      return null
    const { at, nonce, filter, offset, selected } = JSON.parse(body)
    const now = clock()
    // 무료 서버가 절전에서 깨어날 시간을 주되 같은 요청은 한 번만 처리한다.
    for (const [id, expires] of used) if (expires < now) used.delete(id)
    if (
      !Number.isSafeInteger(at) ||
      at > now + 30000 ||
      now - at > 120000 ||
      !/^[a-f0-9]{32}$/.test(nonce) ||
      used.has(nonce) ||
      typeof filter !== 'string' ||
      !/^[가-힣a-zA-Z0-9]{0,12}$/.test(filter) ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset > 2147483647 ||
      (selected != null && !/^(?:[a-f0-9]{64})?$/.test(selected))
    )
      return null
    used.set(nonce, at + 120000)
    // 서버가 정의한 SELECT만 실행하고 DB 접속 정보와 원본 장비는 반환하지 않는다.
    return {
      ...(await store.report(filter, offset, selected)),
      production: true,
    }
  }
}
