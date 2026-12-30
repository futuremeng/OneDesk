import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import {
  buildRegImportScript,
  buildShellNotifyCommand,
  buildUnregisterCommand,
  createFileAssociationsService,
  progIdOf,
  windowsAssocEntries,
} from '../src/main/file-associations'
import type { RunCommand } from '../src/main/default-app'
import { LAUNCHABLE_EXTS } from '../src/main/launch-paths'

const require = createRequire(import.meta.url)
// Inspect packaging metadata without downloading Electron or compiling OCR
// helpers (same approach as shell-new.test.ts). The builder now loads the
// association table from a JSON beside it, which its relative require cannot
// resolve from tests/ — the VM stub serves it directly.
interface AssocJsonEntry {
  ext: string
  name: string
  description?: string
  role?: string
  icon: string
  mimeType?: string
}
const assocJson = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../file-associations.json'), 'utf8'),
) as { associations: AssocJsonEntry[]; winOpenWithOnly: string[] }
const configModule = { exports: {} as ReturnType<typeof require> }
runInNewContext(readFileSync(resolve(import.meta.dirname, '../electron-builder.cjs'), 'utf8'), {
  module: configModule,
  __dirname: resolve(import.meta.dirname, '..'),
  process: { platform: 'linux', arch: 'x64', env: {} },
  require: (id: string) =>
    id === 'node:fs'
      ? { ...require(id), existsSync: () => true }
      : id === './file-associations.json'
        ? assocJson
        : require(id),
})

describe('packaged file associations', () => {
  // The OS can only offer OneDesk in "Open With" (mac CFBundleDocumentTypes,
  // the Linux desktop MimeType list, the Windows runtime registration) for
  // types the bundle declares. A routing entry without a matching declaration
  // means a file the app opens fine can never reach it from Finder/Explorer —
  // the .txt/.json gap this closes.
  it('advertises every extension the app launches', () => {
    for (const ext of LAUNCHABLE_EXTS) {
      const association = assocJson.associations.find((entry) => entry.ext === ext)
      expect(association, `no file association declared for .${ext}`).toBeTruthy()
    }
  })

  it('gives every association the mimeType the Linux desktop entry needs', () => {
    for (const association of assocJson.associations) {
      expect(
        association.mimeType,
        `.${association.ext} declares no mimeType — the Linux target drops it`,
      ).toBeTruthy()
    }
  })

  it('gives the legacy Office associations their binary mimeType and the OOXML icon', () => {
    const legacy = [
      { ext: 'doc', mimeType: 'application/msword', icon: 'docx' },
      { ext: 'dot', mimeType: 'application/msword', icon: 'docx' },
      { ext: 'ppt', mimeType: 'application/vnd.ms-powerpoint', icon: 'pptx' },
    ]
    for (const { ext, mimeType, icon } of legacy) {
      const association = assocJson.associations.find((entry) => entry.ext === ext)
      expect(association, `no file association declared for .${ext}`).toBeTruthy()
      expect(association!.mimeType, `.${ext} Linux desktop entry mimeType`).toBe(mimeType)
      expect(association!.icon).toBe(icon)
    }
  })

  // electron-builder appends win.fileAssociations to the shared list, so a filtered copy there
  // excludes nothing; the installer script gives these defaults back instead
  it('hands plain text, JSON, legacy .doc/.dot/.ppt and Visio back to the system on Windows', () => {
    expect(config.win.fileAssociations).toBeUndefined()
    const nsh = readFileSync(resolve(import.meta.dirname, '../build/installer.nsh'), 'utf8')
    const released = [...nsh.matchAll(/!insertmacro OneDeskOpenWithOnly "(\w+)" "([^"]+)" "/g)]
    expect(released.map((m) => m[1]).sort()).toEqual(
      ['doc', 'dot', 'json', 'ppt', 'txt', 'vsdm', 'vsdx'].sort(),
    )
    for (const [, ext, progId] of released) {
      const association = config.fileAssociations.find(
        (entry: { ext: string }) => entry.ext === ext,
      )
      expect(association?.name, `.${ext} class name in the installer script`).toBe(progId)

  it('keeps plain text, JSON and legacy .doc/.dot/.ppt off the Windows default list', () => {
    // the list moved from the installer to the runtime module — same rule
    const winExts = windowsAssocEntries().map((entry) => entry.ext)
    for (const ext of ['txt', 'json', 'doc', 'dot', 'ppt']) {
      expect(winExts, `.${ext} must not become a Windows default opener`).not.toContain(ext)
    }
    for (const ext of ['docx', 'xlsx', 'pptx', 'pdf', 'md', 'html']) {
      expect(winExts, `.${ext} missing from the Windows associations`).toContain(ext)    }
    const register = nsh.match(/!macro OneDeskRegisterDefaultApp[\s\S]*?!macroend/)?.[0] ?? ''
    expect(register.indexOf('OneDeskOpenWithOnlyTypes')).toBeGreaterThan(-1)
    expect(register.indexOf('OneDeskOpenWithOnlyTypes')).toBeLessThan(
      register.indexOf('onedeskClassLoop:'),
    )
  })

  it('ships an icon file for every icon name the runtime references', () => {
    for (const icon of new Set(assocJson.associations.map((entry) => entry.icon))) {
      expect(
        existsSync(resolve(import.meta.dirname, `../build/${icon}.ico`)),
        `build/${icon}.ico missing — the runtime DefaultIcon would fall back`,
      ).toBe(true)
    }
  })
})


const EXE = 'C:\\Users\\me\\AppData\\Local\\Programs\\OneDesk\\OneDesk.exe'
const RESOURCES = 'C:\\Users\\me\\AppData\\Local\\Programs\\OneDesk\\resources'
const LABELS = { ask: 'ask?', register: 'register', skip: 'skip' }

interface FakeDeps {
  deps: Parameters<typeof createFileAssociationsService>[0]
  calls: { cmd: string; args: string[] }[]
  askLog: number[]
  setAsk: (button: number) => void
}

function tempUserData(): string {
  return mkdtempSync(join(tmpdir(), 'onedesk-assoc-'))
}

function fakeDeps(
  over: Partial<FakeDeps['deps']> = {},
): FakeDeps {
  const calls: { cmd: string; args: string[] }[] = []
  let askResponse = 0
  const askLog: number[] = []
  const run: RunCommand = async (cmd, args) => {
    calls.push({ cmd, args })
    return ''
  }
  // a resources dir that really holds the icons, so buildRegImportScript
  // takes the icon path instead of the executable-icon fallback
  const resourcesPath = tempUserData()
  writeFileSync(join(resourcesPath, 'docx.ico'), '')
  const deps = {
    platform: 'win32',
    packaged: true,
    exePath: EXE,
    resourcesPath,
    userDataDir: tempUserData(),
    run,
    labels: LABELS,
    ask: async (message: string, buttons: readonly string[]) => {
      askLog.push(message.length)
      expect(buttons.length).toBe(2)
      return askResponse
    },
    ...over,
  }
  return {
    deps,
    calls,
    askLog,
    setAsk: (button: number) => {
      askResponse = button
    },
  }
}

describe('the registered list', () => {
  it('drops the open-with-only extensions the installer never registered', () => {
    const exts = windowsAssocEntries().map((e) => e.ext)
    for (const only of ['txt', 'json', 'doc', 'dot', 'ppt']) expect(exts).not.toContain(only)
    for (const kept of ['docx', 'xlsx', 'pptx', 'pdf', 'html', 'whiteboard']) expect(exts).toContain(kept)
    expect(exts.length).toBe(21)
  })

  it('keeps the installer ProgID scheme "<name>.<ext>"', () => {
    const entry = windowsAssocEntries().find((e) => e.ext === 'docx')!
    expect(progIdOf(entry)).toBe('Word Document.docx')
  })
})

describe('buildRegImportScript', () => {
  it('mirrors the APP_ASSOCIATE macro layout, HKCU only', () => {
    const resources = tempUserData()
    writeFileSync(join(resources, 'docx.ico'), '')
    const script = buildRegImportScript(windowsAssocEntries(), {
      exePath: EXE,
      resourcesPath: resources,
    })
    expect(script.startsWith('Windows Registry Editor Version 5.00')).toBe(true)
    expect(script).toContain('[HKEY_CURRENT_USER\\Software\\Classes\\.docx]')
    expect(script).toContain('@="Word Document.docx"')
    expect(script).toContain(
      '[HKEY_CURRENT_USER\\Software\\Classes\\.docx\\OpenWithProgids]',
    )
    expect(script).toContain('"Word Document.docx"=hex(0):')
    expect(script).toContain('[HKEY_CURRENT_USER\\Software\\Classes\\Word Document.docx]')
    expect(script).toContain('@="Word Document"')
    expect(script).toContain(
      `[HKEY_CURRENT_USER\\Software\\Classes\\Word Document.docx\\DefaultIcon]`,
    )
    expect(script).toContain(`@="${join(resources, 'docx.ico').replace(/\\/g, '\\\\')},0"`)
    expect(script).toContain('[HKEY_CURRENT_USER\\Software\\Classes\\Word Document.docx\\shell]')
    expect(script).toContain('@="open"')
    expect(script).toContain('[HKEY_CURRENT_USER\\Software\\Classes\\Word Document.docx\\shell\\open]')
    expect(script).toContain('@="Open with OneDesk"')
    expect(script).toContain(
      '[HKEY_CURRENT_USER\\Software\\Classes\\Word Document.docx\\shell\\open\\command]',
    )
    expect(script).toContain(`@="\\"${EXE.replace(/\\/g, '\\\\')}\\" \\"%1\\""`)
    expect(script).not.toContain('HKEY_LOCAL_MACHINE')
  })

  it('escapes a path with spaces the way a .reg string needs it', () => {
    const resources = tempUserData()
    writeFileSync(join(resources, 'docx.ico'), '')
    const script = buildRegImportScript(windowsAssocEntries(), {
      exePath: 'C:\\Program Files\\OneDesk\\OneDesk.exe',
      resourcesPath: resources,
    })
    expect(script).toContain(
      `@="\\"C:\\\\Program Files\\\\OneDesk\\\\OneDesk.exe\\" \\"%1\\""`,
    )
  })

  it('covers every registered extension', () => {
    const script = buildRegImportScript(windowsAssocEntries(), {
      exePath: EXE,
      resourcesPath: RESOURCES,
    })
    for (const entry of windowsAssocEntries()) {
      expect(script).toContain(`[HKEY_CURRENT_USER\\Software\\Classes\\${progIdOf(entry)}]`)
    }
  })
})

describe('the powershell paths', () => {
  it('unregister removes every ProgID, reclaims defaults, then notifies Explorer', () => {
    const cmd = buildUnregisterCommand()
    expect(cmd).toContain('SHChangeNotify')
    expect(cmd).toContain('Remove-Item')
    expect(cmd).toContain('$k.DeleteValue("")')
    expect(cmd).toContain('$ow.DeleteValue($i.Prog)')
    for (const entry of windowsAssocEntries()) {
      expect(cmd).toContain(`Prog='${progIdOf(entry)}'`)
    }
  })

  it('the notify command is a standalone SHChangeNotify(SHCNE_ASSOCCHANGED)', () => {
    const cmd = buildShellNotifyCommand()
    expect(cmd).toContain('shell32.dll')
    expect(cmd).toContain('0x08000000')
    expect(cmd).toContain('0x1000')
  })
})

describe('the service', () => {
  it('is unavailable off Windows and in layouts without the icons', async () => {
    const mac = fakeDeps({ deps: undefined } as never)
    const macSvc = createFileAssociationsService({ ...mac.deps, platform: 'darwin' })
    expect(await macSvc.state()).toEqual({ available: false, registered: false })
    // no icons: an unpackaged/dev layout
    const noIcons = fakeDeps({
      deps: undefined,
    } as never)
    const bare = createFileAssociationsService({
      ...noIcons.deps,
      resourcesPath: tempUserData(),
    })
    expect(await bare.state()).toEqual({ available: false, registered: false })
  })

  it('prompts once on first launch and records the choice', async () => {
    const fake = fakeDeps()
    const svc = createFileAssociationsService(fake.deps)
    await svc.promptOnce()
    expect(fake.askLog).toHaveLength(1)
    const choicePath = join(fake.deps.userDataDir, 'file-associations.json')
    expect(JSON.parse(readFileSync(choicePath, 'utf8')).choice).toBe('registered')
    // one reg import for the whole list, then the shell refresh
    expect(fake.calls.map((c) => c.cmd)).toEqual(['reg', 'powershell.exe'])
    expect(fake.calls[0]!.args[0]).toBe('import')
    // a second launch never asks again
    await svc.promptOnce()
    expect(fake.askLog).toHaveLength(1)
  })

  it('a decline is remembered without touching the registry', async () => {
    const fake = fakeDeps()
    fake.setAsk(1)
    const svc = createFileAssociationsService(fake.deps)
    await svc.promptOnce()
    expect(fake.calls).toHaveLength(0)
    const choicePath = join(fake.deps.userDataDir, 'file-associations.json')
    expect(JSON.parse(readFileSync(choicePath, 'utf8')).choice).toBe('declined')
    await svc.promptOnce()
    expect(fake.askLog).toHaveLength(1)
  })

  it('repairs a registered choice whose registry entries vanished, silently', async () => {
    const fake = fakeDeps()
    const svc = createFileAssociationsService(fake.deps)
    await svc.promptOnce()
    expect(fake.askLog).toHaveLength(1)
    // simulate the cleanup: the probe query now fails
    const brokenRun: RunCommand = async (cmd, args) => {
      fake.calls.push({ cmd, args })
      if (cmd === 'reg' && args[0] === 'query') throw new Error('not found')
      return ''
    }
    const repaired = createFileAssociationsService({ ...fake.deps, run: brokenRun })
    await repaired.promptOnce()
    expect(fake.askLog).toHaveLength(1) // no second dialog
    expect(
      fake.calls.some((c) => c.cmd === 'reg' && c.args[0] === 'import'),
    ).toBe(true) // and the .reg is back
  })

  it('the settings switch registers and tears down, updating the choice file', async () => {
    const fake = fakeDeps()
    const svc = createFileAssociationsService(fake.deps)
    const on = await svc.set(true)
    expect(on).toEqual({ available: true, registered: true })
    expect(fake.calls.map((c) => c.cmd)).toEqual(['reg', 'powershell.exe'])
    const choicePath = join(fake.deps.userDataDir, 'file-associations.json')
    expect(JSON.parse(readFileSync(choicePath, 'utf8')).choice).toBe('registered')

    fake.calls.length = 0
    const off = await svc.set(false)
    expect(off).toEqual({ available: true, registered: false })
    expect(fake.calls.map((c) => c.cmd)).toEqual(['powershell.exe'])
    expect(JSON.parse(readFileSync(choicePath, 'utf8')).choice).toBe('declined')
  })

  it('state reflects a stale choice as unregistered', async () => {
    const fake = fakeDeps()
    const svc = createFileAssociationsService(fake.deps)
    expect(await svc.state()).toEqual({ available: true, registered: false })
    writeFileSync(
      join(fake.deps.userDataDir, 'file-associations.json'),
      JSON.stringify({ choice: 'registered' }),
    )
    // the probe (reg query) succeeds in this fake, so it reads as registered
    expect(await svc.state()).toEqual({ available: true, registered: true })
  })
})