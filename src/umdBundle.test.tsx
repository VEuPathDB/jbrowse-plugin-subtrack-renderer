import fs from 'fs'
import path from 'path'

import hostNames from '@jbrowse/core/ReExports/names'
import { act, render } from '@testing-library/react'
import React from 'react'

/**
 * Runs the built UMD bundle against a `JBrowseExports` shaped the way the host
 * publishes it. The rest of the suite imports the TypeScript source, so jest
 * resolves each host module itself and never sees what a bundle is handed at
 * runtime: a default-only module bare, any other as a namespace.
 */

const ROOT = path.resolve(__dirname, '..')
const BUNDLE = path.join(
  ROOT,
  'dist/jbrowse-plugin-subtrack-renderer.umd.development.js',
)

function newestSourceMtime(dir: string): number {
  return Math.max(
    0,
    ...fs.readdirSync(dir, { withFileTypes: true }).map(entry => {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        return newestSourceMtime(full)
      }
      return /\.test\.tsx?$/.test(entry.name) ? 0 : fs.statSync(full).mtimeMs
    }),
  )
}

function hostKeys(source: string) {
  const header = source
    .split('\n')
    .find(l => l.includes('global.JBrowseExports'))
  return [
    ...(header ?? '').matchAll(
      /global\.JBrowseExports(?:\["([^"]+)"\]|\.([\w$]+))/g,
    ),
  ].map(m => (m[1] ?? m[2])!)
}

// The host's own rule, from the export names it serves per specifier
function hostPublished(key: string, overrides: Record<string, unknown> = {}) {
  const names = (hostNames as Record<string, readonly string[]>)[key]
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const ns = require(key) as Record<string, unknown>
  if (names?.length === 1 && names[0] === 'default') {
    return ns.default
  }
  return { ...ns, ...overrides, __esModule: true }
}

const ribbonModel = {
  showsSyntenyRibbons: true,
  featureIdIndex: new Map(),
  groupSections: [{ key: 'a' }, { key: 'b' }],
  scrollTop: 0,
  height: 100,
}
const view = {
  width: 800,
  offsetPx: 0,
  bpPerPx: 1,
  bpToPx: ({ coord }: { coord: number }) => ({ offsetPx: coord }),
  dynamicBlocks: { contentBlocks: [{ refName: 'chr1' }] },
}

function loadBundle() {
  if (!fs.existsSync(BUNDLE)) {
    throw new Error(`${BUNDLE} is missing: run pnpm build before pnpm test`)
  }
  if (fs.statSync(BUNDLE).mtimeMs < newestSourceMtime(path.join(ROOT, 'src'))) {
    throw new Error(`${BUNDLE} is older than src/: run pnpm build`)
  }
  const source = fs.readFileSync(BUNDLE, 'utf8')
  const seams: Record<string, Record<string, unknown>> = {
    '@jbrowse/core/util': {
      getContainingTrack: () => ({}),
      getContainingView: () => view,
    },
    '@jbrowse/core/configuration': {
      getConf: (_node: unknown, slot: string[]) =>
        slot.join('.') === 'adapter.type' ? 'SyntenyRescaleAdapter' : undefined,
    },
  }
  const g = globalThis as Record<string, unknown>
  g.JBrowseExports = Object.fromEntries(
    hostKeys(source).map(key => [key, hostPublished(key, seams[key])]),
  )
  try {
    // exports/module/define shadowed so the UMD takes its browser branch
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    new Function('exports', 'module', 'define', source)()
    return (g.JBrowsePluginSubtrackRenderer as { default: new () => unknown })
      .default
  } finally {
    delete g.JBrowseExports
    delete g.JBrowsePluginSubtrackRenderer
  }
}

test('the built bundle renders the synteny ribbon layer on host-shaped modules', async () => {
  const Plugin = loadBundle()
  const extend: ((element: unknown, props: { group: string }) => unknown)[] = []
  const pluginManager = new Proxy(
    {
      addToExtensionPoint: (
        name: string,
        cb: (e: unknown, props: { group: string }) => unknown,
      ) => {
        if (name === 'Core-extendPluggableElement') {
          extend.push(cb)
        }
      },
    } as Record<string, unknown>,
    { get: (target, prop: string) => target[prop] ?? (() => {}) },
  )
  ;(new Plugin() as { install: (pm: unknown) => void }).install(pluginManager)

  const display = { name: 'LinearBasicDisplay', ReactComponent: () => null }
  for (const cb of extend) {
    cb(display, { group: 'display' })
  }
  const Display = display.ReactComponent as React.ComponentType<{
    model: unknown
  }>

  const { findByTestId } = render(<Display model={ribbonModel} />)
  await act(async () => {})
  expect(await findByTestId('synteny-ribbons')).toBeInstanceOf(
    HTMLCanvasElement,
  )
})
