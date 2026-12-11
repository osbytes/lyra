import { describe, expect, it } from 'vitest'
import { citedParts, withoutCites } from './notesCites'

describe('citedParts', () => {
  it('splits text at each citation, in order', () => {
    expect(citedParts('Ana opened. [0:05] Ben chose blue. [1:02:05] All agreed.')).toEqual([
      { kind: 'text', text: 'Ana opened.' },
      { kind: 'cite', at: 5, label: '0:05' },
      { kind: 'text', text: ' Ben chose blue.' },
      { kind: 'cite', at: 3725, label: '1:02:05' },
      { kind: 'text', text: ' All agreed.' }
    ])
  })

  it('leaves text without citations, and brackets that are not times, as they are', () => {
    expect(citedParts('Use blue')).toEqual([{ kind: 'text', text: 'Use blue' }])
    expect(citedParts('See [docs] and [1:75]')).toEqual([{ kind: 'text', text: 'See [docs] and [1:75]' }])
  })
})

describe('withoutCites', () => {
  it('drops the citations and the space before each', () => {
    expect(withoutCites('Buy paint [12:40]')).toBe('Buy paint')
    expect(withoutCites('One. [0:05] Two. [0:09]')).toBe('One. Two.')
  })
})
