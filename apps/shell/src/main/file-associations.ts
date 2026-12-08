/**
 * Windows document associations — registered by the app, not the installer.
 *
 * The NSIS build no longer bakes fileAssociations in (see electron-builder.cjs):
 * on first run the user is asked once whether OneDesk should appear in the
 * "Open with" menu for document types, and a settings switch keeps the choice
 * reversible afterwards. Registration mirrors exactly what the installer's
 * APP_ASSOCIATE macro used to write, into HKCU only:
 *
 *   HKCU\Software\Classes\.docx            @ = "Word Document.docx"
 *   HKCU\Software\Classes\.docx\OpenWithProgids  "Word Document.docx" = (none)
 *   HKCU\...\Word Document.docx            @ = "<description>"
 *   HKCU\...\Word Document.docx\DefaultIcon      @ = "<resources>\docx.ico,0"
 *   HKCU\...\Word Document.docx\shell    @ = "open"
 *   HKCU\...\Word Document.docx\shell\open     @ = "Open with OneDesk"
 *   HKCU\...\Word Document.docx\shell\open\command  @ = "<exe> "%1""
 *
 * Registering writes one generated .reg file and imports it in a single
 * `reg import` call; unregistering is one PowerShell call (a .reg file cannot
 * express deletions). Both end with an SHChangeNotify so Explorer refreshes
 * without the restart that made leftover registrations so annoying.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { RunCommand } from './default-app'
import assocData from '../../file-associations.json'

export interface AssocEntry {
  ext: string
  name: string
  description?: string
  icon: string
  /** prose for maintainers, carried over from the electron-builder config */
  note?: string
}

interface AssocData {
  associations: AssocEntry[]
  winOpenWithOnly: string[]
}

const DATA = assocData as AssocData
const OPEN_WITH_ONLY = new Set(DATA.winOpenWithOnly)

/** the entries the Windows runtime registers — the installer's win list */
export function windowsAssocEntries(): AssocEntry[] {
  return DATA.associations.filter((a) => !OPEN_WITH_ONLY.has(a.ext))
}

/** ProgID the installer's APP_ASSOCIATE used: "<name>.<ext>" */
export function progIdOf(entry: AssocEntry): string {
  return `${entry.name}.${entry.ext}`
}

/** a .reg string value: quotes escaped, backslashes doubled (dsv format) */
function regValue(text: string): string {
  return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

/**
 * The full .reg file that recreates every association. Idempotent: importing
 * twice writes the same keys. Icons come from resources/ beside the app; a
 * missing icon file falls back to the executable's own icon (macro's $appExe,0).
 */
export function buildRegImportScript(
  entries: readonly AssocEntry[],
  deps: { exePath: string; resourcesPath: string },
): string {
  const lines = ['Windows Registry Editor Version 5.00', '']
  for (const entry of entries) {
    const prog = progIdOf(entry)
    const classKey = prog.replace(/\./g, '\\.')
    lines.push(`[HKEY_CURRENT_USER\\Software\\Classes\\.${entry.ext}]`)
    lines.push(`@=${regValue(prog)}`)
    lines.push('')
    lines.push(`[HKEY_CURRENT_USER\\Software\\Classes\\.${entry.ext}\\OpenWithProgids]`)
    // WriteRegNone: an entry with no data — hex(0) is the empty REG_NONE
    lines.push(`"${prog}"=hex(0):`)
    lines.push('')
    const desc = entry.description ?? entry.name
    lines.push(`[HKEY_CURRENT_USER\\Software\\Classes\\${prog}]`)
    lines.push(`@=${regValue(desc)}`)
    lines.push('')
    const icon = join(deps.resourcesPath, `${entry.icon}.ico`)
    lines.push(`[HKEY_CURRENT_USER\\Software\\Classes\\${prog}\\DefaultIcon]`)
    lines.push(`@=${regValue(existsSync(icon) ? `${icon},0` : `${deps.exePath},0`)}`)
    lines.push('')
    lines.push(`[HKEY_CURRENT_USER\\Software\\Classes\\${prog}\\shell]`)
    lines.push('@="open"')
    lines.push('')
    lines.push(`[HKEY_CURRENT_USER\\Software\\Classes\\${prog}\\shell\\open]`)
    lines.push('@="Open with OneDesk"')
    lines.push('')
    lines.push(`[HKEY_CURRENT_USER\\Software\\Classes\\${prog}\\shell\\open\\command]`)
    lines.push(`@=${regValue(`"${deps.exePath}" "%1"`)}`)
    lines.push('')
  }
  return lines.join('\r\n')
}

/** PowerShell command text: remove every ProgID + reclaim .ext defaults + refresh Explorer */
export function buildUnregisterCommand(): string {
  const items = windowsAssocEntries()
    .map((entry) => `@{Ext='${entry.ext}';Prog='${progIdOf(entry)}'}`)
    .join(',')
  return [
    '$ErrorActionPreference="SilentlyContinue"',
    // the DllImport's C# code lives inside a single-quoted PowerShell string,
    // so its double quotes need no escaping beyond the command line's own
    "Add-Type -Name W -Namespace N -MemberDefinition '[DllImport(\"shell32.dll\")] public static extern void SHChangeNotify(int a, int b, System.IntPtr c, System.IntPtr d)'",
    `$items = @(${items})`,
    'foreach ($i in $items) {',
    '  Remove-Item -Path ("HKCU:\\Software\\Classes\\" + $i.Prog) -Recurse -Force',
    '  $k = Get-Item ("HKCU:\\Software\\Classes\\." + $i.Ext)',
    '  if ($k -and $k.GetValue("") -eq $i.Prog) { $k.DeleteValue("") }',
    '  $ow = Get-Item ("HKCU:\\Software\\Classes\\." + $i.Ext + "\\OpenWithProgids")',
    '  if ($ow) { $ow.DeleteValue($i.Prog) }',
    '}',
    '[N.W]::SHChangeNotify(0x08000000, 0x1000, [IntPtr]::Zero, [IntPtr]::Zero)',
  ].join(' ')
}

export type AssocChoice = 'registered' | 'declined'

interface ChoiceFile {
  choice?: AssocChoice
}

export interface FileAssociationsDeps {
  platform: string
  packaged: boolean
  exePath: string
  resourcesPath: string
  userDataDir: string
  run: RunCommand
  /** the opt-in dialog: resolves the button index (0 = register) */
  ask: (message: string, buttons: readonly string[]) => Promise<number>
  /** labels for the opt-in dialog; injected so tests stay label-free */
  labels: { ask: string; register: string; skip: string }
}

export interface FileAssociationsState {
  /** win32 + a packaged layout with the icons present */
  available: boolean
  registered: boolean
}

export interface FileAssociationsService {
  state(): Promise<FileAssociationsState>
  /** apply an explicit choice (settings switch): register or tear down */
  set(on: boolean): Promise<FileAssociationsState>
  /** first-run: ask once when no choice exists; silently repair a registered one */
  promptOnce(): Promise<void>
}

/** the ProgID whose intact shell\open\command proves registration survived */
const PROBE = () => {
  const first = windowsAssocEntries()[0]!
  return `HKCU\\Software\\Classes\\${progIdOf(first)}\\shell\\open\\command`
}

export function createFileAssociationsService(
  deps: FileAssociationsDeps,
): FileAssociationsService {
  const choicePath = join(deps.userDataDir, 'file-associations.json')
  let registering: Promise<void> | null = null

  function available(): boolean {
    return (
      deps.platform === 'win32' &&
      deps.packaged &&
      existsSync(join(deps.resourcesPath, 'docx.ico'))
    )
  }

  function readChoice(): AssocChoice | null {
    try {
      const parsed = JSON.parse(readFileSync(choicePath, 'utf8')) as ChoiceFile
      return parsed.choice === 'registered' || parsed.choice === 'declined'
        ? parsed.choice
        : null
    } catch {
      return null
    }
  }

  function writeChoice(choice: AssocChoice): void {
    try {
      mkdirSync(deps.userDataDir, { recursive: true })
      writeFileSync(choicePath, JSON.stringify({ choice }, null, 2) + '\n')
    } catch {
      // a settings file we cannot write only costs the next prompt
    }
  }

  /** true when the .reg's first association is intact in the registry */
  async function registeredNow(): Promise<boolean> {
    try {
      await deps.run('reg', ['query', PROBE()])
      return true
    } catch {
      return false
    }
  }

  function register(): Promise<void> {
    registering ??= (async () => {
      const script = buildRegImportScript(windowsAssocEntries(), {
        exePath: deps.exePath,
        resourcesPath: deps.resourcesPath,
      })
      const tmp = join(deps.userDataDir, 'file-associations.reg')
      mkdirSync(deps.userDataDir, { recursive: true })
      writeFileSync(tmp, script)
      await deps.run('reg', ['import', tmp])
      // best-effort: a missing shell refresh costs stale menus, not correctness
      await deps
        .run('powershell.exe', [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          buildShellNotifyCommand(),
        ])
        .catch(() => undefined)
    })()
    const done = registering.finally(() => {
      if (registering === done) registering = null
    })
    return done
  }

  function unregister(): Promise<void> {
    return deps
      .run('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        buildUnregisterCommand(),
      ])
      .then(() => undefined)
  }

  return {
    async state() {
      if (!available()) return { available: false, registered: false }
      return { available: true, registered: readChoice() === 'registered' && (await registeredNow()) }
    },
    async set(on) {
      if (!available()) return { available: false, registered: false }
      if (on) {
        await register()
        writeChoice('registered')
      } else {
        await unregister()
        writeChoice('declined')
      }
      return { available: true, registered: on }
    },
    async promptOnce() {
      if (!available()) return
      const choice = readChoice()
      if (choice === 'registered') {
        // the registry was cleaned behind our back (or an update moved things):
        // re-import without asking — the user already said yes once
        if (!(await registeredNow())) await register().catch(() => undefined)
        return
      }
      if (choice !== null) return
      const response = await deps.ask(deps.labels.ask, [deps.labels.register, deps.labels.skip])
      if (response === 0) {
        await register().catch(() => undefined)
        writeChoice('registered')
      } else {
        writeChoice('declined')
      }
    },
  }
}

/** Explorer refresh on its own, for the register path (unregister embeds one) */
export function buildShellNotifyCommand(): string {
  return [
    'Add-Type -Name W -Namespace N -MemberDefinition \'[DllImport("shell32.dll")] public static extern void SHChangeNotify(int a, int b, System.IntPtr c, System.IntPtr d)\'',
    '[N.W]::SHChangeNotify(0x08000000, 0x1000, [IntPtr]::Zero, [IntPtr]::Zero)',
  ].join(' ')
}