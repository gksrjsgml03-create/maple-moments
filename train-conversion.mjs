// 수동 실행 전용 보정 도구. 개인별 비교 자료와 학습 파일은 Git에서 제외된 .cache에만 둔다.
// 서버 검색 중에는 학습하지 않고, 닉네임이나 OCID는 로그에 출력하지 않는다.
import { readFile, writeFile, rename } from 'node:fs/promises'
import { createNexonClient } from './nexon.mjs'
import { openStore, cachedApi } from './storage.mjs'
import { readPower } from './power.mjs'
import { classifyEquipment } from './loadout.mjs'
import { canCollect } from './job-baselines.mjs'
import {
  coreFeatures,
  estimate,
  train,
  evaluateHoldout,
} from './conversion.mjs'

async function read(name, optional = false) {
  try {
    return JSON.parse(await readFile('.cache/' + name + '.json', 'utf8'))
  } catch (e) {
    if (optional && e.code === 'ENOENT') return []
    throw new Error(name + ' JSON 파일을 확인하세요.')
  }
}
const samples = [...(await read('scouter-samples', true))]
const anchor = await read('scouter-reference', true)
if (!Array.isArray(anchor)) samples.unshift(anchor)
if (!samples.length || !process.env.NEXON_API_KEY)
  throw new Error('비교 자료와 넥슨 API 설정이 필요합니다.')
// 380 기준의 독립 평가 파일은 훈련 입력과 분리해 관리한다. 자료가 없으면 결과도 비운다.
const trainCount = samples.length
samples.push(...(await read('validation-samples', true)))
let calls = 0
const db = await openStore()
const api = cachedApi(
  createNexonClient(process.env.NEXON_API_KEY, {
    request: async (...args) => {
      if (!canCollect(await db.apiCount(), calls++))
        throw Error('검색용 호출량을 남기고 중단했습니다.')
      await db.count('api')
      return fetch(...args)
    },
  }),
  db,
)
const verified = new Map(await read('verified-cores', true))
const groups = new Map(),
  seen = new Set()
try {
  for (const [i, s] of samples.entries()) {
    function reject(reason) {
      throw new Error(i + 1 + '번째 자료 · ' + reason)
    }
    if (
      !/^[가-힣a-zA-Z0-9]{2,12}$/.test(s.name) ||
      !/^\d{4}-\d\d-\d\d$/.test(s.date) ||
      ![s.power, s.converted, s.hexaConverted].every(
        (n) => Number.isSafeInteger(n) && n > 0,
      ) ||
      (s.mode != null && s.mode !== 380)
    )
      reject('380 기준 양의 정수와 날짜를 확인하세요.')
    const { ocid } = (await api('id', { character_name: s.name })) ?? {}
    if (!ocid) reject('캐릭터를 찾지 못했습니다.')
    // 오늘은 넥슨 실시간 응답을 사용한다. 확인된 입력은 별도 로컬 파일에 보관해
    // 이후 실착이 바뀌어도 같은 보정 표본을 재현할 수 있게 한다.
    const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10)
    const p = s.date === today ? { ocid } : { ocid, date: s.date }
    const key = JSON.stringify([
      ocid,
      s.date,
      s.world,
      s.job,
      s.power,
      s.exp ?? null,
    ])
    if (seen.has(ocid + s.date)) reject('중복 날짜입니다.')
    seen.add(ocid + s.date)
    let cores = verified.get(key)
    if (!cores) {
      const [basic, stats, gear, hex] = await Promise.all(
        ['basic', 'stat', 'item-equipment', 'hexamatrix'].map((k) =>
          api('character/' + k, p),
        ),
      )
      if (
        !basic ||
        basic.character_class !== s.job ||
        basic.world_name !== s.world ||
        basic.character_name !== s.name ||
        (s.exp != null && Number(basic.character_exp_rate) !== s.exp)
      )
        reject('월드·직업·닉네임이 다릅니다.')
      if (
        readPower(stats) !== s.power ||
        classifyEquipment(gear).role !== 'boss'
      )
        reject('당일 넥슨 보스 실측 전투력이 다릅니다.')
      cores = coreFeatures(hex)
      if (!cores) reject('HEXA 코어를 확인할 수 없습니다.')
      verified.set(key, cores)
    }
    if (!groups.has(s.job)) groups.set(s.job, [])
    groups.get(s.job).push({ ...s, ocid, cores, heldOut: i >= trainCount })
  }
  const models = []
  // 전직·닉네임 변경이 있더라도 평가 캐릭터를 다른 직업의 학습에 포함하지 않는다.
  const training = [...groups.values()].flat().filter((r) => !r.heldOut)
  for (const [job, all] of groups) {
    const rows = all.filter((r) => !r.heldOut)
    const model = train(rows)
    const validation = evaluateHoldout(
      model,
      training,
      all.filter((r) => r.heldOut),
    )
    if (validation) {
      model.validation = validation
      console.log(
        job,
        '독립 평가',
        validation.people,
        '명 · 템/헥사 평균 절대 오차율',
        validation.item.toFixed(3) + '%',
        validation.hexa.toFixed(3) + '%',
        validation.belowOne ? '두 지표 1% 미만' : '목표 미달',
      )
    } else console.log(job, '독립 평가 자료 없음')
    models.push(model)
    const people = new Set(rows.map((r) => r.ocid))
    const first = estimate(model, job, rows[0].power, rows[0].cores)
    console.log(
      job,
      people.size + '명',
      rows.length + '건',
      '기준점 재계산',
      first.converted,
      first.hexaConverted,
    )
    // 같은 사람의 여러 날짜를 훈련과 검증에 나누면 정확도가 부풀려진다.
    // 한 사람의 모든 기록을 뺀 모델로 그 사람을 예측하고 사람별 평균 오차를 보고한다.
    if (people.size < 2) {
      console.log('다른 캐릭터 검증 불가')
      continue
    }
    const errors = [0, 0]
    for (const id of people) {
      const held = rows.filter((r) => r.ocid === id)
      const other = train(rows.filter((r) => r.ocid !== id))
      for (const r of held) {
        const prediction = estimate(other, job, r.power, r.cores)
        ;['converted', 'hexaConverted'].forEach((k, i) => {
          errors[i] +=
            (100 * Math.abs(prediction[k] / r[k] - 1)) /
            held.length /
            people.size
        })
      }
    }
    console.log(
      '캐릭터별 교차 검증 절대 백분율 오차 · 템 / 헥사',
      errors.map((e) => e.toFixed(2) + '%'),
    )
  }
  // 일부 자료라도 틀리면 기존 모델을 유지한다. 새 파일은 검사가 끝난 뒤 한 번에 교체한다.
  await writeFile('.cache/verified-cores.json', JSON.stringify([...verified]))
  await writeFile('.cache/conversion.tmp', JSON.stringify(models))
  await rename('.cache/conversion.tmp', '.cache/conversion.json')
} finally {
  await db.close()
}
