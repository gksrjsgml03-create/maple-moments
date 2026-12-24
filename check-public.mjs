// Git으로 공개할 파일과 커밋을 검사한다. 오류에도 비밀번호나 일치한 본문은 출력하지 않는다.
// 로컬 .env의 실제 값과 일반적인 토큰 패턴을 대조하는 보조 장치다.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'

const git = (...args) =>
  execFileSync('git', args, {
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
const seen = new Set()
const secrets = new Set()
let failed = false
function block(reason) {
  failed = true
  console.error('공개 검사 중단 · ' + reason)
}

// 사용자명과 전체 연결 문자열을 로그에 남기지 않고 URL 인코딩 전후의 암호를 비교한다.
function loadSecrets() {
  if (!existsSync('.env')) return
  const env = parseEnv(readFileSync('.env', 'utf8'))
  if (env.NEXON_API_KEY) secrets.add(env.NEXON_API_KEY)
  if (env.DATABASE_URL) {
    const { password } = new URL(env.DATABASE_URL)
    secrets.add(env.DATABASE_URL)
    if (password) {
      secrets.add(password)
      secrets.add(decodeURIComponent(password))
    }
  }
}
function sensitive(bytes) {
  for (const value of secrets) if (bytes.includes(value)) return true
  if (bytes.includes(0)) return false
  // 문서에 적힌 한글 예제만 예외로 둔다. 실제 로컬 값은 위에서 먼저 대조한다.
  const text = bytes.toString().replaceAll('DATABASE_URL=postgresql://계정:비밀번호@127.0.0.1:5432/데이터베이스','')
  return (
    /(?:gh[pousr]_[a-zA-Z0-9]{30,}|github_pat_[a-zA-Z0-9_]{25,}|-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----|[A-Z]:[\\/]Users[\\/]|\/home\/[^/\s]+\/)/i.test(
      text,
    ) ||
    /^\s*(?:export\s+)?(?:NEXON_API_KEY|DATABASE_URL)\s*=\s*["']?[^\s"'#]+/im.test(
      text,
    ) ||
    /postgres(?:ql)?:\/\/[^:\s/]+:[^@\s]+@/i.test(
      text.replaceAll('계정:비밀번호@', '').replaceAll('사용자:비밀번호@', ''),
    )
  )
}

// 같은 파일이 여러 커밋에 있어도 내용은 한 번만 읽되, 경로는 이름 변경까지 검사한다.
function files(ref) {
  const list = ref
    ? git('ls-tree', '-rz', ref)
    : git('ls-files', '--stage', '-z')
  for (const line of list.toString().split('\0').filter(Boolean)) {
    const split = line.indexOf('\t')
    const path = line.slice(split + 1)
    const oid = line.slice(0, split).split(' ')[ref ? 2 : 1]
    if (
      path !== '.env.example' &&
      /(^|\/)(?:\.env(?:\..*)?|\.cache|\.npmrc|\.pgpass|node_modules|영상)(?:\/|$)|\.(?:sqlite.*|db|bundle|key|pem|p12|pfx|dump|backup|log|mp4)$/i.test(
        path,
      )
    ) {
      block('로컬 설정 또는 백업 파일이 포함되어 있습니다.')
    }
    if (seen.has(oid)) continue
    seen.add(oid)
    if (sensitive(git('cat-file', 'blob', oid)))
      block(
        '민감한 값 또는 개인 경로가 감지되었습니다. Git 객체 ' +
          oid.slice(0, 10),
      )
  }
}
function history(ref) {
  // 전송할 커밋의 부모까지 확인해 과거에 추가했다가 지운 민감 정보도 검사한다.
  const commits = git('rev-list', ref).toString().trim().split('\n')
  for (const id of commits) {
    const meta = git('cat-file', 'commit', id)
    const identities = meta
      .toString()
      .split('\n\n')[0]
      .split('\n')
      .filter((line) => /^(author|committer) /.test(line))
    if (
      identities.some((line) => !/@users\.noreply\.github\.com> /.test(line)) ||
      sensitive(meta)
    )
      block('작성자 이메일 또는 커밋 메시지 확인 필요 · ' + id.slice(0, 8))
    files(id)
  }
}
try {
  loadSecrets()
  const mode = process.argv[2]
  if (mode === 'staged') {
    for (const role of ['GIT_AUTHOR_IDENT', 'GIT_COMMITTER_IDENT'])
      if (!git('var', role).toString().includes('@users.noreply.github.com> '))
        block('GitHub 비공개 이메일 설정 필요')
    files()
  } else if (mode === 'push') {
    for (const line of readFileSync(0, 'utf8').split('\n').filter(Boolean)) {
      const oid = line.split(' ')[1]
      if (/^0+$/.test(oid)) continue
      if (git('cat-file', '-t', oid).toString().trim() === 'tag') {
        const tag = git('cat-file', 'tag', oid)
        if (
          sensitive(tag) ||
          /^tagger (?!.*@users\.noreply\.github\.com> )/m.test(tag.toString())
        )
          block('태그 정보 확인 필요')
      }
      history(oid)
    }
  } else history('HEAD')
  if (!failed) console.log('공개 검사 통과 · 파일 객체 ' + seen.size + '개')
} catch {
  block('환경 설정 또는 Git 객체를 읽지 못했습니다.')
}
if (failed) process.exitCode = 1
