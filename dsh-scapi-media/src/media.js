/**
 * Where generated media lands.
 *
 * SCAPI result URLs are signed and expire, so a finished task must be downloaded
 * immediately and referred to by its local path afterwards.
 */
import fs from 'node:fs'
import path from 'node:path'

const EXT_BY_TYPE = [
  [/^image\/png/i, 'png'],
  [/^image\/jpe?g/i, 'jpg'],
  [/^image\/webp/i, 'webp'],
  [/^image\/gif/i, 'gif'],
  [/^image\/svg/i, 'svg'],
  [/^video\/mp4/i, 'mp4'],
  [/^video\/webm/i, 'webm'],
  [/^video\/quicktime/i, 'mov'],
]

function extensionFor(url, contentType) {
  for (const [pattern, ext] of EXT_BY_TYPE) {
    if (pattern.test(contentType ?? '')) return ext
  }
  const fromUrl = String(url).split('?')[0].match(/\.([a-z0-9]{2,5})$/i)
  if (fromUrl) return fromUrl[1].toLowerCase()
  return 'bin'
}

/** Keep a project name from escaping the output directory. */
export function safeSegment(value, fallback) {
  const raw = String(value ?? '').trim()
  if (raw.length === 0) return fallback
  const cleaned = raw
    .replace(/[^\w.\-]+/g, '-')  // collapse anything outside the safe set
    .replace(/\.{2,}/g, '.')     // no dot runs, so no ".." can survive
    .replace(/^[.\-]+|[.\-]+$/g, '') // no leading or trailing dots/dashes
    .replace(/-+/g, '-')
  if (cleaned.length === 0 || cleaned === '.' || cleaned === '..') return fallback
  return cleaned.slice(0, 64)
}

/**
 * Save downloaded bytes under <workspace>/<outputDir>/<project>/<name>.<ext>.
 * @returns {{ relativePath: string, absolutePath: string, bytes: number }}
 */
export function saveMedia({ workspaceDir, outputDir, project, name, buffer, url, contentType }) {
  const ext = extensionFor(url, contentType)
  const folder = path.join(workspaceDir, safeSegment(outputDir, 'scapi'), safeSegment(project, 'default'))
  fs.mkdirSync(folder, { recursive: true })
  const fileName = `${safeSegment(name, 'asset')}.${ext}`
  const absolutePath = path.join(folder, fileName)
  fs.writeFileSync(absolutePath, buffer)
  return {
    relativePath: path.relative(workspaceDir, absolutePath).split(path.sep).join('/'),
    absolutePath,
    bytes: buffer.length,
  }
}

/** Content type by file extension, for serving a saved artifact back. */
const TYPE_BY_EXT = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
}

/**
 * Read one previously saved artifact for the preview dialog.
 *
 * The caller supplies a workspace-relative path that came from this plugin's own
 * call log, but a path is still untrusted input: it is resolved and then checked
 * to be inside the output directory, so a crafted value cannot read elsewhere.
 *
 * @returns {Promise<{buffer: Buffer, contentType: string} | null>}
 */
export async function readSavedMedia({ workspaceDir, outputDir, relativePath }) {
  if (typeof relativePath !== 'string' || relativePath.length === 0) return null
  const root = path.resolve(workspaceDir, safeSegment(outputDir, 'scapi'))
  const absolute = path.resolve(workspaceDir, relativePath)
  // Confine to the plugin's own output directory.
  const relative = path.relative(root, absolute)
  if (relative.length === 0 || relative.startsWith('..') || path.isAbsolute(relative)) return null

  let buffer
  try {
    const stat = await fs.promises.stat(absolute)
    // A preview has no business streaming a huge file into the dialog.
    if (!stat.isFile() || stat.size > 64 * 1024 * 1024) return null
    buffer = await fs.promises.readFile(absolute)
  } catch {
    return null
  }
  const ext = path.extname(absolute).slice(1).toLowerCase()
  return { buffer, contentType: TYPE_BY_EXT[ext] ?? 'application/octet-stream' }
}

/** The ledger of submitted tasks, so a later `scapi_task` can find them. */
export function createTaskStore({ workspaceDir, outputDir }) {
  const file = path.join(workspaceDir, safeSegment(outputDir, 'scapi'), '.tasks.json')
  let cache = null

  function load() {
    if (cache !== null) return cache
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
      cache = raw && typeof raw === 'object' ? raw : {}
    } catch {
      cache = {}
    }
    return cache
  }

  function save() {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      // Bound the file: only recent tasks are worth resuming.
      const entries = Object.entries(cache ?? {})
      if (entries.length > 100) {
        entries.slice(0, entries.length - 100).forEach(([id]) => { delete cache[id] })
      }
      fs.writeFileSync(file, JSON.stringify(cache, null, 2), 'utf8')
    } catch {
      // An unwritable store only costs resumability.
    }
  }

  return {
    put(record) {
      load()
      cache[record.taskId] = record
      save()
    },
    get(taskId) {
      return load()[taskId]
    },
    update(taskId, patch) {
      load()
      if (!cache[taskId]) return undefined
      cache[taskId] = { ...cache[taskId], ...patch }
      save()
      return cache[taskId]
    },
    list() {
      return Object.values(load())
    },
    filePath: file,
  }
}
