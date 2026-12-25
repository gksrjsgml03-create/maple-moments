import { jobComparison, summarize, canCollect } from './job-baselines.mjs'
import { evaluateHoldout } from './conversion.mjs'
// 실제 닉네임이나 보정 자료 없이 두 축의 독립성과 추가 표본 학습을 확인한다.
import assert from 'node:assert/strict'
import { train, coreFeatures, estimate } from './conversion.mjs'
import { createSpecs } from './spec.mjs'
const job = '시험직업'
const raw = (level) => ({
  character_hexa_core_equipment: [
    {
      hexa_core_name: '가',
      hexa_core_type: '스킬 코어',
      hexa_core_level: level,
    },
  ],
})
const sample = {
  job,
  power: 1000000,
  converted: 20000,
  hexaConverted: 18000,
  cores: coreFeatures(raw(5)),
}
const model = train([sample])
assert.deepEqual(estimate(model, job, sample.power, sample.cores), {
  converted: 20000,
  hexaConverted: 18000,
  count: 1,
  outside: false,
})
assert.equal(estimate(model, '다른직업', sample.power, sample.cores), null)
assert.equal(estimate(model, job, 0, sample.cores), null)
assert.equal(
  estimate(model, job, sample.power, coreFeatures(raw(31))).hexaConverted,
  null,
)
const improved = estimate(model, job, sample.power, coreFeatures(raw(20)))
assert.equal(improved.converted, sample.converted)
assert.ok(improved.hexaConverted > sample.hexaConverted)
const second = {
  ...sample,
  power: 4000000,
  converted: 35000,
  hexaConverted: 34000,
  cores: coreFeatures(raw(20)),
}
const fitted = train([sample, second])
const next = estimate(fitted, job, second.power, second.cores)
assert.ok(next.converted > 31000 && next.converted < 35000)
assert.equal(
  estimate(fitted, job, sample.power, sample.cores).hexaConverted,
  18000,
)
assert.throws(() => train([sample, { ...second, job: '다른직업' }]))
// 과거 착용일이 오늘 카드에 재사용되어도 코어는 그 과거 날짜에서 읽는다.
let calls = 0
const service = createSpecs(
  async (path, p) => {
    calls++
    assert.equal(path, 'character/hexamatrix')
    assert.equal(p.date, '2025-02-01')
    return raw(5)
  },
  Date.now,
  new Map([[job, model]]),
)
const card = {
  date: '2025-02-02',
  bossDate: '2025-02-01',
  live: true,
  job,
  power: sample.power,
}
const id = service.register('sample', card, [], Date.now())
assert.equal(calls, 0)
assert.equal(card.conversion.converted, sample.converted)
assert.equal(
  (await service.get(id, 'conversion')).hexaConverted,
  sample.hexaConverted,
)
assert.equal(calls, 1)
console.log('PASS  환산 보정·코어 변화·추가 학습·착용일 분리')

// 일일 검색 여유분, 중복 캐릭터, 공용 코어 제외, 환산 정답이 없는 경우를 검증한다.
assert.ok(canCollect(699, 2, {}))
assert.ok(!canCollect(700, 2, {}))
assert.ok(!canCollect(600, 600, {}))
assert.ok(!canCollect(0, 0, { NEXON_DAILY_LIMIT: '오류' }))
const observations = Array.from({ length: 10 }, (_, i) => ({
  key: 'k' + i,
  job,
  power: 100 + i * 10,
  cores: { '스킬 코어/가': 0.5, '공용 코어/공통': 1 },
}))
const [base] = summarize({
  date: '2025-02-01',
  rows: [...observations, observations[0]],
})
assert.equal(base.count, 10)
assert.equal(base.power, 145)
assert.equal(base.levels, 15)
assert.equal(jobComparison(base, 145, null).coreIndex, null)
assert.equal(jobComparison(base, 290, observations[0].cores).powerIndex, 200)
const service2 = createSpecs(
  async () => raw(15),
  Date.now,
  new Map(),
  new Map([[job, base]]),
)
const peerCard = { job, power: 145, date: '2025-02-01' }
const peerId = service2.register('test', peerCard, [], 0)
assert.equal(peerCard.conversion, undefined)
assert.equal((await service2.get(peerId, 'conversion')).peer.coreIndex, 100)
const training = [{ ...sample, ocid: 'train' }],
  independent = { ...sample, ocid: 'test' }
assert.equal(evaluateHoldout(model, training, []), null)
assert.throws(() => evaluateHoldout(model, training, training))
const exact = evaluateHoldout(model, training, [independent])
assert.equal(exact.item, 0)
assert.ok(exact.belowOne)
const missed = evaluateHoldout(model, training, [
  independent,
  independent,
  { ...independent, ocid: 'other', hexaConverted: 15000 },
])
assert.equal(missed.people, 2)
assert.equal(missed.hexa, 10)
assert.ok(!missed.belowOne)
console.log('PASS  직업별 비교 기준·호출 제한·독립 자료 검증')
