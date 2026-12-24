// 넥슨의 날짜별 응답을 카드용 기록으로 조립한다. 통신과 이미지 등록은 호출자가 주입한다.
import { compare, readPower } from './power.mjs'
import { ServiceError } from './service-error.mjs'

// 테스트에서는 시각을 밀리초 단위로 지정해 월말과 한국 시간 경계를 확인한다.
export function recordDates(annual, now = Date.now()) {
  // 전일 데이터가 한국 시간 02시에 열리므로 UTC+9에서 두 시간을 뺀다.
  const end = new Date(now + 7 * 3600000 - 86400000)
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
    } else d.setUTCDate(end.getUTCDate() + i - 6)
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

export function createLookup(api, registerAvatar) {
  return async function lookup(name, dates, publish = () => {}) {
    const id = await api('id', { character_name: name })
    if (!id?.ocid)
      throw new ServiceError(
        'missing',
        '캐릭터를 찾지 못했어요. 닉네임을 확인해 주세요.',
      )

    const records = []
    const { catalogue, pack } = createCatalogue()
    let profile,
      partial = false
    // 최신 기록을 먼저 보여 주고 나머지를 불러온다. 반환 순서는 항상 과거부터다.
    let completed = 0
    for (const date of [...dates].reverse()) {
      // 한도에 걸려도 이미 수집한 날짜는 보존한다. 이후 날짜는 DB에 있으면 읽고,
      // 이번 검색에서 추가 네트워크 요청은 하지 않는다.
      const read = partial ? api.cached : api
      if (!read) break
      const day = await Promise.all([
        ...['basic', 'stat', 'item-equipment'].map((p) =>
          read('character/' + p, { ocid: id.ocid, date }),
        ),
        // 안드로이드 프리셋은 일반 장비 번호와 별개다. 그날의 실제 동행 정보를 쓴다.
        read('character/android-equipment', { ocid: id.ocid, date }).catch(
          () => null,
        ),
      ]).catch((error) => {
        if (error.reason !== 'limit') throw error
        partial = true
        return []
      })
      const [b, s, equipment, android] = day
      completed++
      if (!b?.character_level || (partial && (!s || !equipment))) {
        publish({ completed, total: dates.length })
        continue
      }
      profile ??= b

      const power = readPower(s)
      const extra = accessories(equipment?.title, android)
      records.unshift({
        date,
        accessories: pack(extra),
        androidAvailable: !!android,
        sets: [0, 1, 2, 3].map((n) =>
          pack(
            n === 0
              ? equipment?.item_equipment
              : equipment?.['item_equipment_preset_' + n],
          ),
        ),
        powers: compare(s, equipment, b.character_class, b.character_level),
        preset: Number(equipment?.preset_no) || null,
        avatar: registerAvatar(b.character_image),
        job: b.character_class,
        world: b.world_name,
        level: b.character_level,
        exp: b.character_exp_rate,
        power,
      })
      publish({
        completed,
        total: dates.length,
        preview:
          records.length === 1
            ? { name, date, level: b.character_level, power }
            : undefined,
      })
    }
    if (partial && !records.length)
      throw new ServiceError(
        'limit',
        '넥슨 조회 한도에 도달했어요. 잠시 후 다시 검색해 주세요.',
      )
    if (!records.length)
      throw new ServiceError('missing', '이 기간에 조회 가능한 기록이 없어요.')
    return {
      catalogue,
      partial,
      requestedCount: dates.length,
      name,
      world: profile.world_name,
      job: profile.character_class,
      avatar: records.at(-1).avatar,
      records,
    }
  }
}
