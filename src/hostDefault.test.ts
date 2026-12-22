import hostDefault from './hostDefault'

test('a namespace yields its default export', () => {
  const Component = () => null
  expect(hostDefault({ default: Component, other: 1, __esModule: true })).toBe(
    Component,
  )
})

test('a bare export is returned as is', () => {
  const Component = () => null
  const memo = { $$typeof: Symbol.for('react.memo'), type: Component }
  expect(hostDefault(Component)).toBe(Component)
  expect(hostDefault(memo)).toBe(memo)
})
