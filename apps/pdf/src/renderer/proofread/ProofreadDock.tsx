/**
 * The proofread review dock (phases one + two): progress + stop while the pass
 * runs, then the unresolved suggestions as a list — page, error-type badge,
 * the quoted original against the proposed correction, and per-row accept /
 * reject. Clicking a row jumps the viewer to its page and flashes its on-page
 * annotation; clicking the annotation itself (PendingLayer) picks the row back.
 * Accepting lands the annotation on the PDF and — only while the rewrite
 * switch is on — the text edit; rejecting just dismisses. The parsed doc never
 * shows up here: only suggestions, like Word's results list.
 */
import { useEffect, useRef, type ReactElement } from 'react'

import { t } from '../i18n/locale'
import type { PdfProofreadSuggestion } from './pass'

/** idle → running → (review | stopped): the pass's own lifecycle */
export type ProofreadPhase = 'idle' | 'running' | 'review' | 'stopped'

export interface ProofreadDockUiState {
  phase: ProofreadPhase
  done: number
  total: number
}

export interface ProofreadDockProps {
  ui: ProofreadDockUiState
  suggestions: PdfProofreadSuggestion[]
  /** rows already resolved this session (annotation landed or dismissed) */
  resolvedCount: number
  /** the row highlighted because its on-page annotation was clicked */
  selectedId: number | null
  /** the rewrite-on-accept switch: when on, accepting also replaces the span */
  editTexts: boolean
  /** 1-based page + quads: the viewer jumps there and flashes the spot */
  onPick: (s: PdfProofreadSuggestion) => void
  onAccept: (s: PdfProofreadSuggestion) => void
  onReject: (s: PdfProofreadSuggestion) => void
  onSelect: (id: number | null) => void
  onToggleEditTexts: (on: boolean) => void
  onStop: () => void
  onClose: () => void
}

export function ProofreadDock({
  ui,
  suggestions,
  resolvedCount,
  selectedId,
  editTexts,
  onPick,
  onAccept,
  onReject,
  onSelect,
  onToggleEditTexts,
  onStop,
  onClose,
}: ProofreadDockProps): ReactElement | null {
  const listRef = useRef<HTMLUListElement>(null)
  // A picked annotation scrolls its row into view in the dock (the reverse
  // direction — row → page flash — is the caller's onPick)
  useEffect(() => {
    if (selectedId === null) return
    const row = listRef.current?.querySelector<HTMLLIElement>(`[data-proofread-id="${selectedId}"]`)
    row?.scrollIntoView({ block: 'nearest' })
  }, [selectedId])
  if (ui.phase === 'idle') return null
  const running = ui.phase === 'running'
  // A stopped pass keeps its partial list reviewable (the rows already found
  // are still actionable); only 'running' withholds it for the progress bar
  const review = !running
  return (
    <div className="pdf-proofread-dock" role="region" aria-label={t('pdfProofreadDockTitle')}>
      <header className="pdf-proofread-head">
        <span className="pdf-proofread-title">{t('pdfProofreadDockTitle')}</span>
        {running && (
          <span className="pdf-proofread-progress">
            {t('pdfProofreadRunning', { done: ui.done, total: ui.total })}
          </span>
        )}
        {running ? (
          <button className="pdf-proofread-close" onClick={onStop}>
            {t('pdfProofreadStop')}
          </button>
        ) : (
          <button
            className="pdf-proofread-close"
            aria-label={t('pdfProofreadClose')}
            onClick={onClose}
          >
            ×
          </button>
        )}
      </header>
      {running && (
        <div className="pdf-proofread-bar">
          <div
            className="pdf-proofread-bar-fill"
            style={{ width: ui.total > 0 ? `${Math.round((ui.done / ui.total) * 100)}%` : '0%' }}
          />
        </div>
      )}
      {review && suggestions.length > 0 && (
        <>
          <label className="pdf-proofread-switch" title={t('pdfProofreadEditTextsTip')}>
            <input
              type="checkbox"
              checked={editTexts}
              onChange={(e) => onToggleEditTexts(e.target.checked)}
            />
            <span>{t('pdfProofreadEditTexts')}</span>
          </label>
          <ul className="pdf-proofread-list" ref={listRef}>
            {suggestions.map((s) => (
              <li
                key={s.id}
                data-proofread-id={s.id}
                className={`pdf-proofread-item${s.id === selectedId ? ' pdf-proofread-item-selected' : ''}`}
              >
                <button
                  className="pdf-proofread-row"
                  onClick={() => {
                    onSelect(s.id)
                    onPick(s)
                  }}
                  title={t('pdfProofreadPage', { page: s.page })}
                >
                  <span className="pdf-proofread-row-meta">
                    <span className={`pdf-proofread-badge badge-${s.typeKey}`}>{t(s.typeKey)}</span>
                    <span className="pdf-proofread-page">
                      {t('pdfProofreadPage', { page: s.page })}
                    </span>
                  </span>
                  <span className="pdf-proofread-row-body">
                    {s.original !== '' && <del>{s.original}</del>}
                    {s.original !== '' && ' → '}
                    <ins>{s.correction}</ins>
                  </span>
                </button>
                <span className="pdf-proofread-actions">
                  <button
                    className="pdf-proofread-accept"
                    aria-label={t('pdfProofreadAccept')}
                    title={t('pdfProofreadAcceptTip')}
                    onClick={() => onAccept(s)}
                  >
                    ✓
                  </button>
                  <button
                    className="pdf-proofread-reject"
                    aria-label={t('pdfProofreadReject')}
                    title={t('pdfProofreadRejectTip')}
                    onClick={() => onReject(s)}
                  >
                    ×
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {!running && suggestions.length === 0 && ui.phase !== 'stopped' && (
        <div className="pdf-proofread-empty">
          {resolvedCount > 0 ? t('pdfProofreadResolved') : t('pdfProofreadClean')}
        </div>
      )}
    </div>
  )
}
