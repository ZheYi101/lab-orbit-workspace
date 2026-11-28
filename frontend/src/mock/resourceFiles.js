const storeName = 'entries'
let database

function openDatabase() {
  if (!database) {
    database = new Promise((resolve, reject) => {
      const request = indexedDB.open('laborbit_demo_files', 1)
      request.onupgradeneeded = () => {
        const entries = request.result.createObjectStore(storeName, { keyPath: 'id', autoIncrement: true })
        entries.createIndex('sibling', ['scope', 'name'], { unique: true })
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  }
  return database
}

async function requestStore(mode, operation) {
  const db = await openDatabase()
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, mode)
    const request = operation(transaction.objectStore(storeName))
    transaction.oncomplete = () => resolve(request.result)
    transaction.onabort = () => reject(transaction.error)
  })
}

export async function resetDemoResourceFiles() {
  if (typeof indexedDB !== 'undefined') {
    await requestStore('readwrite', store => store.clear())
  }
}

function rejectRequest(config, status, detail) {
  const error = new Error(detail)
  error.response = { data: { detail }, status, config }
  throw error
}

function publicEntry(entry) {
  const { blob, scope, ...metadata } = entry
  return metadata
}

export async function demoResourceFiles({ config, url, method, body, parent, respond }) {
  const fail = (status, detail) => rejectRequest(config, status, detail)
  const entries = await requestStore('readonly', store => store.getAll())
  const findFolder = id => entries.find(item => item.id === id && item.kind === 'folder')
  const upload = url === '/api/resources/files/upload'
  const download = url.match(/^\/api\/resources\/files\/(\d+)\/download$/)
  if (download && method === 'get') {
    const entry = entries.find(item => item.id === Number(download[1]) && item.kind === 'file')
    if (!entry) fail(404, '文件不存在')
    return respond(entry.blob)
  }

  const rawParent = upload ? config.data?.get('parent_id') : method === 'post' ? body.parent_id : parent
  const parentId = rawParent == null ? null : Number(rawParent)
  if (parentId !== null && (!Number.isSafeInteger(parentId) || parentId < 1)) fail(422, '文件夹编号无效')
  if (parentId !== null && !findFolder(parentId)) fail(404, '文件夹不存在')
  const children = entries.filter(item => item.parent_id === parentId)
  if (url === '/api/resources/files' && method === 'get') {
    const breadcrumb = []
    for (let folder = findFolder(parentId); folder; folder = findFolder(folder.parent_id)) {
      breadcrumb.unshift({ id: folder.id, name: folder.name })
    }
    return respond({ items: children.map(publicEntry), breadcrumb })
  }

  if (method === 'post' && (upload || url === '/api/resources/files/folders')) {
    const blob = upload ? config.data?.get('file') : null
    if (upload && !(blob instanceof Blob)) fail(422, '未找到上传的文件')
    if (upload && (!blob.size || blob.size > 15 * 1024 ** 2)) fail(400, '文件不能为空且不得超过 15 MiB')
    const name = String(upload ? blob.name : body.name || '').trim().normalize('NFC')
    if (!name || name === '.' || name === '..' || /[\\/\x00-\x1f\x7f]/.test(name)
        || /[\uD800-\uDFFF]/u.test(name) || new TextEncoder().encode(name).length > 255) {
      fail(400, '请输入有效的文件或文件夹名称')
    }
    const entry = {
      scope: parentId ?? 0,
      parent_id: parentId,
      kind: upload ? 'file' : 'folder',
      name,
      size: blob?.size ?? 0,
      created_at: new Date().toISOString(),
      blob,
    }
    try {
      const id = await requestStore('readwrite', store => store.add(entry))
      return respond(publicEntry({ ...entry, id }), 201)
    } catch (error) {
      if (error.name === 'ConstraintError') fail(409, '该文件夹中已有同名项目')
      throw error
    }
  }
  fail(404, '未找到该操作')
}
