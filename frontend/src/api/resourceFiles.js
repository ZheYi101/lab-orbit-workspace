import api, { fileApi } from './client'

const rootUrl = '/api/resources/files'

export const resourceFilesApi = {
  list: parentId => api.get(rootUrl, { params: parentId == null ? {} : { parent_id: parentId } }),
  createFolder: (name, parentId) => api.post(`${rootUrl}/folders`, { name, parent_id: parentId }),
  upload: (file, parentId) => {
    const data = new FormData()
    data.append('file', file)
    if (parentId != null) data.append('parent_id', String(parentId))
    return api.post(`${rootUrl}/upload`, data, { timeout: 120000 })
  },
  download: id => fileApi.read(`${rootUrl}/${encodeURIComponent(id)}/download`),
}
