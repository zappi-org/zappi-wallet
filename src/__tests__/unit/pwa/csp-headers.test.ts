/**
 * The CSP is served from two places (nginx.conf and Cloudflare Pages'
 * public/_headers). Without 'wasm-unsafe-eval' the zxing-wasm QR decoder cannot
 * compile, which silently breaks every camera and photo scan in deployed builds
 * (dev server and tests have no CSP, so nothing else catches it).
 */
import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'

function directives(csp: string): Map<string, string[]> {
  const map = new Map<string, string[]>()
  for (const part of csp.split(';')) {
    const [name, ...sources] = part.trim().split(/\s+/)
    if (name) map.set(name, sources)
  }
  return map
}

const nginx = readFileSync('nginx.conf', 'utf8')
  .split('\n')
  .find((l) => /^\s*add_header Content-Security-Policy "default-src 'self'/.test(l))
const nginxCsp = nginx?.match(/Content-Security-Policy "([^"]+)"/)?.[1]
const headersCsp = readFileSync('public/_headers', 'utf8')
  .match(/^\s*Content-Security-Policy:\s*(.+)$/m)?.[1]
  ?.trim()

describe('deployed Content-Security-Policy', () => {
  it('is defined in both nginx.conf and public/_headers', () => {
    expect(nginxCsp).toBeTruthy()
    expect(headersCsp).toBeTruthy()
  })

  it('is identical in nginx.conf and public/_headers', () => {
    expect(directives(nginxCsp!)).toEqual(directives(headersCsp!))
  })

  it.each([
    ['nginx.conf', nginxCsp],
    ['public/_headers', headersCsp],
  ])("%s allows WebAssembly compilation (not JS eval) for zxing-wasm", (_name, csp) => {
    const scriptSrc = directives(csp!).get('script-src') ?? []
    expect(scriptSrc).toContain("'wasm-unsafe-eval'")
    expect(scriptSrc).not.toContain("'unsafe-eval'")
    expect(directives(csp!).get('worker-src')).toEqual(expect.arrayContaining(["'self'"]))
  })
})
