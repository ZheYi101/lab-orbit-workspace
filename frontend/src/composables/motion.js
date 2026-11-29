import { gsap } from 'gsap'
export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
export function enterPage(el, done) {
  if (reducedMotion()) {
    gsap.set(el, { clearProps: 'transform,opacity' })
    queueMicrotask(done)
    return
  }
  gsap.fromTo(el, { opacity: 0, y: 6 }, { opacity: 1, y: 0, duration: .12, ease: 'power2.out', clearProps: 'transform,opacity', onComplete: done })
}
export function leavePage(el, done) {
  if (reducedMotion()) {
    // Let Vue finish updating the leaving route before KeepAlive attaches the next view.
    queueMicrotask(done)
    return
  }
  gsap.to(el, { opacity: 0, duration: .06, onComplete: done })
}
