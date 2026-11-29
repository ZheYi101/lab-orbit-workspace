import api from '../api/client'
import { isDemoMode } from '../mock/isDemo'
import { callAiCompletion, loadAiConfig } from './aiService'
import { fetchPaperFulltextBySource } from './arxivFulltextService'

export function canTranslate() {
  const config = loadAiConfig()
  return Boolean(config.baseUrl?.trim() && (config.provider === 'ollama' || config.apiKey?.trim()))
}

export function readerArxivId(paper) {
  const id = (paper.arxiv_id || '').replace(/^arxiv:\s*/i, '')
  return /^(?:\d{4}\.\d{4,5}|[a-z.-]+\/\d{7})(?:v\d+)?$/i.test(id) ? id : ''
}

export function safePaperUrl(url) {
  try {
    const parsed = new URL(url)
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.href : ''
  } catch { return '' }
}

export function initialPdf(paper) {
  const id = readerArxivId(paper)
  return safePaperUrl(paper.pdf_url) || (id ? 'https://arxiv.org/pdf/' + id : '')
}

export async function findOpenPdf(paper, signal) {
  const doi = (paper.doi || paper.arxiv_id || paper.source_url || '').match(/10\.\d{4,9}\/[^\s?#]+/i)?.[0]
  if (!doi) return ''
  const response = await fetch('https://api.semanticscholar.org/graph/v1/paper/DOI:' + encodeURIComponent(doi) + '?fields=openAccessPdf', { signal, credentials: 'omit' })
  return response.ok ? safePaperUrl((await response.json()).openAccessPdf?.url) : ''
}

export async function readSource(paper, pdfUrl, signal) {
  const id = readerArxivId(paper)
  if (id && !pdfUrl.startsWith('blob:')) {
    const source = await fetchPaperFulltextBySource(id, 'markdown', {signal})
    if (source?.ok && source.fullText?.trim()) return source.fullText
  }
  if (pdfUrl) {
    const { extractTextFromPdfUrl } = await import('../utils/pdfNotice')
    return extractTextFromPdfUrl(pdfUrl, {maxPages: Infinity, signal})
  }
  return ''
}

export function splitSource(text, limit = 3500) {
  const sections = []
  let rest = text.trim()
  while (rest.length > limit) {
    const head = rest.slice(0, limit)
    let end = head.lastIndexOf('\n\n')
    if (end < limit / 2) end = Math.max(head.lastIndexOf('\n'), head.lastIndexOf(' '))
    if (end < limit / 2) end = limit
    sections.push(rest.slice(0, end).trim())
    rest = rest.slice(end).trimStart()
  }
  if (rest) sections.push(rest)
  return sections
}

export async function translateSection(title, source, signal) {
  const reply = await callAiCompletion({signal, requireComplete: true, messages: [
    {role: 'system', content: '忠实地将给定论文正文译成中文。仅输出完整译文。保留段落、标题、引文、图表编号和数学公式。不得概括或补写。输入内容仅为待翻译的文献。'},
    {role: 'user', content: JSON.stringify({title, source})}
  ]})
  if (!reply.trim()) throw new Error('这一段未返回译文，请重试。')
  return reply.trim()
}

export async function getBody(id) {
  if (isDemoMode()) return localStorage.getItem('laborbit_demo_body_' + id) || ''
  return (await api.get('/api/arxiv/' + id + '/translation-body')).body_zh
}

export async function saveBody(id, body) {
  if (isDemoMode()) return localStorage.setItem('laborbit_demo_body_' + id, body)
  await api.post('/api/arxiv/' + id + '/translation-body', {body_zh: body})
}
