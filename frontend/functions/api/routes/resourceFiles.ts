import { Hono } from 'hono';
import { Env, UserRow } from '../types';

const app = new Hono<{ Bindings: Env; Variables: { user: UserRow } }>();
const MAX_BYTES = 15 * 1024 * 1024;
const COLUMNS = 'id, parent_id, kind, name, size, created_at';

type ResourceEntry = {
  id: number;
  parent_id: number | null;
  kind: 'folder' | 'file';
  name: string;
  size: number;
  created_at: string;
};

function parentId(value: unknown): number | null | undefined {
  if (value === null || value === undefined || value === '') return null;
  const id = typeof value === 'string' && /^[0-9]+$/.test(value) ? Number(value) : value;
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

function cleanName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.trim().normalize('NFC');
  const length = new TextEncoder().encode(name).length;
  if (!length || length > 255 || name === '.' || name === '..'
      || /[\\/\x00-\x1f\x7f]/.test(name) || /[\uD800-\uDFFF]/u.test(name)) return null;
  return name;
}

function folder(db: D1Database, id: number) {
  return db.prepare("SELECT id, name, parent_id FROM resource_entries WHERE id = ? AND kind = 'folder'")
    .bind(id).first<{ id: number; parent_id: number | null; name: string }>();
}

function saveEntry(db: D1Database, parent: number | null, kind: ResourceEntry['kind'],
                   name: string, size: number, objectKey: string | null = null) {
  return db.prepare(
    `INSERT INTO resource_entries (parent_id, kind, name, size, created_at, object_key)
     VALUES (?, ?, ?, ?, ?, ?) RETURNING ${COLUMNS}`
  ).bind(parent, kind, name, size, new Date().toISOString(), objectKey).first<ResourceEntry>();
}

function isDuplicate(error: unknown): boolean {
  return error instanceof Error && /UNIQUE constraint failed/i.test(error.message);
}

app.get('', async (c) => {
  const parent = parentId(c.req.query('parent_id'));
  if (parent === undefined) return c.json({ detail: '文件夹编号无效' }, 422);

  const breadcrumb: Array<{ id: number; name: string }> = [];
  let ancestorId = parent;
  while (ancestorId !== null) {
    const entry = await folder(c.env.DB, ancestorId);
    if (!entry) return c.json({ detail: '文件夹不存在' }, 404);
    breadcrumb.push({ id: entry.id, name: entry.name });
    ancestorId = entry.parent_id;
  }

  const { results } = await c.env.DB.prepare(
    `SELECT ${COLUMNS} FROM resource_entries WHERE parent_id IS ?
     ORDER BY kind DESC, name, id`
  ).bind(parent).all<ResourceEntry>();
  return c.json({ items: results, breadcrumb: breadcrumb.reverse() });
});

app.post('/folders', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parent = parentId(body?.parent_id);
  if (parent === undefined) return c.json({ detail: '文件夹编号无效' }, 422);
  const name = cleanName(body?.name);
  if (!name) return c.json({ detail: '请输入有效的文件或文件夹名称' }, 400);
  if (parent !== null && !await folder(c.env.DB, parent)) {
    return c.json({ detail: '文件夹不存在' }, 404);
  }

  try {
    return c.json(await saveEntry(c.env.DB, parent, 'folder', name, 0), 201);
  } catch (error) {
    if (isDuplicate(error)) return c.json({ detail: '该文件夹中已有同名项目' }, 409);
    throw error;
  }
});

app.post('/upload', async (c) => {
  const form = await c.req.formData().catch(() => null);
  const file = form?.get('file');
  if (!file || typeof file === 'string') return c.json({ detail: '未找到上传的文件' }, 422);
  if (!file.size || file.size > MAX_BYTES) {
    return c.json({ detail: '文件不能为空且不得超过 15 MiB' }, 400);
  }

  const parent = parentId(form?.get('parent_id'));
  if (parent === undefined) return c.json({ detail: '文件夹编号无效' }, 422);
  const name = cleanName(file.name);
  if (!name) return c.json({ detail: '请输入有效的文件或文件夹名称' }, 400);
  if (parent !== null && !await folder(c.env.DB, parent)) {
    return c.json({ detail: '文件夹不存在' }, 404);
  }

  const bucket = c.env.FILES_BUCKET;
  if (!bucket) return c.json({ detail: '资料文件存储尚未配置' }, 503);
  const objectKey = `resource-files/${crypto.randomUUID()}`;
  await bucket.put(objectKey, await file.arrayBuffer());
  try {
    return c.json(await saveEntry(c.env.DB, parent, 'file', name, file.size, objectKey), 201);
  } catch (error) {
    await bucket.delete(objectKey).catch((cleanupError) => {
      console.error('Resource file cleanup failed', cleanupError);
    });
    if (isDuplicate(error)) return c.json({ detail: '该文件夹中已有同名项目' }, 409);
    throw error;
  }
});

app.get('/:id/download', async (c) => {
  const id = parentId(c.req.param('id'));
  if (!id) return c.json({ detail: '文件不存在' }, 404);
  const row = await c.env.DB.prepare(
    "SELECT name, object_key FROM resource_entries WHERE id = ? AND kind = 'file'"
  ).bind(id).first<{ name: string; object_key: string }>();
  if (!row) return c.json({ detail: '文件不存在' }, 404);

  const bucket = c.env.FILES_BUCKET;
  if (!bucket) return c.json({ detail: '资料文件存储尚未配置' }, 503);
  const file = await bucket.get(row.object_key);
  if (!file) return c.json({ detail: '文件不存在' }, 404);
  const filename = encodeURIComponent(row.name).replace(/['()*]/g, (char) =>
    '%' + char.charCodeAt(0).toString(16).toUpperCase()
  );
  return new Response(file.body, { headers: {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename*=UTF-8''${filename}`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
  } });
});

export default app;
