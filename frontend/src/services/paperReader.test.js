import { describe, expect, it, vi } from 'vitest'
import { initialPdf, readerArxivId, safePaperUrl, splitSource, translateSection } from './paperReader'
import { callAiCompletion } from './aiService'

vi.mock('./aiService', () => ({callAiCompletion: vi.fn(), loadAiConfig: vi.fn()}))

describe('paper reader', () => {
  it('keeps DOI recommendations out of arXiv full-text requests', () => {
    const paper = {arxiv_id:'doi:10.1145/3442381.3449890'}
    expect(readerArxivId(paper)).toBe('')
    expect(initialPdf(paper)).toBe('')
    expect(initialPdf({...paper, pdf_url:'https://example.org/paper.pdf'})).toBe('https://example.org/paper.pdf')
    expect(initialPdf({arxiv_id:'arXiv:2603.05861'})).toBe('https://arxiv.org/pdf/2603.05861')
    expect(safePaperUrl('javascript:alert(0)')).toBe('')
  })

  it('preserves the last section even when the source has no whitespace', () => {
    const source = 'abc'.repeat(4000) + 'END'
    const chunks = splitSource(source)
    expect(chunks.every(chunk => chunk.length <= 3500)).toBe(true)
    expect(chunks.join('')).toBe(source)
    expect(splitSource('   ')).toEqual([])
  })

  it('requires a complete model response and rejects blank translated sections', async () => {
    callAiCompletion.mockResolvedValueOnce(' ')
    await expect(translateSection('Example', 'Original paragraph')).rejects.toThrow('未返回译文')
    expect(callAiCompletion).toHaveBeenCalledWith(expect.objectContaining({requireComplete:true}))
  })
})
