<script setup>
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { resourceFilesApi } from '../api/resourceFiles'
import AppIcon from './AppIcon.vue'
import BaseDialog from './BaseDialog.vue'

const route = useRoute()
const router = useRouter()
const fileInput = ref(null)
const folderDialog = ref(false)
const folderName = ref('')
const folderError = ref('')
const saving = ref(false)
const uploadProgress = ref('')
const downloading = ref([])
const loading = ref(true)
const error = ref('')
const actionMessage = ref('')
const failedFiles = ref([])
const breadcrumb = ref([])
const listings = ref({})
const busy = computed(() => saving.value || Boolean(uploadProgress.value))
const folderKey = id => id == null ? 'root' : String(id)
const activeFolder = computed(() => {
  const value = route.query.folder
  const id = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : null
  return Number.isSafeInteger(id) && id > 0 ? id : null
})
const entries = computed(() => listings.value[folderKey(activeFolder.value)] || [])
const hasLoaded = computed(() => folderKey(activeFolder.value) in listings.value)
const folderRows = computed(() => {
  const rows = []
  const visit = (id, depth) => {
    for (const item of listings.value[folderKey(id)] || []) {
      if (item.kind !== 'folder') continue
      rows.push({ ...item, depth })
      visit(item.id, depth + 1)
    }
  }
  visit(null, 0)
  return rows
})

const dateFormatter = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric', month: '2-digit', day: '2-digit',
})

function formatDate(value) {
  if (!value) return ''
  const date = new Date(value.endsWith('Z') || /[+-]\d\d:\d\d$/.test(value) ? value : `${value}Z`)
  return Number.isNaN(date.valueOf()) ? '' : dateFormatter.format(date)
}

function formatSize(size) {
  if (size < 1024) return `${size} B`
  if (size < 1024 ** 2) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / (1024 ** 2)).toFixed(1)} MB`
}

function remember(id, items) {
  listings.value[folderKey(id)] = items.slice().sort((first, second) => {
    if (first.kind !== second.kind) return first.kind === 'folder' ? -1 : 1
    return first.name.localeCompare(second.name, 'zh-CN', { numeric: true })
  })
}

let latestLoad = 0
async function load(id = activeFolder.value) {
  const loadId = ++latestLoad
  loading.value = true
  error.value = ''
  try {
    const result = await resourceFilesApi.list(id)
    if (loadId !== latestLoad) return
    remember(id, result.items)
    breadcrumb.value = result.breadcrumb
    const ancestors = [null, ...result.breadcrumb.slice(0, -1).map(folder => folder.id)]
    await Promise.allSettled(ancestors.filter(ancestor => !(folderKey(ancestor) in listings.value)).map(async ancestor => {
      const listing = await resourceFilesApi.list(ancestor)
      if (loadId === latestLoad) remember(ancestor, listing.items)
    }))
  } catch (e) {
    if (loadId === latestLoad) error.value = e.message
  } finally {
    if (loadId === latestLoad) loading.value = false
  }
}

function openFolder(id) {
  if (busy.value || id === activeFolder.value) return
  const query = { ...route.query, folder: id == null ? undefined : String(id) }
  delete query.highlight
  delete query.category
  router.push({ query })
}

watch(activeFolder, () => {
  breadcrumb.value = []
  actionMessage.value = ''
  failedFiles.value = []
  load()
}, { immediate: true })

function showFolderDialog() {
  folderName.value = ''
  folderError.value = ''
  folderDialog.value = true
}

async function saveFolder() {
  const name = folderName.value.trim()
  if (!name || saving.value) return
  saving.value = true
  folderError.value = ''
  try {
    await resourceFilesApi.createFolder(name, activeFolder.value)
    folderDialog.value = false
    failedFiles.value = []
    actionMessage.value = `已创建文件夹「${name}」。`
    await load()
  } catch (e) {
    folderError.value = e.message
  } finally {
    saving.value = false
  }
}

async function uploadFiles(event) {
  const files = Array.from(event.target.files || [])
  event.target.value = ''
  if (!files.length || busy.value) return
  const parentId = activeFolder.value
  const errors = []
  let uploaded = 0
  actionMessage.value = ''
  failedFiles.value = []
  for (const [index, file] of files.entries()) {
    uploadProgress.value = `正在上传 ${index + 1} / ${files.length}`
    try {
      await resourceFilesApi.upload(file, parentId)
      uploaded++
    } catch (e) {
      errors.push(`${file.name} · ${e.message}`)
    }
  }
  const stillInFolder = parentId === activeFolder.value
  if (stillInFolder && uploaded) await load()
  failedFiles.value = errors
  actionMessage.value = uploaded ? `已上传 ${uploaded} 个文件。` : ''
  uploadProgress.value = ''
}

async function downloadFile(item) {
  downloading.value = [...downloading.value, item.id]
  try {
    const blob = await resourceFilesApi.download(item.id)
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = item.name
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 30000)
  } catch (e) {
    failedFiles.value = [`${item.name} · ${e.message}`]
  } finally {
    downloading.value = downloading.value.filter(id => id !== item.id)
  }
}
</script>

<template>
  <section class="file-explorer" aria-labelledby="explorer-title">
    <header class="explorer-heading">
      <h2 id="explorer-title">文件</h2>
      <div class="explorer-actions">
        <button type="button" class="button secondary small" :disabled="busy || loading || Boolean(error)" @click="showFolderDialog">
          <AppIcon name="plus" :size="16" />
          新建文件夹
        </button>
        <button type="button" class="button primary small" title="单个文件最多 15 MiB" :disabled="busy || loading || Boolean(error)" @click="fileInput.click()">
          <AppIcon name="upload" :size="16" />
          上传文件
        </button>
        <input ref="fileInput" type="file" multiple hidden @change="uploadFiles" />
      </div>
    </header>

    <div class="explorer-layout">
      <nav class="folder-tree" aria-label="文件夹">
        <button type="button" class="tree-button" :aria-current="activeFolder == null ? 'location' : undefined" :disabled="busy" @click="openFolder(null)">
          <AppIcon name="folder" :size="18" />
          <span>全部文件</span>
        </button>
        <button
          v-for="folder in folderRows"
          :key="folder.id"
          type="button"
          class="tree-button"
          :style="{ '--level': Math.min(folder.depth + 1, 7) }"
          :aria-current="activeFolder === folder.id ? 'location' : undefined"
          :disabled="busy"
          @click="openFolder(folder.id)"
        >
          <AppIcon name="folder" :size="17" />
          <span>{{ folder.name }}</span>
        </button>
      </nav>

      <div class="file-pane" :aria-busy="loading">
        <div class="file-toolbar">
          <nav class="file-breadcrumb" aria-label="当前文件夹路径">
            <button type="button" :aria-current="activeFolder == null ? 'location' : undefined" :disabled="busy" @click="openFolder(null)">全部文件</button>
            <template v-for="folder in breadcrumb" :key="folder.id">
              <span aria-hidden="true">/</span>
              <button type="button" :aria-current="activeFolder === folder.id ? 'location' : undefined" :disabled="busy" @click="openFolder(folder.id)">{{ folder.name }}</button>
            </template>
          </nav>
          <button type="button" class="icon-button" aria-label="刷新文件列表" :disabled="busy || loading" @click="load()">
            <AppIcon name="refresh" :size="17" />
          </button>
        </div>

        <div v-if="error" class="error-banner" role="alert">
          <span>{{ error }}</span>
          <button type="button" class="button secondary small" @click="load()">重试</button>
        </div>
        <p v-else-if="loading && !hasLoaded" class="file-empty" role="status">正在读取文件…</p>
        <p v-else-if="!entries.length" class="file-empty">此文件夹还没有文件。</p>
        <table v-else class="file-table" aria-label="文件列表">
          <thead>
            <tr><th scope="col">名称</th><th scope="col">大小</th><th scope="col">添加日期</th><th scope="col"><span class="sr-only">操作</span></th></tr>
          </thead>
          <tbody>
            <tr v-for="item in entries" :key="item.id">
              <th scope="row">
                <button v-if="item.kind === 'folder'" type="button" class="file-name file-folder" :disabled="busy" @click="openFolder(item.id)">
                  <AppIcon name="folder" :size="19" />
                  <span>{{ item.name }}</span>
                </button>
                <span v-else class="file-name">
                  <AppIcon name="file-text" :size="19" />
                  <span>{{ item.name }}</span>
                </span>
              </th>
              <td class="file-size">{{ item.kind === 'file' ? formatSize(item.size) : '—' }}</td>
              <td class="file-date">{{ formatDate(item.created_at) }}</td>
              <td>
                <button
                  v-if="item.kind === 'file'"
                  type="button"
                  class="icon-button"
                  :aria-label="`下载 ${item.name}`"
                  :title="`下载 ${item.name}`"
                  :disabled="downloading.includes(item.id)"
                  @click="downloadFile(item)"
                >
                  <AppIcon name="download" :size="18" />
                </button>
              </td>
            </tr>
          </tbody>
        </table>
        <p class="file-message" role="status">{{ uploadProgress || actionMessage }}</p>
        <div v-if="failedFiles.length" class="error-banner" role="alert">
          <ul><li v-for="(message, index) in failedFiles" :key="index">{{ message }}</li></ul>
        </div>
      </div>
    </div>

    <BaseDialog :open="folderDialog" :busy="saving" title="新建文件夹" @close="folderDialog = false">
      <form @submit.prevent="saveFolder">
        <label>文件夹名称
          <input v-model="folderName" required maxlength="255" :disabled="saving" />
        </label>
        <p v-if="folderError" class="error-banner" role="alert">{{ folderError }}</p>
        <footer class="dialog-actions">
          <button type="button" class="button button-quiet" :disabled="saving" @click="folderDialog = false">取消</button>
          <button type="submit" class="button primary" :disabled="saving || !folderName.trim()">{{ saving ? '正在创建…' : '创建' }}</button>
        </footer>
      </form>
    </BaseDialog>
  </section>
</template>

<style scoped>
.file-explorer {
  padding: 24px;
  border: 1px solid var(--line);
  border-radius: 20px;
  background: var(--panel);
}
.explorer-heading, .explorer-actions, .file-toolbar, .file-breadcrumb {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
}
.explorer-heading, .file-toolbar { justify-content: space-between; }
.explorer-heading h2 { margin: 0; font-size: 20px; font-weight: 500; }
.explorer-layout {
  display: grid;
  grid-template-columns: minmax(145px, 218px) minmax(0, 1fr);
  min-height: 280px;
  margin-top: 16px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--surface);
}
.folder-tree {
  padding: 10px;
  border-right: 1px solid var(--line);
}
.tree-button, .file-breadcrumb button, .file-folder {
  border: 0;
  border-radius: 8px;
  color: var(--soft);
  background: transparent;
  text-align: left;
  transition: background .18s, color .18s;
}
.tree-button {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 36px;
  padding: 6px 8px 6px calc(8px + var(--level, 0) * 11px);
  overflow-wrap: anywhere;
  font-size: 13px;
}
.tree-button[aria-current="location"] {
  background: var(--raised);
  color: var(--text);
  font-weight: 600;
}
.tree-button:hover, .file-breadcrumb button:hover, .file-folder:hover {
  background: var(--raised);
  color: var(--text);
}
.file-pane { min-width: 0; padding: 8px 14px 14px; }
.file-breadcrumb { flex: 1; gap: 4px; min-width: 0; color: var(--muted); }
.file-breadcrumb button { min-height: 36px; padding: 4px 6px; overflow-wrap: anywhere; }
.file-breadcrumb button[aria-current="location"] { color: var(--text); font-weight: 600; }
.file-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.file-table th, .file-table td {
  border-bottom: 1px solid var(--line);
  padding: 7px 8px;
  text-align: left;
  color: var(--muted);
}
.file-table th { font-weight: 500; }
.file-table td { white-space: nowrap; }
.file-table th:last-child, .file-table td:last-child { padding-inline-start: 0; width: 40px; }
.file-name {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px;
  color: var(--text);
  font-size: 14px;
  overflow-wrap: anywhere;
}
.file-name .app-icon, .tree-button .app-icon { flex: none; color: var(--accent); }
.file-folder { color: var(--accent); }
.file-empty { padding: 32px 8px; color: var(--muted); font-size: 14px; }
.file-message { margin: 10px 0 0; color: var(--soft); font-size: 13px; }
.file-message:empty { margin: 0; }
.error-banner { margin-top: 10px; overflow-wrap: anywhere; }
.error-banner ul { margin: 0; padding-left: 18px; }
@media (max-width: 760px) {
  .explorer-layout { grid-template-columns: minmax(0, 1fr); min-height: 240px; }
  .folder-tree { display: none; }
}
@media (max-width: 560px) {
  .file-explorer { padding: 16px; }
  .file-pane { padding-inline: 8px; }
  .file-table th:nth-child(3), .file-table td:nth-child(3) { display: none; }
  .file-table th, .file-table td { padding: 5px 3px; }
  .file-size { font-size: 12px; }
  .file-name { padding-inline: 3px; }
}
@media (prefers-reduced-motion: reduce) {
  .tree-button, .file-breadcrumb button, .file-folder { transition: none; }
}
</style>
