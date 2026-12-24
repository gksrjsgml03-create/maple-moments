import { compare } from './power.mjs'
import { registerAvatar, portrait } from './portrait.mjs'
// 첨부 화면의 날짜로 아델을 조회한다. 인증키와 식별자, 전체 이미지 URL은 출력하지 않는다.
import { createNexonClient } from './nexon.mjs'
const query = createNexonClient(process.env.NEXON_API_KEY)
try {
  const { ocid } = await query('id', { character_name: '아델' })
  const params = { ocid, date: '2026-12-14' }
  const b = await query('character/basic', params)
  // 앱과 동일한 경로로 오류 그림 감지와 재요청까지 검사한다.
  const image = await portrait(registerAvatar(b.character_image).slice(10))
  console.log(
    '캐릭터 영역',
    image?.bounds,
    '사용 자세',
    image?.action || '원본',
  )
  const e = await query('character/item-equipment', params)
  const s = await query('character/stat', params)
  const powers = compare(s, e, b.character_class, b.character_level)
  console.log('실제 착용 번호', e.preset_no, '전투력 비교', powers)
  if (!image || !powers.every(Number.isFinite))
    throw Error('이미지 또는 프리셋 확인 필요')
} catch (e) {
  console.log(e.message, e.cause?.code)
  process.exitCode = 1
}
