/**
 * One-line dirty-change bus for the shell's tab strip: every editor family's
 * main-process module calls notifyTabDirtyChanged() when its unsaved-changes
 * mirror flips, and the shell re-lists tabs so a tab's dirty dot appears or
 * disappears without each app owning a dedicated channel to the shell.
 * Registration is process-wide; unsubscribe on teardown if the listener is
 * per-window (the shell registers one listener per process).
 */
type Listener = () => void

const listeners = new Set<Listener>()

export function onTabDirtyChanged(fn: Listener): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export function notifyTabDirtyChanged(): void {
  for (const fn of [...listeners]) fn()
}