import { describe, expect, it } from 'vitest'
import { extractOneDeskAppId, resolveOneDeskAppId } from '../src/main/onedesk-app-id'

describe('onedesk app id', () => {
  it('reads the id the build wrote into the packaged metadata', () => {
    expect(extractOneDeskAppId({ onedeskOneDeskApp: { id: ' gapp_abc123 ' } })).toBe('gapp_abc123')
  })

  it('treats missing, empty or malformed metadata as no id', () => {
    expect(extractOneDeskAppId(null)).toBeNull()
    expect(extractOneDeskAppId({})).toBeNull()
    expect(extractOneDeskAppId({ onedeskOneDeskApp: 'gapp_abc' })).toBeNull()
    expect(extractOneDeskAppId({ onedeskOneDeskApp: { id: '' } })).toBeNull()
    expect(extractOneDeskAppId({ onedeskOneDeskApp: { id: 'gapp\r\nX-Other: 1' } })).toBeNull()
  })

  it('a packaged app ignores the environment and survives unreadable metadata', () => {
    const env = { ONEDESK_ONEDESK_APP_ID: 'gapp_env' }
    expect(resolveOneDeskAppId(true, () => ({ onedeskOneDeskApp: { id: 'gapp_pkg' } }), env)).toBe(
      'gapp_pkg',
    )
    expect(resolveOneDeskAppId(true, () => ({}), env)).toBeNull()
    expect(
      resolveOneDeskAppId(
        true,
        () => {
          throw new Error('unreadable')
        },
        env,
      ),
    ).toBeNull()
  })

  it('a source run takes the id from the environment only', () => {
    const readPackage = () => ({ onedeskOneDeskApp: { id: 'gapp_pkg' } })
    expect(resolveOneDeskAppId(false, readPackage, { ONEDESK_ONEDESK_APP_ID: 'gapp_env' })).toBe(
      'gapp_env',
    )
    expect(resolveOneDeskAppId(false, readPackage, {})).toBeNull()
  })
})
