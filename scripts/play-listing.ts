// Google Play listing upload: npm run play-listing [-- --commit] [--tablet] [<folder> ...]
// Sends the store texts of assets/store/listing/<folder>/ (title, short and full description) and the pictures of
// `npm run store-screenshots` (phone screenshots, feature graphic; with --tablet also the iPad ones as 10-inch tablet
// screenshots) to every Play language of PLAY_LANGUAGES, in one edit of the Google Play Developer API. Without
// --commit it only prints what would change and throws the edit away. Pictures already in Play (same SHA-256, same
// order) are not sent again; every language shows the default language's promo video (there is one, in English), so
// a new link set there in Play Console reaches them all with the next run. Signs in with a service
// account key (JSON) kept outside the project: PLAY_SERVICE_ACCOUNT, else ~/.keystores/keen-eye-play-api.json; the
// account needs "Manage store presence" for the app in Play Console → Users and permissions. No dependencies.
import { createHash, createSign } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'

const PACKAGE = 'com.northlab.keeneye'
const LISTING = 'assets/store/listing'
const PICTURES = 'store-screenshots'
const KEY_FILE = process.env.PLAY_SERVICE_ACCOUNT ?? `${homedir()}/.keystores/keen-eye-play-api.json`
const HOST = 'https://androidpublisher.googleapis.com'
const APP = `/androidpublisher/v3/applications/${PACKAGE}`

/** Play languages each listing folder is sent to (assets/store/listing/README.md, "Language codes"). */
const PLAY_LANGUAGES: Record<string, string[]> = {
  ar: ['ar'], bg: ['bg'], bn: ['bn-BD'], cs: ['cs-CZ'], da: ['da-DK'], de: ['de-DE'], el: ['el-GR'],
  en: ['en-US', 'en-GB', 'en-AU', 'en-CA', 'en-IN'], es: ['es-ES', 'es-419', 'es-US'], fi: ['fi-FI'], fil: ['fil'],
  fr: ['fr-FR', 'fr-CA'], he: ['iw-IL'], hi: ['hi-IN'], hr: ['hr'], hu: ['hu-HU'], hy: ['hy-AM'], id: ['id'],
  it: ['it-IT'], ja: ['ja-JP'], ka: ['ka-GE'], kk: ['kk'], ko: ['ko-KR'], lt: ['lt'], ms: ['ms', 'ms-MY'], nb: ['no-NO'],
  nl: ['nl-NL'], pl: ['pl-PL'], pt: ['pt-BR', 'pt-PT'], ro: ['ro'], ru: ['ru-RU'], sk: ['sk'], sl: ['sl'], sv: ['sv-SE'], th: ['th'],
  tr: ['tr-TR'], uk: ['uk'], ur: ['ur'], vi: ['vi'], zh: ['zh-CN'], 'zh-Hant': ['zh-TW', 'zh-HK'],
}

const args = process.argv.slice(2)
const commit = args.includes('--commit')
const tablet = args.includes('--tablet')
const folders = readdirSync(LISTING, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort()
const unmapped = folders.filter((f) => !PLAY_LANGUAGES[f])
if (unmapped.length) throw new Error(`No Play language for ${unmapped.join(', ')}: add it to PLAY_LANGUAGES`)
const chosen = args.filter((a) => !a.startsWith('--'))
const unknown = chosen.filter((f) => !folders.includes(f))
if (unknown.length) throw new Error(`No listing folder ${unknown.join(', ')}`)

// --- Sign-in: a service account's JWT exchanged for an access token -----------------------------------------------

const base64url = (data: string | Buffer) => Buffer.from(data).toString('base64url')

async function signIn(): Promise<{ value: string; expires: number }> {
  if (!existsSync(KEY_FILE)) throw new Error(`No service account key at ${KEY_FILE} (or set PLAY_SERVICE_ACCOUNT)`)
  const key = JSON.parse(readFileSync(KEY_FILE, 'utf8')) as { client_email: string; private_key: string; token_uri?: string }
  const audience = key.token_uri ?? 'https://oauth2.googleapis.com/token'
  const now = Math.floor(Date.now() / 1000)
  const unsigned = `${base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${base64url(
    JSON.stringify({ iss: key.client_email, scope: 'https://www.googleapis.com/auth/androidpublisher', aud: audience, iat: now, exp: now + 3600 }),
  )}`
  const signature = createSign('RSA-SHA256').update(unsigned).sign(key.private_key)
  const response = await fetch(audience, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${base64url(signature)}` }),
  })
  if (!response.ok) throw new Error(`Sign-in failed: ${response.status} ${await response.text()}`)
  const { access_token, expires_in } = (await response.json()) as { access_token: string; expires_in: number }
  return { value: access_token, expires: Date.now() + expires_in * 1000 }
}

// A token lasts an hour and a full upload can take longer: sign in again 5 minutes before it runs out.
let token = signIn()
async function accessToken(): Promise<string> {
  if ((await token).expires - Date.now() < 5 * 60_000) token = signIn()
  return (await token).value
}

/** One API call; `null` for 404 when `missingOk` (a language Play doesn't have yet). */
async function api<T>(method: string, path: string, options: { body?: unknown; png?: Buffer; missingOk?: boolean } = {}): Promise<T | null> {
  const upload = options.png !== undefined
  const response = await fetch(`${HOST}${upload ? '/upload' : ''}${APP}${path}${upload ? '?uploadType=media' : ''}`, {
    method,
    headers: {
      Authorization: `Bearer ${await accessToken()}`,
      ...(upload ? { 'Content-Type': 'image/png' } : options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: upload ? new Uint8Array(options.png!) : options.body !== undefined ? JSON.stringify(options.body) : undefined,
  })
  if (response.status === 404 && options.missingOk) return null
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
  const text = await response.text()
  return (text ? JSON.parse(text) : {}) as T
}

// --- The edit -----------------------------------------------------------------------------------------------------

interface Listing { language: string; title?: string; shortDescription?: string; fullDescription?: string; video?: string }
interface Image { sha256?: string }

const edit = (await api<{ id: string }>('POST', '/edits'))!.id
const at = (path: string) => `/edits/${edit}${path}`
const details = (await api<{ defaultLanguage: string }>('GET', at('/details')))!
const current = new Map(((await api<{ listings?: Listing[] }>('GET', at('/listings')))!.listings ?? []).map((l) => [l.language, l]))
const defaultVideo = current.get(details.defaultLanguage)?.video ?? ''

const read = (folder: string, file: string) => readFileSync(`${LISTING}/${folder}/${file}`, 'utf8').trim()
const pngs = (dir: string) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.png')).sort().map((f) => `${dir}/${f}`) : [])
const sha256 = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex')

// Languages go up a few at a time (the pictures are ~400 MB in all); a language's pictures stay in order.
const UPLOADS_AT_ONCE = 4
const queue: (() => Promise<void>)[] = []
let changes = 0
for (const folder of chosen.length ? chosen : folders) {
  const pictures: [type: string, files: string[]][] = [
    ['phoneScreenshots', pngs(`${PICTURES}/play-phone/${folder}`)],
    ['featureGraphic', pngs(`${PICTURES}/feature-graphic`).filter((f) => f.endsWith(`/${folder}.png`))],
    ...(tablet ? ([['tenInchScreenshots', pngs(`${PICTURES}/ios-ipad-13/${folder}`)]] as [string, string[]][]) : []),
  ]
  for (const [type, files] of pictures) if (!files.length) throw new Error(`${folder}: no ${type} pictures (npm run store-screenshots)`)
  for (const language of PLAY_LANGUAGES[folder]) queue.push(() => sendLanguage(folder, language, pictures))
}
await Promise.all(Array.from({ length: UPLOADS_AT_ONCE }, async () => {
  for (let next = queue.shift(); next; next = queue.shift()) await next()
}))

async function sendLanguage(folder: string, language: string, pictures: [type: string, files: string[]][]) {
  const was = current.get(language)
  const listing: Listing = {
    language,
    title: read(folder, 'title.txt'),
    shortDescription: read(folder, 'short-description.txt'),
    fullDescription: read(folder, 'description.txt'),
    video: defaultVideo,
  }
  const notes: string[] = []
  const fields = (['title', 'shortDescription', 'fullDescription', 'video'] as const).filter((f) => (was?.[f] ?? '') !== listing[f])
  if (fields.length) {
    notes.push(was ? `text: ${fields.join(', ')}` : 'new language')
    if (commit) await api('PUT', at(`/listings/${language}`), { body: listing })
  }
  for (const [type, files] of pictures) {
    const remote = was ? ((await api<{ images?: Image[] }>('GET', at(`/listings/${language}/${type}`), { missingOk: true }))?.images ?? []) : []
    const local = files.map(sha256)
    if (remote.length === local.length && remote.every((image, i) => image.sha256 === local[i])) continue
    notes.push(`${type}: ${remote.length} → ${local.length}`)
    if (commit) {
      await api('DELETE', at(`/listings/${language}/${type}`))
      for (const file of files) await api('POST', at(`/listings/${language}/${type}`), { png: readFileSync(file) })
    }
  }
  if (notes.length) {
    changes++
    console.log(`${language.padEnd(7)} ${notes.join('; ')}`)
  }
}

if (!changes) {
  console.log('Nothing to change: Play already has these texts and pictures.')
  await api('DELETE', at(''))
} else if (!commit) {
  console.log(`\n${changes} languages would change. Nothing was sent: run again with --commit to send them.`)
  await api('DELETE', at(''))
} else {
  try {
    await api('POST', at(':commit'))
    console.log(`\nSent: ${changes} languages. Play reviews listing changes before they show.`)
  } catch (error) {
    // Apps whose changes wait for "Send for review" in Play Console must commit without sending.
    if (!String(error).includes('changesNotSentForReview')) throw error
    await api('POST', at(':commit?changesNotSentForReview=true'))
    console.log(`\nSaved: ${changes} languages. Send them for review in Play Console → Publishing overview.`)
  }
}
