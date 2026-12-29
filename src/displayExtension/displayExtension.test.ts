import DisplayType from '@jbrowse/core/pluggableElementTypes/DisplayType'
import FacetWritesMixin from '@jbrowse/display-kit/FacetWritesMixin'
import HiddenGroupsMixin from '@jbrowse/display-kit/HiddenGroupsMixin'
import { types } from '@jbrowse/mobx-state-tree'

import installDisplayExtension from './index'

import type { MenuItem } from '@jbrowse/core/ui'
import type { IAnyModelType } from '@jbrowse/mobx-state-tree'

// The gate reads the track's `metadata.subtracks` catalog and the display's
// `facet.field` through core helpers that need a real session tree. Only those
// reads matter here, so they are stubbed rather than a whole runtime stood up.
let catalog: unknown[] = []
let facetField = ''
let facetHidden: string[] = []
let lastSort: readonly string[] | undefined
let hiddenWrites: string[][] = []

function stubbedConf(path: string | string[]) {
  if (path === 'metadata') {
    return { subtracks: catalog }
  }
  if (Array.isArray(path) && path[0] === 'facet' && path[1] === 'field') {
    return facetField
  }
  if (Array.isArray(path) && path[0] === 'facet' && path[1] === 'hidden') {
    return facetHidden
  }
  return undefined
}

// Spread the real modules: core's own internals import these same barrels, so
// replacing them wholesale breaks the package being tested.
jest.mock('@jbrowse/core/util', () => ({
  ...jest.requireActual('@jbrowse/core/util'),
  getContainingTrack: () => ({ fakeTrack: true }),
  getDialogHost: () => ({ queueDialog: () => {} }),
}))

jest.mock('@jbrowse/core/configuration', () => ({
  ...jest.requireActual('@jbrowse/core/configuration'),
  getConf: (_node: unknown, path: string | string[]) => stubbedConf(path),
  // rc.2's HiddenGroupsMixin reads and writes `facet.hidden` through these
  readConfObject: (_node: unknown, path: string | string[]) =>
    stubbedConf(path),
  setConf: (_node: unknown, path: string[], value: string[]) => {
    if (path[0] === 'facet' && path[1] === 'hidden') {
      hiddenWrites.push(value)
      facetHidden = value
    }
  },
}))

const BASE_MENU: MenuItem[] = [
  { label: 'Group by...', onClick: () => {} },
  { label: 'Force load', onClick: () => {} },
]

/**
 * `extendDisplayType` registers a callback on `Core-extendPluggableElement`;
 * this drives that callback by hand and applies the returned extension to a
 * stand-in base model carrying just the action the gate overrides.
 */
function extendedDisplay() {
  let extend: ((m: IAnyModelType) => IAnyModelType) | undefined
  const pluginManager = {
    addToExtensionPoint: (
      _name: string,
      cb: (element: unknown, props: { group: string }) => unknown,
    ) => {
      // extendDisplayType skips anything that is not a LazyStateModelElement
      cb(
        Object.assign(Object.create(DisplayType.prototype) as object, {
          name: 'LinearBasicDisplay',
          extendStateModel: (fn: (m: IAnyModelType) => IAnyModelType) => {
            extend = fn
          },
        }),
        { group: 'display' },
      )
    },
  }

  installDisplayExtension(pluginManager as never)
  if (!extend) {
    throw new Error('extendDisplayType never reached LinearBasicDisplay')
  }

  // `setFacetSort` is FacetWritesMixin's action on rc.2's LinearBasicDisplay;
  // the stand-in records what the extension writes so the sort can be
  // asserted. The real
  // HiddenGroupsMixin is composed in because the extension overrides its
  // `hiddenGroups`, which is what rc.2's LinearBasicDisplay actually reads.
  lastSort = undefined
  hiddenWrites = []
  const stand = types
    .model('TestBasicDisplay', {})
    .views(() => ({
      get groupKeySpace() {
        return facetField
      },
      get configuration() {
        return { stubbedConfiguration: true }
      },
    }))
    .actions(() => ({
      trackMenuItems(): MenuItem[] {
        return BASE_MENU
      },
      setFacetSort(sort: readonly string[]) {
        lastSort = sort
      },
    }))
  const base = types.compose(HiddenGroupsMixin(), stand)

  return extend(base).create({}) as {
    trackMenuItems: () => MenuItem[]
    displayHiddenGroupKeys: ReadonlySet<string>
    hiddenGroups: ReadonlySet<string>
    hiddenGroupKeys: ReadonlySet<string>
    groupStateKey: unknown
    setSubtrackSelection: (labels: string[]) => void
    setHiddenGroups: (keys: readonly string[]) => void
    hideGroup: (key: string) => void
    showAllGroups: () => void
  }
}

function labels(items: MenuItem[]) {
  return items.map(item => ('label' in item ? item.label : undefined))
}

test('a subtrack track trades "Group by..." for "Select subtracks..."', () => {
  catalog = [{ label: 'Genes' }]
  facetField = 'subtrack'
  const menu = labels(extendedDisplay().trackMenuItems())
  expect(menu).toContain('Select subtracks...')
  expect(menu).not.toContain('Group by...')
})

test('an ordinary track keeps "Group by..." and gains nothing', () => {
  catalog = []
  facetField = ''
  const menu = labels(extendedDisplay().trackMenuItems())
  expect(menu).toContain('Group by...')
  expect(menu).not.toContain('Select subtracks...')
})

test('a catalog without a facet field is not a subtrack track', () => {
  // Both halves are required: a catalog names lanes, the facet field is what
  // makes them sections. With no field there is nothing for the picker to
  // write a sort to, so the stock menu must survive untouched.
  catalog = [{ label: 'Genes' }]
  facetField = ''
  const menu = labels(extendedDisplay().trackMenuItems())
  expect(menu).toContain('Group by...')
  expect(menu).not.toContain('Select subtracks...')
})

describe('initial visibility', () => {
  beforeEach(() => {
    facetField = 'subtrack'
  })

  it("opens on the catalog's visible lanes, not on all of them", () => {
    // The case that matters at scale: a track declares hundreds of lanes and
    // means to open on a handful. An undefined selection is "not chosen yet",
    // which resolveSubtracks answers with the catalog's own defaults -- it is
    // NOT "show everything".
    catalog = [
      { label: 'a', visible: true },
      { label: 'b', visible: false },
      { label: 'c', visible: false },
    ]
    expect([...extendedDisplay().displayHiddenGroupKeys].sort()).toEqual([
      'b',
      'c',
    ])
  })

  it('hides nothing when every lane defaults visible', () => {
    catalog = [{ label: 'a' }, { label: 'b' }]
    expect(extendedDisplay().displayHiddenGroupKeys.size).toBe(0)
  })

  it("a reader's selection overrides the catalog defaults, both ways", () => {
    catalog = [
      { label: 'a', visible: true },
      { label: 'b', visible: false },
    ]
    const display = extendedDisplay()
    display.setSubtrackSelection(['b'])
    // 'b' was default-off and is now shown; 'a' was default-on and is now hidden
    expect([...display.displayHiddenGroupKeys]).toEqual(['a'])
  })

  it('writes the selection order to the facet sort', () => {
    // One reader action drives both halves: membership through the prop that
    // displayHiddenGroupKeys derives from, order through the facet's sort.
    catalog = [{ label: 'a' }, { label: 'b' }, { label: 'c' }]
    const display = extendedDisplay()
    display.setSubtrackSelection(['c', 'a'])
    expect(lastSort).toEqual(['c', 'a'])
    expect([...display.displayHiddenGroupKeys]).toEqual(['b'])
  })

  it("names the sort action rc.2's display actually has", () => {
    // The stand-in above can only prove the call; this pins its name to the
    // real mixin, which renamed `setFacet` once already.
    const real = FacetWritesMixin().create({}) as { setFacetSort?: unknown }
    expect(typeof real.setFacetSort).toBe('function')
  })

  it('hides nothing on a track with no catalog', () => {
    catalog = []
    expect(extendedDisplay().displayHiddenGroupKeys.size).toBe(0)
  })
})

describe("the lanes rc.2's layout drops", () => {
  // rc.2's LinearBasicDisplay reads `hiddenGroups` for its layout inputs,
  // hidden-feature ids, known sections and groupStateKey; `hiddenGroupKeys`
  // survives only as a deprecated alias nothing in the display reads.
  beforeEach(() => {
    facetField = 'subtrack'
    facetHidden = []
  })

  it("hiddenGroups includes the catalog's default-off lanes", () => {
    catalog = [
      { label: 'a', visible: true },
      { label: 'b', visible: false },
    ]
    expect([...extendedDisplay().hiddenGroups]).toEqual(['b'])
  })

  it("hiddenGroups folds the reader's chip hides beside the catalog's", () => {
    catalog = [
      { label: 'a', visible: true },
      { label: 'b', visible: false },
      { label: 'c', visible: true },
    ]
    facetHidden = ['a']
    expect([...extendedDisplay().hiddenGroups].sort()).toEqual(['a', 'b'])
  })

  it('groupStateKey changes with the selection, so live figures redraw', () => {
    catalog = [
      { label: 'a', visible: true },
      { label: 'b', visible: false },
    ]
    const display = extendedDisplay()
    expect(display.groupStateKey).toEqual([['b'], undefined])
    display.setSubtrackSelection(['a', 'b'])
    expect(display.groupStateKey).toEqual([[], undefined])
  })

  it('the deprecated hiddenGroupKeys alias agrees', () => {
    catalog = [
      { label: 'a', visible: true },
      { label: 'b', visible: false },
    ]
    expect([...extendedDisplay().hiddenGroupKeys]).toEqual(['b'])
  })

  it('hides nothing when neither half hides anything', () => {
    catalog = [{ label: 'a' }]
    expect(extendedDisplay().hiddenGroups.size).toBe(0)
  })
})

describe('facet.hidden holds only what the reader hid', () => {
  beforeEach(() => {
    facetField = 'subtrack'
    facetHidden = []
    catalog = [
      { label: 'a', visible: true },
      { label: 'b', visible: false },
      { label: 'c', visible: true },
    ]
  })

  it('setHiddenGroups never writes the catalog defaults', () => {
    // The Sections dialog seeds itself from hiddenGroups and writes the whole
    // set back on Apply.
    const display = extendedDisplay()
    display.setHiddenGroups([...display.hiddenGroups, 'c'])
    expect(hiddenWrites).toEqual([['c']])
    expect([...display.hiddenGroups].sort()).toEqual(['b', 'c'])
  })

  it('hideGroup adds only the chip it was given', () => {
    const display = extendedDisplay()
    display.hideGroup('a')
    expect(facetHidden).toEqual(['a'])
  })

  it("showAllGroups reveals the reader's hides and keeps the defaults hidden", () => {
    facetHidden = ['a']
    const display = extendedDisplay()
    display.showAllGroups()
    expect(facetHidden).toEqual([])
    expect([...display.hiddenGroups]).toEqual(['b'])
  })
})
