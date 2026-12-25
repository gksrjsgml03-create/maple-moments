// 넥슨의 날짜별 응답을 카드용 기록으로 조립한다. 통신과 이미지 등록은 호출자가 주입한다.
import {
  paths,
  chooseSupport,
  combinePower,
  needsReview,
  mixedSupport,
} from './boss-support.mjs'
import { measuredStats } from './spec.mjs'
import { compare, readPower } from './power.mjs'
import { ServiceError } from './service-error.mjs'
import { refinePower, distance } from './observed-power.mjs'
import { classify, profile, classifyEquipment } from './loadout.mjs'
import { createLiveCache } from './search-policy.mjs'

// 테스트에서는 시각을 밀리초 단위로 지정해 월말과 한국 시간 경계를 확인한다.
export function recordDates(annual, now = Date.now()) {
  // 마지막 칸은 한국 시간 오늘이다. 오전 2시 전에는 미공개인 어제를
  // 건너뛰고 7개를 유지한다. 오늘은 날짜를 지정하지 않고 최신 API를 호출한다.
  const end = new Date(now + 9 * 3600000)
  // 월말 31일을 2월로 옮길 때 3월로 넘어가지 않도록 마지막 날짜에 맞춘다.
  return Array.from({ length: annual ? 13 : 7 }, (_, i) => {
    const d = new Date(end)
    if (annual) {
      d.setUTCDate(1)
      d.setUTCMonth(d.getUTCMonth() + i - 12)
      d.setUTCDate(
        Math.min(
          end.getUTCDate(),
          new Date(
            Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0),
          ).getUTCDate(),
        ),
      )
    } else
      d.setUTCDate(
        end.getUTCDate() + i - 6 - (i < 6 && end.getUTCHours() < 2 ? 1 : 0),
      )
    return d.toISOString().slice(0, 10)
  })
}

// 장비 사전은 검색 한 건에만 속한다. 다른 캐릭터의 장비 번호와 섞이지 않는다.
function createCatalogue() {
  // 날짜와 프리셋 사이에 똑같은 장비가 많다. 옵션까지 동일한 아이템은 한 번만
  // 전송하고 각 기록에는 목록의 인덱스만 둔다. 별도의 넥슨 호출은 필요 없다.
  const catalogue = []
  const itemIndex = new Map()
  function pack(items) {
    return (items || []).map((item) => {
      const signature = JSON.stringify(item)
      if (!itemIndex.has(signature)) {
        itemIndex.set(signature, catalogue.length)
        catalogue.push(item)
      }
      return itemIndex.get(signature)
    })
  }

  return { catalogue, pack }
}

// 일반 장비 목록에 없는 두 부위를 같은 표시 형식으로 바꾼다.
function accessories(title, android) {
  // 칭호의 외형과 효과가 다를 수 있으므로 능력치가 적용되는 원래 칭호를 먼저 보여준다.
  const extra = []
  if (title?.title_name)
    extra.push({
      item_equipment_slot: '칭호',
      item_name: title.title_name,
      item_icon: title.title_icon,
      item_description: [
        title.title_description,
        title.date_option_expire
          ? '옵션 만료일 ' + title.date_option_expire.slice(0, 10)
          : '',
        title.title_shape_name && title.title_shape_name !== title.title_name
          ? '외형 · ' + title.title_shape_name
          : '',
      ]
        .filter(Boolean)
        .join('\n'),
    })
  if (android?.android_name)
    extra.push({
      item_equipment_slot: '안드로이드',
      item_name: android.android_name,
      item_icon: android.android_icon,
      item_description: [
        android.android_nickname ? '이름 · ' + android.android_nickname : '',
        android.android_grade ? '등급 · ' + android.android_grade : '',
        android.android_description,
      ]
        .filter(Boolean)
        .join('\n'),
    })

  return extra
}

// 장비 번호는 검색마다 달라지므로 DB에는 실제 착용 아이템만 저장하고 읽을 때 다시 묶는다.
// 원본 전투력만 저장하며 사냥 장비가 더 강한 날도 보스 최고 기록을 따로 보존한다.
async function dailyRecords(store, ocid, row, catalogue, previous) {
  // 기존 판정으로 저장된 과거 기록은 실제 특수 반지가 있고 사냥 잠재가 적을 때만 사용한다.
  function reliable(record) {
    if (
      !Number.isSafeInteger(record?.power) ||
      record.power < 0 ||
      !record.items?.length
    )
      return false
    if (record.role) return record.role === 'boss'
    const old = profile(record.items)
    return old.ring && old.farming < 40
  }
  let prior
  try {
    prior = await store?.priorBoss?.(ocid, row.date, reliable)
  } catch {
    await store?.count?.('db')
  }
  if (!reliable(prior)) prior = null
  // DB가 없거나 일시적으로 읽히지 않아도 같은 검색에서 확인한 과거 기록은 유지한다.
  if (previous && (!prior || previous.date > prior.date)) prior = previous
  // 오래된 기록은 날짜를 명시해 보여 주되 현재 용도 판정의 근거로 삼지 않는다.
  const recent =
    prior && Date.parse(row.date) - Date.parse(prior.date) <= 29 * 86400000
  Object.assign(row, classify(row, catalogue, recent ? prior.items : undefined))
  const worn = row.sets[0]
  const sample =
    Number.isSafeInteger(row.power) && row.power >= 0
      ? {
          power: row.power,
          // 최고 기록과 같은 응답에서 추출한 스탯만 보관한다.
          attributes: row.attributes,
          role: row.role,
          preset: row.preset,
          items: worn.map((i) => catalogue[i]),
          extra: row.accessories.map((i) => catalogue[i]),
          androidAvailable: row.androidAvailable,
        }
      : null
  const boss = row.role === 'boss' ? sample : null
  async function best(kind, value) {
    let found = value
    if (store?.dailyPower) {
      try {
        found =
          (await store.dailyPower(
            ocid,
            row.date,
            kind,
            value,
            kind === 'boss' ? reliable : null,
          )) ?? value
      } catch {
        console.warn('일일 최고 기록 DB 오류 · 이번 조회값을 사용합니다.')
        await store.count?.('db')
      }
    }
    return kind === 'boss' && !reliable(found) ? value : found
  }
  // 관리용 전체 최고값은 DB에만 남긴다. 이전 날짜의 값은 오늘의 실측으로 저장하지 않는다.
  const [, today] = await Promise.all([best('all', sample), best('boss', boss)])
  // 일일 최고는 DB에 보존한다. 지금 보스 판정이 확실하면 오늘 카드만 최신 실착을 우선한다.
  if (row.live && reliable(boss))
    return { ...boss, date: row.date, currentBoss: true }
  return today ? { ...today, date: row.date } : prior
}

// 보스 후보끼리만 비교한다. 실제 착용 번호나 사냥·판정 불가 프리셋은 계산 후보에서 제외한다.
// 여러 후보의 계산값이 같으면 기존 순서(1→3)를 유지한다.
function bossEstimate(row, calculation) {
  // 실제 착용 목록이 일부만 도착하면 장비 차이가 과대 계산되므로 이전 보스 기록을 유지한다.
  if (
    row.role === 'boss' ||
    !row.sets[0].length ||
    ![1, 2, 3].includes(row.preset) ||
    row.sets[0].length < 0.8 * Math.max(...row.sets.map((set) => set.length))
  )
    return null
  return (
    calculation.powers
      .map((power, i) => ({ selected: i + 1, power }))
      .filter(
        (c) =>
          c.selected !== row.preset &&
          row.roles[c.selected - 1] === 'boss' &&
          Number.isSafeInteger(c.power) &&
          c.power > 0,
      )
      .sort((a, b) => b.power - a.power)[0] ?? null
  )
}

// 당일 보스 실측과 같은 장비의 과거 원본을 보존한다. 장비가 달라졌거나 원본이 없을 때만
// 보스 프리셋의 계산 결과를 쓴다. 사냥 시점의 칭호와 안드로이드는 따라가지 않는다.
function displayBoss(row, observed, calculation, catalogue) {
  if (observed?.date === row.date) return observed
  const candidate = bossEstimate(row, calculation)
  if (!candidate) return observed
  const items = row.sets[candidate.selected].map((i) => catalogue[i])
  const ref = calculation.references?.[candidate.selected - 1]
  // 혼합 설정으로 확인된 과거 장비는 과거 기록으로 유지하되 현재 보스 추정의 기준에서 제외한다.
  if (
    observed &&
    !(ref?.mixed && ref.date === observed.date) &&
    distance(items, observed.items) === 0
  )
    return observed
  return {
    power: candidate.power,
    preset: candidate.selected,
    items,
    calculated: true,
    attributes: calculation.models?.[candidate.selected],
    support: calculation.support,
    referenceDate: ref?.mixed ? null : (ref?.date ?? null),
    androidAvailable: false,
  }
}

// 공개 장비 사전에는 선택된 보스 세팅만 담는다. 계산 날짜를 착용일로 기록하지 않는다.
function bossCard(row, boss, pack) {
  const { date, live, avatar, job, world, level, exp } = row
  return {
    date,
    live,
    avatar,
    job,
    world,
    level,
    exp,
    currentBoss: boss?.currentBoss === true,
    bossDate: boss?.date ?? null,
    calculated: boss?.calculated === true,
    support: boss?.support,
    referenceDate: boss?.referenceDate ?? null,
    preset: boss?.preset ?? null,
    power: boss?.power ?? null,
    attributes: boss?.attributes,
    sets: [pack(boss?.items)],
    accessories: pack(boss?.extra),
    androidAvailable: boss?.androidAvailable,
  }
}

export function createLookup(
  api,
  registerAvatar,
  store,
  clock = Date.now,
  registerSpec,
) {
  // 기간·검색자와 무관하게 같은 캐릭터의 오늘 기록을 공유한다.
  const liveCache = createLiveCache(store, clock)
  return async function lookup(name, dates, publish = () => {}) {
    let fetchedAt = null,
      refreshAt = null
    const id = await api('id', { character_name: name })
    if (!id?.ocid)
      throw new ServiceError(
        'missing',
        '캐릭터를 찾지 못했어요. 닉네임을 확인해 주세요.',
      )

    const records = []
    // 공개 카드와 계산 중간값은 분리한다. 캐시된 근거와 조회한 날짜를 하나로 모은다.
    const references = new Map()
    const { catalogue, pack } = createCatalogue()
    let profile,
      partial = false
    // 최신 기록을 먼저 보여 주고 나머지를 불러온다. 반환 순서는 항상 과거부터다.
    let completed = 0,
      createdDate = null,
      total = dates.length
    for (const date of [...dates].reverse()) {
      // 넥슨 기본 정보에서 확인한 생성일 전에는 어떤 API도 호출하지 않는다.
      // 생성일 자체가 없으면 추측하지 않고 기존처럼 기본 정보가 있는 날만 남긴다.
      if (createdDate && date < createdDate) break
      const live = date === dates.at(-1)
      const params = live ? { ocid: id.ocid } : { ocid: id.ocid, date }
      // 한도에 걸려도 이미 수집한 날짜는 보존한다. 이후 날짜는 DB에 있으면 읽고,
      // 이번 검색에서 추가 네트워크 요청은 하지 않는다.
      const read = partial ? api.cached : api
      if (!read) break
      const loadDay = () =>
        Promise.all([
          ...['basic', 'stat', 'item-equipment'].map((p) =>
            read('character/' + p, params),
          ),
          // 안드로이드 프리셋은 일반 장비 번호와 별개다. 그날의 실제 동행 정보를 쓴다.
          read('character/android-equipment', params).catch(() => null),
        ])
      const result = await (
        live
          ? liveCache(id.ocid, date, loadDay)
          : loadDay().then((day) => ({ day }))
      ).catch((error) => {
        if (error.reason !== 'limit') throw error
        partial = true
        return { day: [] }
      })
      if (live && result.fetchedAt != null) {
        fetchedAt = result.fetchedAt
        refreshAt = result.refreshAt
      }
      const [b, s, equipment, android] = result.day
      if (!createdDate && b?.character_date_create) {
        // 날짜만 제공되면 한국 달력의 해당 날짜, 시간대가 있으면 한국 시각으로 변환한다.
        const raw = b.character_date_create
        const time = Date.parse(raw)
        if (Number.isFinite(time)) {
          const start =
            raw.length === 10
              ? raw
              : new Date(time + 9 * 3600000).toISOString().slice(0, 10)
          if (start <= date) {
            createdDate = start
            total = dates.filter((d) => d >= start).length
          }
        }
      }
      completed++
      if (!b?.character_level || (partial && (!s || !equipment))) {
        publish({ completed, total })
        continue
      }
      profile ??= b

      const power = readPower(s)
      const extra = accessories(equipment?.title, android)

      const ref = {
        date,
        job: b.character_class,
        level: b.character_level,
        stats: s,
        equipment,
        worn: equipment?.item_equipment,
      }
      references.set(date, ref)
      records.unshift({
        date,
        live,
        accessories: pack(extra),
        androidAvailable: !!android,
        sets: [0, 1, 2, 3].map((n) =>
          pack(
            n === 0
              ? equipment?.item_equipment
              : equipment?.['item_equipment_preset_' + n],
          ),
        ),

        preset: Number(equipment?.preset_no) || null,
        avatar: registerAvatar(b.character_image),
        job: b.character_class,
        world: b.world_name,
        level: b.character_level,
        exp: b.character_exp_rate,
        attributes: measuredStats(s),
        power,
      })
      const latest = records.at(-1)
      // 이전 6일의 보정 자료는 로컬 캐시만 읽는다. 외부 호출을 추가하지 않는다.
      if (live && api.cached && equipment) {
        for (let offset = 1; offset <= 6; offset++) {
          const day = new Date(Date.parse(date) - offset * 86400000)
            .toISOString()
            .slice(0, 10)
          if (createdDate && day < createdDate) break
          const past = { ocid: id.ocid, date: day }
          const [basic, stats, gear] = await Promise.all(
            ['basic', 'stat', 'item-equipment'].map((p) =>
              api.cached('character/' + p, past),
            ),
          )
          if (basic && stats && gear)
            references.set(day, {
              date: day,
              job: basic.character_class,
              level: basic.character_level,
              stats,
              equipment: gear,
              worn: gear.item_equipment,
            })
        }
      }
      publish({
        completed,
        total,
        // 분류 전까지 전투력과 장비 번호는 미리보기에도 보내지 않는다.
        preview: { name, date: latest.date, level: latest.level },
      })
    }
    if (partial && !records.length)
      throw new ServiceError(
        'limit',
        '넥슨 조회 한도에 도달했어요. 잠시 후 다시 검색해 주세요.',
      )
    if (!records.length)
      throw new ServiceError('missing', '이 기간에 조회 가능한 기록이 없어요.')
    // 같은 검색에서 확인한 이전 날짜의 보스 장비도 다음 날 판정에 쓸 수 있게 한다.
    const visible = createCatalogue()
    const cards = []
    // 캐시의 장비도 똑같은 용도 판정을 통과해야 한다.
    const pastBoss = [...references.values()].filter(
      (ref) => classifyEquipment(ref.equipment).role === 'boss',
    )
    let supportBlocked = partial
    // 같은 날짜의 네 응답을 재사용해 여러 후보가 같은 과거 착용일을 참조해도 한 번만 읽는다.
    const supportByDate = new Map()
    async function loadSupport(date, live = false) {
      if (supportByDate.has(date)) return supportByDate.get(date)
      const params = live ? { ocid: id.ocid } : { ocid: id.ocid, date }
      const data = await Promise.all(
        paths.map(async (path) => {
          try {
            if (supportBlocked)
              return live ? null : await api.cached?.(path, params)
            return await api(path, params, live ? fetchedAt : undefined)
          } catch (error) {
            // 보조 데이터 누락은 기본 검색을 중단하지 않는다. 호출 한도 후에는 캐시만 읽는다.
            if (error.reason === 'limit') supportBlocked = true
            return null
          }
        }),
      )
      const ref = references.get(date)
      const support = chooseSupport(data, ref.stats, ref.job)
      supportByDate.set(date, support)
      return support
    }
    let previous = null,
      adminRow
    for (const row of records) {
      previous = await dailyRecords(store, id.ocid, row, catalogue, previous)
      // 시간순으로 이미 확인된 보스 착용일만 보정에 쓴다. 미래 정보와 계산치는 제외한다.
      const { stats, equipment } = references.get(row.date)
      const calculation = {
        ...row,
        powers: compare(stats, equipment, row.job, row.level),
      }
      const past = pastBoss.filter((ref) => ref.date < row.date)
      refinePower(calculation, equipment, past)
      // 실측이 없고 보스 후보가 있는 날에만 조회한다. 장비와 같은 날짜의 프리셋만 비교한다.
      const candidate = bossEstimate(row, calculation)
      if (candidate && previous?.date !== row.date) {
        const support = await loadSupport(row.date, row.live)
        calculation.models = {}
        const adjusted = compare(
          stats,
          equipment,
          row.job,
          row.level,
          support,
          calculation.models,
        )
        for (const [i, ref] of (calculation.references || []).entries()) {
          if (
            row.roles[i] === 'boss' &&
            needsReview(
              calculation.powers[i],
              adjusted[i],
              ref,
              support.choices,
            )
          ) {
            ref.mixed = mixedSupport(await loadSupport(ref.date))
          }
        }
        calculation.support = support.choices
        calculation.powers = calculation.powers.map((power, i) =>
          row.roles[i] === 'boss' && row.preset !== i + 1
            ? combinePower(
                power,
                adjusted[i],
                calculation.references?.[i],
                support.choices,
              )
            : power,
        )
      }
      const selected = displayBoss(row, previous, calculation, catalogue)
      // 직업·레벨이 같고 6일 안에 1~2부위만 바뀌었다면 사냥 장비 전체를 역산하지 않는다.
      // refinePower가 검증한 과거 보스 원본에서 변경 부위만 교체해 스탯을 다시 구한다.
      // 전투력은 보조 효과를 고려한 combinePower 결과를 그대로 유지한다.
      if (selected?.calculated && selected.referenceDate) {
        const ref = references.get(selected.referenceDate)
        if (ref?.worn?.length) {
          const models = {}
          compare(
            ref.stats,
            {
              preset_no: 1,
              item_equipment: ref.worn,
              item_equipment_preset_2: selected.items,
            },
            row.job,
            row.level,
            null,
            models,
          )
          if (models[2]) selected.attributes = models[2]
        }
      }
      const card = bossCard(row, selected, visible.pack)
      // 구버전 DB에 장비와 전투력만 남은 경우 같은 구성·전투력의 실제 과거 스탯을
      // 참고용으로만 연결한다. 오늘 실측으로 저장하지 않고 별도 날짜를 공개한다.
      if (card.bossDate && !card.attributes) {
        const source = cards.findLast(
          (c) =>
            c.attributes &&
            c.bossDate &&
            !c.attributeDate &&
            c.bossDate < card.bossDate &&
            c.power === card.power &&
            c.job === card.job &&
            c.level === card.level &&
            c.preset === card.preset &&
            distance(
              c.sets[0].map((i) => visible.catalogue[i]),
              selected.items,
            ) === 0,
        )
        if (source) {
          card.attributeDate = source.bossDate
          card.attributes = source.attributes
        }
      }
      // 상세 조회는 검색 결과에 있는 날짜와 캐릭터로 한정한다. 원본 식별자는 공개하지 않는다.
      if (registerSpec)
        card.specId = registerSpec(id.ocid, card, selected?.items, fetchedAt)
      cards.push(card)
      adminRow = calculation
    }
    // 관리자에게만 최근 검색 시점의 실제 착용값과 미착용 후보 추정값을 남긴다.
    // 관측한 보스 최고값은 별도 기록이다. 관리 집계 장애가 일반 검색을 막지 않게 한다.
    if (store?.remember) {
      const latest = records.at(-1)
      // 실착이 보스가 아닌 경우에만 미착용 보스 후보 중 가장 높은 계산값을 따로 저장한다.
      const comparison = bossEstimate(latest, adminRow)
      try {
        await store.remember(
          id.ocid,
          profile.character_name || name,
          profile.world_name,
          profile.character_class,
          latest,
          comparison ?? null,
          // 전체 프리셋 계산표는 관리자에게만 제공한다. 공개 카드는 선택한 보스 한 건만 받는다.
          adminRow.powers.map((power, i) => ({
            power,
            actual: i + 1 === latest.preset,
            role: latest.roles[i],
            date: adminRow.references?.[i]?.mixed
              ? null
              : adminRow.references?.[i]?.date,
            support:
              latest.roles[i] === 'boss' && latest.preset !== i + 1
                ? adminRow.support
                : undefined,
          })),
          cards.at(-1),
          fetchedAt,
        )
      } catch {
        console.warn('관리자 검색 기록 저장 실패')
        await store.count('db')
      }
    }
    return {
      catalogue: visible.catalogue,
      fetchedAt,
      refreshAt,
      serverNow: clock(),
      partial,
      latestMissing: !records.at(-1).live,
      requestedCount: total,
      createdDate,
      shortHistory: total < dates.length,
      name,
      world: profile.world_name,
      job: profile.character_class,
      avatar: records.at(-1).avatar,
      records: cards,
    }
  }
}
