// 넥슨 응답은 공개 디렉터리 밖에 압축 저장한다. 원본 이미지 주소도 다시 등록되므로
// 서버가 재시작되어도 이전 프로세스에서 만든 임시 외형 경로에 의존하지 않는다.
import { createHash } from 'node:crypto'
import { operations, identity, lifetime } from './operations.mjs'
import { gzip, gunzip } from 'node:zlib'
import { promisify } from 'node:util'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
const compress = promisify(gzip),
  expand = promisify(gunzip)

// 두 DB는 같은 테이블과 만료 규칙을 쓴다. 실행 중인 서비스의 다른 테이블은 건드리지 않는다.
export async function openStore({ url = process.env.DATABASE_URL, file } = {}) {
  let execute, query, close, ops
  if (url) {
    const { Pool } = await import('pg')
    const pool = new Pool({
      connectionString: url,
      max: 4,
      // 무료 운영 DB가 유휴 상태에서 깨어나는 시간도 기다린다. 단위는 밀리초다.
      connectionTimeoutMillis: process.env.RENDER === 'true' ? 12000 : 3000,
      query_timeout: 5000,
    })
    pool.on('error', () =>
      console.warn('PostgreSQL 연결을 다시 확인해 주세요.'),
    )
    execute = async (sql, args) => (await pool.query(sql, args)).rows[0]
    query = async (sql, args) => (await pool.query(sql, args)).rows
    close = () => pool.end()
  } else {
    const { DatabaseSync } = await import('node:sqlite')
    if (!file) {
      const dir = new URL('./.cache/', import.meta.url)
      await mkdir(dir, { recursive: true })
      file = fileURLToPath(new URL('moments.sqlite', dir))
    }
    const db = new DatabaseSync(file)
    db.exec('PRAGMA busy_timeout=3000')
    query = (sql, args = []) =>
      db.prepare(sql.replace(/\$\d+/g, '?')).all(...args)
    execute = (sql, args = []) =>
      db.prepare(sql.replace(/\$\d+/g, '?')).get(...args)
    close = () => db.close()
  }
  try {
    await execute(
      'CREATE TABLE IF NOT EXISTS moments_api_cache (id TEXT PRIMARY KEY, expires BIGINT NOT NULL, payload BYTEA NOT NULL)',
    )
    await execute(
      'CREATE INDEX IF NOT EXISTS moments_cache_expiry ON moments_api_cache(expires)',
    )
    await execute('DELETE FROM moments_api_cache WHERE expires <= $1', [
      Date.now(),
    ])
    // 검색 캐시와 분리한다. 캐시 만료나 재시작으로 그날의 실제 최고 기록이 사라지면 안 된다.
    // 닉네임이 바뀌어도 같은 캐릭터를 찾을 수 있게 OCID의 해시만 키에 사용한다.
    await execute(`CREATE TABLE IF NOT EXISTS moments_daily_power (
      character_key TEXT NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL,
      power BIGINT NOT NULL, gear BYTEA NOT NULL,
      PRIMARY KEY(character_key,day,kind))`)
    ops = await operations(execute, query, !!url)
  } catch (e) {
    await close()
    throw e
  }
  let writes = 0
  return {
    ...ops,
    // 카드 날짜보다 과거인 보스 기록만 읽는다. 미래 장비로 과거를 판별하지 않는다.
    async priorBoss(ocid, day, accept = () => true) {
      // 보관 기한은 수집 시각 기준이다. 연간 검색으로 저장된 오래된 착용일도 후보에 넣는다.
      // 구버전에서 보스로 분류했던 세팅이 기준을 통과하지 못하면 그 전 기록도 확인한다.
      let before = day
      while (before) {
        const row = await execute(
          "SELECT day,gear FROM moments_daily_power WHERE character_key=$1 AND kind='boss' AND day<$2 AND expires>$3 ORDER BY day DESC LIMIT 1",
          [identity(ocid), before, Date.now()],
        )
        if (!row) break
        const record = JSON.parse((await expand(row.gear)).toString())
        if (accept(record)) return { ...record, date: row.day }
        before = row.day
      }
      return null
    },
    // 종류별 최고 전투력과 그 시점의 장비를 한 번에 교체한다. 동시에 낮은 값이
    // 뒤늦게 도착해도 DB에서 직접 비교하므로 기존 최고값을 덮어쓰지 않는다.
    async dailyPower(ocid, day, kind, sample, accept) {
      const key = [identity(ocid), day, kind]
      if (sample && Number.isSafeInteger(sample.power) && sample.power >= 0) {
        const bytes = await compress(JSON.stringify(sample))
        await execute(
          `INSERT INTO moments_daily_power(character_key,day,kind,power,gear,expires)
          VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(character_key,day,kind)
          DO UPDATE SET power=excluded.power,gear=excluded.gear,expires=excluded.expires
          WHERE excluded.power>moments_daily_power.power OR moments_daily_power.expires<=$7`,
          [...key, sample.power, bytes, Date.now() + lifetime, Date.now()],
        )
      }
      const readRecord = () =>
        execute(
          'SELECT gear FROM moments_daily_power WHERE character_key=$1 AND day=$2 AND kind=$3 AND expires>$4',
          [...key, Date.now()],
        )
      const row = await readRecord()
      if (!row) return null
      const found = JSON.parse((await expand(row.gear)).toString())
      // 스탯이 없던 구버전 최고 기록은 동일한 실착을 다시 확인할 때만 보강한다.
      // 아래 조건부 UPDATE가 중간에 올라온 더 높은 전투력의 덮어쓰기를 막는다.
      const enrich =
        sample?.attributes &&
        !found.attributes &&
        sample.power === found.power &&
        sample.preset === found.preset &&
        (!found.role || sample.role === found.role) &&
        JSON.stringify(sample.items) === JSON.stringify(found.items) &&
        (!accept || accept(sample))
      if (
        !enrich &&
        (!sample ||
          !accept ||
          accept(found) ||
          kind !== 'boss' ||
          !Number.isSafeInteger(sample.power) ||
          sample.power < 0)
      )
        return found
      // 구버전 오판이 더 높은 경우에도 새 보스 기록을 저장한다. 읽은 장비가 그대로일 때만
      // 교체해 동시 요청의 새 최고값을 보호한다. 전체 최고 원본은 별도 행에서 유지한다.
      await execute(
        'UPDATE moments_daily_power SET power=$1,gear=$2,expires=$3 WHERE character_key=$4 AND day=$5 AND kind=$6 AND gear=$7',
        [
          sample.power,
          await compress(JSON.stringify(sample)),
          Date.now() + lifetime,
          ...key,
          row.gear,
        ],
      )
      const updated = await readRecord()
      return updated
        ? JSON.parse((await expand(updated.gear)).toString())
        : null
    },
    async get(id) {
      const row = await execute(
        'SELECT payload FROM moments_api_cache WHERE id=$1 AND expires>$2',
        [id, Date.now()],
      )
      return row ? JSON.parse((await expand(row.payload)).toString()) : null
    },
    async put(id, value, ttl) {
      const bytes = await compress(JSON.stringify(value))
      await execute(
        'INSERT INTO moments_api_cache(id,expires,payload) VALUES($1,$2,$3) ON CONFLICT(id) DO UPDATE SET expires=excluded.expires,payload=excluded.payload',
        [id, Date.now() + ttl, bytes],
      )
      // 64회 쓰기마다 만료분과 오래된 초과분을 정리한다. 검색 횟수에 비례해 무한히 커지지 않는다.
      if (++writes % 64 === 0) {
        await execute(
          'DELETE FROM moments_api_cache WHERE expires<=$1 OR id IN (SELECT id FROM moments_api_cache ORDER BY expires DESC LIMIT 1000000 OFFSET 4096)',
          [Date.now()],
        )
      }
    },
    close,
  }
}

// 날짜·캐릭터·API별로 요청을 합쳐 주간/연간 검색의 겹치는 날짜까지 공유한다.
// 닉네임 매핑은 15분, 과거 기록은 24시간 보관한다. 날짜가 없는 최신 조회는
// search-policy.mjs가 한국 날짜와 OCID를 기준으로 5분간 한 묶음으로 관리한다.
export function cachedApi(api, store) {
  const pending = new Map()
  let warned = false
  function warn() {
    if (!warned)
      console.warn(
        '캐시 읽기/쓰기를 건너뜁니다. DB 연결과 저장 공간을 확인하세요.',
      )
    warned = true
  }
  const key = (path, params) =>
    createHash('sha256')
      .update(JSON.stringify(['v1', path, params]))
      .digest('hex')
  function request(path, params, snapshot) {
    // 보조 프리셋은 장비 조회 시각별로 5분간 재사용한다. 시각은 캐시 키에만 넣고 넥슨에는 보내지 않는다.
    const live =
      !params.date &&
      (path.startsWith('character/') || path.startsWith('user/')) &&
      snapshot == null
    const id = key(path, snapshot == null ? params : { ...params, snapshot })
    if (pending.has(id)) return pending.get(id)
    const task = (async () => {
      const hit = !live && (await store?.get(id).catch(warn))
      if (hit) return hit
      const data = await api(path, params)
      if (data && !live)
        await store
          ?.put(
            id,
            data,
            snapshot != null ? 300000 : path === 'id' ? 900000 : 86400000,
          )
          .catch(warn)
      return data
    })().finally(() => pending.delete(id))
    pending.set(id, task)
    return task
  }
  // 호출 제한이 발생한 뒤에도 기존 날짜를 읽을 수 있게 네트워크 없는 경로를 제공한다.
  request.cached = async (path, params) =>
    store?.get(key(path, params)).catch(warn)
  return request
}
