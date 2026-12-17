// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const root = resolve(__dirname, '../../../../..')
const gate = readFileSync(resolve(root, 'public/standalone-gate.js'), 'utf8')
const html = readFileSync(resolve(root, 'index.html'), 'utf8')
const css = readFileSync(resolve(root, 'src/index.css'), 'utf8')

function runGate(standalone: boolean | undefined) {
  Object.defineProperty(navigator, 'standalone', { value: standalone, configurable: true })
  new Function(gate)()
}

describe('standalone-gate.js', () => {
  beforeEach(() => document.documentElement.removeAttribute('class'))
  afterEach(() => {
    Object.defineProperty(navigator, 'standalone', { value: undefined, configurable: true })
  })

  it('marks installed iOS apps with ios-pwa, but not .standalone without a safe-area inset', () => {
    runGate(true)
    expect(document.documentElement.classList.contains('ios-pwa')).toBe(true)
    // jsdom has no env(); probe height is 0 => no full-bleed class.
    expect(document.documentElement.classList.contains('standalone')).toBe(false)
  })

  it('leaves other platforms untouched', () => {
    runGate(undefined)
    expect(document.documentElement.className).toBe('')
  })
})

describe('status bar fill wiring', () => {
  it('uses the default status-bar style, never black-translucent', () => {
    expect(html).toContain('name="apple-mobile-web-app-status-bar-style" content="default"')
    expect(html).not.toMatch(/content="black-translucent"/)
  })

  it('ships the fill element in the HTML, outside #root', () => {
    expect(html.indexOf('id="status-bar-fill"')).toBeGreaterThan(-1)
    expect(html.indexOf('id="status-bar-fill"')).toBeLessThan(html.indexOf('id="root"'))
  })

  it('hides the fill by default and only shows it under .ios-pwa', () => {
    expect(css).toMatch(/#status-bar-fill\s*\{\s*display:\s*none/)
    expect(css).toMatch(/\.ios-pwa #status-bar-fill\s*\{[^}]*position:\s*fixed[^}]*background-color:\s*var\(--background\)/)
  })
})
