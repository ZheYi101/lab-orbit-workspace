import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  AI_STORAGE_KEY,
  AI_CHAT_HISTORY_KEY,
  AI_SESSIONS_STORAGE_KEY,
  AI_ACTIVE_SESSION_ID_KEY,
  PRESET_PROVIDERS,
  DEFAULT_AI_CONFIG,
  AI_CONNECTIVITY_KEY,
  callAiCompletion,
  createDefaultSession,
  normalizeModelItem,
  normalizeEndpoint,
  loadAiConfig,
  saveAiConfig,
  loadAiSessions,
  saveAiSessions,
  loadActiveSessionId,
  saveActiveSessionId,
  clearAllAiSessions,
  loadAiChatHistory,
  saveAiChatHistory,
  clearAiChatHistory,
  sendChatMessageStream,
  testAiConnection,
  isAiConnectivityPassed,
  setAiConnectivityPassed
} from './aiService'

let store = {}

beforeEach(() => {
  store = {}
  global.localStorage = {
    getItem: vi.fn((key) => store[key] !== undefined ? store[key] : null),
    setItem: vi.fn((key, val) => { store[key] = String(val) }),
    removeItem: vi.fn((key) => { delete store[key] }),
    clear: vi.fn(() => { store = {} })
  }
})

describe('aiService - Provider & Model Configuration', () => {
  it('contains deepseek provider with recommended models', () => {
    const deepseek = PRESET_PROVIDERS.find(p => p.id === 'deepseek')
    expect(deepseek).toBeDefined()
    expect(deepseek.baseUrl).toBe('https://api.deepseek.com/v1')
    expect(deepseek.models.length).toBeGreaterThan(0)
  })

  it('normalizes string model to model object with reasoning defaults', () => {
    const item = normalizeModelItem('deepseek-flash')
    expect(item.id).toBe('deepseek-flash')
    expect(item.name).toBe('deepseek-flash')
    expect(item.contextWindow).toBe(1000000)
    expect(item.supportsReasoningEffort).toBe(true)
    expect(item.reasoningEffort).toBe('off')
  })

  it('normalizes object model item', () => {
    const item = normalizeModelItem({
      id: 'gpt-4o',
      name: 'GPT 4o',
      contextWindow: 128000,
      supportsReasoningEffort: false,
      reasoningEffort: 'off'
    })
    expect(item.id).toBe('gpt-4o')
    expect(item.name).toBe('GPT 4o')
    expect(item.contextWindow).toBe(128000)
    expect(item.supportsReasoningEffort).toBe(false)
  })

  it('normalizes endpoint with /chat/completions', () => {
    expect(normalizeEndpoint('http://127.0.0.1:4000/v1')).toBe('http://127.0.0.1:4000/v1/chat/completions')
    expect(normalizeEndpoint('http://127.0.0.1:4000/v1/')).toBe('http://127.0.0.1:4000/v1/chat/completions')
    expect(normalizeEndpoint('http://127.0.0.1:4000/v1/chat/completions')).toBe('http://127.0.0.1:4000/v1/chat/completions')
  })
})

describe('aiService - Config Storage', () => {
  it('returns default config when storage is empty', () => {
    const config = loadAiConfig()
    expect(config.provider).toBe('openai')
    expect(config.model).toBe('gpt-6.2-sol')
    expect(config.models.map(model => model.id)).toEqual(['gpt-6.2-sol', 'gpt-6.2-astra'])
  })

  it('saves and loads customized config', () => {
    const custom = {
      ...DEFAULT_AI_CONFIG,
      provider: 'deepseek',
      apiKey: 'sk-test-12345'
    }
    saveAiConfig(custom)
    const loaded = loadAiConfig()
    expect(loaded.provider).toBe('deepseek')
    expect(loaded.apiKey).toBe('sk-test-12345')
  })
})

describe('OpenAI research presets', () => {
  afterEach(() => vi.unstubAllGlobals())

  const legacy = {
    provider: 'openai', baseUrl: 'https://api.openai.com/v1/', apiKey: 'local-fixture',
    model: 'gpt-4o', models: ['gpt-4o', 'gpt-4o-mini', 'my-model'], systemPrompt: 'my prompt'
  }

  it('upgrades an existing official account once, including its selected model', () => {
    store[AI_STORAGE_KEY] = JSON.stringify(legacy)
    store[AI_CONNECTIVITY_KEY] = 'true'
    const migrated = loadAiConfig()
    expect(migrated).toMatchObject({ model: 'gpt-6.2-sol', apiKey: 'local-fixture', systemPrompt: 'my prompt' })
    expect(migrated.models.map(m => m.id)).toEqual(['gpt-6.2-sol', 'gpt-6.2-astra', 'my-model'])
    expect(isAiConnectivityPassed()).toBe(false)
    setAiConnectivityPassed(true)
    expect(loadAiConfig()).toEqual(migrated)
    expect(isAiConnectivityPassed()).toBe(true)
    saveAiConfig({ ...migrated, model: 'gpt-4o', models: ['gpt-4o'] })
    expect(loadAiConfig().model).toBe('gpt-4o')
  })

  it('keeps a selected custom model and any nonofficial endpoint', () => {
    store[AI_STORAGE_KEY] = JSON.stringify({ ...legacy, model: 'my-model' })
    store[AI_CONNECTIVITY_KEY] = 'true'
    expect(loadAiConfig().model).toBe('my-model')
    expect(isAiConnectivityPassed()).toBe(true)
    store[AI_STORAGE_KEY] = JSON.stringify({ ...legacy, baseUrl: 'https://example.test/v1' })
    expect(loadAiConfig()).toMatchObject({ baseUrl: 'https://example.test/v1', model: 'gpt-4o', apiKey: 'local-fixture' })
    store[AI_STORAGE_KEY] = JSON.stringify({ apiKey: 'legacy-fixture' })
    expect(loadAiConfig()).toMatchObject({ provider: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' })
  })

  it.each(['gpt-6.2-sol', 'gpt-6.2-astra'])('probes, streams and extracts with %s', async modelId => {
    const config = { ...loadAiConfig(), apiKey: 'local-fixture', model: modelId }
    const bodies = []
    const fetch = vi.fn(async (url, options) => {
      expect(url).toBe('https://api.openai.com/v1/chat/completions')
      const body = JSON.parse(options.body)
      bodies.push(body)
      if (body.stream) return new Response('data: {"choices":[{"delta":{"content":"hello"}}]}\n\ndata: [DONE]\n\n')
      return Response.json({ choices: [{ message: { content: body.response_format ? '{"ok":true}' : 'OK' } }] })
    })
    vi.stubGlobal('fetch', fetch)
    expect((await testAiConnection(config)).ok).toBe(true)
    const messages = [{ role: 'user', content: 'hello' }]
    let answer = ''
    await sendChatMessageStream({ config, messages, onChunk: chunk => { answer += chunk } })
    expect(answer).toBe('hello')
    expect(await callAiCompletion({ config, messages, jsonMode: true, temperature: 0.2, maxTokens: 1800 })).toBe('{"ok":true}')
    expect(bodies).toHaveLength(3)
    for (const body of bodies) {
      expect(body.model).toBe(modelId)
      expect(body).not.toHaveProperty('temperature')
      expect(body).not.toHaveProperty('max_tokens')
    }
    expect(bodies[0]).toMatchObject({ max_completion_tokens: 256, reasoning_effort: 'low' })
    expect(bodies[1].reasoning_effort).toBe(modelId.endsWith('sol') ? 'medium' : 'high')
    expect(bodies[2]).toMatchObject({ max_completion_tokens: 1800, reasoning_effort: 'low', response_format: { type: 'json_object' } })
  })

  it('requires a visible model reply for a successful GPT-6 probe', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ choices: [{ finish_reason: 'length', message: { content: '' } }] })))
    expect((await testAiConnection({ ...loadAiConfig(), apiKey: 'local-fixture' })).ok).toBe(false)
    expect(isAiConnectivityPassed()).toBe(false)
  })
})

describe('aiService - Multi-Session Management', () => {
  it('creates default session with empty messages and standard title', () => {
    const session = createDefaultSession()
    expect(session.id).toMatch(/^session_\d+_\w+$/)
    expect(session.title).toBe('新对话')
    expect(session.messages).toEqual([])
    expect(typeof session.createdAt).toBe('number')
    expect(typeof session.updatedAt).toBe('number')
  })

  it('generates a default session when localStorage is clean', () => {
    const sessions = loadAiSessions()
    expect(sessions.length).toBe(1)
    expect(sessions[0].title).toBe('新对话')
    expect(sessions[0].messages).toEqual([])
  })

  it('persists and retrieves multiple sessions', () => {
    const s1 = { id: 's1', title: 'Session 1', createdAt: 100, updatedAt: 100, messages: [{ role: 'user', content: 'hello' }] }
    const s2 = { id: 's2', title: 'Session 2', createdAt: 200, updatedAt: 200, messages: [{ role: 'user', content: 'test' }] }
    saveAiSessions([s1, s2])

    const loaded = loadAiSessions()
    expect(loaded.length).toBe(2)
    expect(loaded[0].id).toBe('s1')
    expect(loaded[1].id).toBe('s2')
  })

  it('manages active session id correctly', () => {
    expect(loadActiveSessionId()).toBe('')
    saveActiveSessionId('test_session_id')
    expect(loadActiveSessionId()).toBe('test_session_id')
    saveActiveSessionId('')
    expect(loadActiveSessionId()).toBe('')
  })

  it('migrates legacy single history seamlessly into sessions', () => {
    const legacyData = [
      { id: '1', role: 'user', content: '请帮我推导引力透镜偏折角公式', timestamp: 1000 },
      { id: '2', role: 'assistant', content: '根据广义相对论，偏折角公式为 alpha = 4GM / (c^2 * b)', timestamp: 2000 }
    ]
    localStorage.setItem(AI_CHAT_HISTORY_KEY, JSON.stringify(legacyData))

    const sessions = loadAiSessions()
    expect(sessions.length).toBe(1)
    expect(sessions[0].title).toBe('请帮我推导引力透镜偏折角公式')
    expect(sessions[0].messages.length).toBe(2)
    expect(sessions[0].messages[0].content).toContain('引力透镜')
  })

  it('clears all sessions properly', () => {
    saveAiSessions([{ id: 's1', title: 'Test', messages: [] }])
    saveActiveSessionId('s1')
    localStorage.setItem(AI_CHAT_HISTORY_KEY, '[]')

    clearAllAiSessions()
    expect(localStorage.getItem(AI_SESSIONS_STORAGE_KEY)).toBeNull()
    expect(localStorage.getItem(AI_ACTIVE_SESSION_ID_KEY)).toBeNull()
    expect(localStorage.getItem(AI_CHAT_HISTORY_KEY)).toBeNull()
  })

  it('maintains backward compatibility with legacy history functions', () => {
    const history = [
      { role: 'user', content: 'test legacy' }
    ]
    saveAiChatHistory(history)
    const loaded = loadAiChatHistory()
    expect(loaded.length).toBe(1)
    expect(loaded[0].content).toBe('test legacy')

    clearAiChatHistory()
    expect(loadAiSessions()[0].messages).toEqual([])
  })

  it('supports paperContext in createDefaultSession', () => {
    const paperContext = {
      arxivId: '2609.19132v1',
      title: 'Dark Matter in Galaxies',
      fullText: 'Section 1. Introduction...',
      wordCount: 1500
    }
    const session = createDefaultSession('研读: 2609.19132v1', { paperContext })
    expect(session.title).toBe('研读: 2609.19132v1')
    expect(session.paperContext).toEqual(paperContext)
  })

  it('injects paperContext into sendChatMessageStream system message', async () => {
    const originalFetch = globalThis.fetch
    let capturedBody = null
    globalThis.fetch = vi.fn().mockImplementation((url, options) => {
      capturedBody = JSON.parse(options.body)
      return Promise.resolve({
        ok: true,
        body: {
          getReader() {
            let readCount = 0
            return {
              read() {
                if (readCount++ === 0) {
                  return Promise.resolve({
                    done: false,
                    value: new TextEncoder().encode('data: {"choices":[{"delta":{"content":"测试回答"}}]}\n\ndata: [DONE]\n\n')
                  })
                }
                return Promise.resolve({ done: true, value: undefined })
              }
            }
          }
        }
      })
    })

    const paperContext = {
      arxivId: '2609.19132v1',
      title: 'Dark Matter in Galaxies',
      authors: 'Author A, Author B',
      fullText: 'Section 1: Full text of galaxy dark matter study.'
    }

    let chunkResult = ''
    await sendChatMessageStream({
      config: { baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-test' },
      messages: [{ role: 'user', content: '请问文章结论是什么？' }],
      paperContext,
      onChunk: (c) => { chunkResult += c }
    })

    expect(chunkResult).toBe('测试回答')
    expect(capturedBody).toBeDefined()
    const sysMsg = capturedBody.messages.find(m => m.role === 'system')
    expect(sysMsg).toBeDefined()
    expect(sysMsg.content).toContain('当前研讨论文全文基准与长期记忆')
    expect(sysMsg.content).toContain('论文 arXiv 编号: 2609.19132v1')
    expect(sysMsg.content).toContain('Dark Matter in Galaxies')
    expect(sysMsg.content).toContain('Section 1: Full text of galaxy dark matter study.')

    globalThis.fetch = originalFetch
  })
})

describe('aiService - testAiConnection & Accurate Error Diagnosis', () => {
  const originalFetch = globalThis.fetch

  it('fails fast if baseUrl is empty', async () => {
    const res = await testAiConnection({ baseUrl: '' })
    expect(res.ok).toBe(false)
    expect(res.message).toContain('请填写接口 Base URL 地址')
    expect(isAiConnectivityPassed()).toBe(false)
  })

  it('fails fast if apiKey is missing for providers other than ollama', async () => {
    const res = await testAiConnection({ provider: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', apiKey: '' })
    expect(res.ok).toBe(false)
    expect(res.message).toContain('请填写 API Key')
    expect(isAiConnectivityPassed()).toBe(false)
  })

  it('differentiates unstarted local service from mixed content blocks', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))

    const res = await testAiConnection({
      provider: 'ollama',
      baseUrl: 'http://127.0.0.1:11434/v1'
    })

    expect(res.ok).toBe(false)
    expect(res.message).toContain('无法连接到本地接口服务')
    expect(isAiConnectivityPassed()).toBe(false)

    globalThis.fetch = originalFetch
  })

  it('diagnoses Mixed Content restriction when securitypolicyviolation is triggered', async () => {
    let violationListener = null
    const originalAddEventListener = globalThis.document?.addEventListener
    const originalRemoveEventListener = globalThis.document?.removeEventListener

    globalThis.document = {
      addEventListener: vi.fn((event, handler) => {
        if (event === 'securitypolicyviolation') {
          violationListener = handler
        }
      }),
      removeEventListener: vi.fn()
    }

    globalThis.fetch = vi.fn().mockImplementation(() => {
      // 模拟浏览器拦截 Mixed Content 并抛出 securitypolicyviolation
      if (violationListener) {
        violationListener({
          effectiveDirective: 'connect-src',
          blockedURI: 'http://127.0.0.1:11434/v1/chat/completions'
        })
      }
      return Promise.reject(new TypeError('Failed to fetch'))
    })

    const res = await testAiConnection({
      provider: 'ollama',
      baseUrl: 'http://127.0.0.1:11434/v1'
    })

    expect(res.ok).toBe(false)
    expect(res.message).toContain('Mixed Content')
    expect(res.message).toContain('不安全内容')

    globalThis.fetch = originalFetch
    if (originalAddEventListener) globalThis.document.addEventListener = originalAddEventListener
    if (originalRemoveEventListener) globalThis.document.removeEventListener = originalRemoveEventListener
  })

  it('marks connectivity passed and returns ok true when response is 200', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'hello' } }] })
    })

    const res = await testAiConnection({
      provider: 'ollama',
      baseUrl: 'http://127.0.0.1:11434/v1'
    })

    expect(res.ok).toBe(true)
    expect(res.message).toContain('连接成功')
    expect(isAiConnectivityPassed()).toBe(true)

    globalThis.fetch = originalFetch
  })
})

