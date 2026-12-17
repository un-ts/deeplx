import { abbreviateLanguage } from 'deeplx'

test('abbreviateLanguage', () => {
  expect(abbreviateLanguage('RuSsIaN')).toBe('RU')
  expect(abbreviateLanguage('ru')).toBe('RU')
  expect(abbreviateLanguage('japanese')).toBe('JA')
  expect(abbreviateLanguage('ZH')).toBe('ZH')
  expect(abbreviateLanguage('DE-CH')).toBe('DE-CH')
  expect(abbreviateLanguage('German (Swiss)')).toBe('DE-CH')
  expect(abbreviateLanguage('FR-CA')).toBe('FR-CA')
  expect(abbreviateLanguage('French (Canadian)')).toBe('FR-CA')
  expect(abbreviateLanguage('de-AT')).toBe('DE')
  expect(abbreviateLanguage('wambo')).toBeUndefined()
})
