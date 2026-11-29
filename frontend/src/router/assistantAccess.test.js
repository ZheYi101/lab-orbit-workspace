import { afterEach, describe, expect, it, vi } from 'vitest'
import router from './index'

vi.mock('vue-router', async importOriginal => {
  const original = await importOriginal()
  return { ...original, createWebHistory: original.createMemoryHistory }
})
vi.mock('../composables/useSiteConfig', () => ({
  useSiteConfig: () => ({ siteConfig: { initialized: true } }),
}))
vi.mock('../mock/isDemo', () => ({ isDemoMode: () => false }))
vi.mock('../views/HomeView.vue', () => ({ default: {} }))
vi.mock('../views/LoginView.vue', () => ({ default: {} }))
vi.mock('../views/AssistantView.vue', () => ({ default: {} }))

describe('production assistant access', () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each([
    ['member-session', '/assistant', undefined],
    [null, '/login', '/assistant'],
  ])('routes a visitor with session %s', async (token, path, redirect) => {
    vi.stubGlobal('localStorage', { getItem: key => key === 'labhub_token' ? token : null })
    await router.push('/')
    await router.push('/assistant')
    expect(router.currentRoute.value.path).toBe(path)
    expect(router.currentRoute.value.query.redirect).toBe(redirect)
  })
})
