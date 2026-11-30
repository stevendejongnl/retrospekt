import { LitElement, css, html } from 'lit'
import { customElement, property, state } from 'lit/decorators.js'

import type { Card } from '../types'
import { designIcon } from '../icons'
import { baseStyles } from '../styles'
import { bacon } from '../theme'
import { renderCardText } from '../linkify'
import '../components/emoji-picker'

// Module-level fallback for Firefox, which clears dataTransfer between events
let _draggedCardId: string | null = null
let _draggedCardColumn: string | null = null
let _draggedCardCanGroup = false
let _draggedCardCanMove = false

export function getDraggedCardInfo(): {
  id: string | null
  column: string | null
  canGroup: boolean
  canMove: boolean
} {
  return { id: _draggedCardId, column: _draggedCardColumn, canGroup: _draggedCardCanGroup, canMove: _draggedCardCanMove }
}

function clearDraggedCard(): void {
  _draggedCardId = null
  _draggedCardColumn = null
  _draggedCardCanGroup = false
  _draggedCardCanMove = false
}

@customElement('retro-card')
export class RetroCard extends LitElement {
  @property({ type: Object }) card!: Card
  @property({ type: String }) participantName = ''
  @property({ type: Boolean }) canVote = false
  @property({ type: Boolean }) showVote = true
  @property({ type: Boolean }) canDelete = false
  @property({ type: Boolean }) canPublish = false
  @property({ type: Boolean }) canUnpublish = false
  @property({ type: Boolean }) canReact = false
  @property({ type: Boolean }) canAssign = false
  @property({ type: Boolean }) reactionsEnabled = true
  @property({ type: Array }) participantNames: string[] = []

  @property({ type: Boolean }) canEdit = false
  @property({ type: Boolean }) canGroup = false
  @property({ type: Boolean }) canMove = false
  // Touch screens: no dragging, so the card offers the same moves in a picker (set by retro-column from the same rules)
  @property({ type: Array }) moveTargets: string[] = []
  @property({ type: Array }) groupTargets: { id: string; text: string }[] = []

  @state() private isDragOver = false
  @state() private editing = false
  @state() private editText = ''
  @state() private assigning = false

  private _halalListener!: EventListener

  connectedCallback(): void {
    super.connectedCallback()
    this._halalListener = () => { this.requestUpdate() }
    window.addEventListener('retro-halal-change', this._halalListener)
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    window.removeEventListener('retro-halal-change', this._halalListener)
  }

  static styles = [baseStyles, css`
    :host {
      display: block;
    }
    .card {
      background: var(--retro-glass-bg-medium);
      border: 1px solid var(--retro-glass-border);
      border-left: 3px solid var(--card-edge, var(--retro-border-strong));
      border-radius: var(--retro-radius-md);
      padding: 12px 14px;
      margin-bottom: 8px;
      box-shadow: var(--retro-glass-shadow);
    }
    .card.draft {
      border-left-style: dashed;
    }
    .card.drag-over {
      outline: 2px dashed var(--retro-accent);
      outline-offset: 2px;
    }
    .card-text {
      font-size: 14px;
      line-height: 1.5;
      color: var(--retro-text-primary);
      margin-bottom: 10px;
      word-break: break-word;
      white-space: pre-wrap; /* keep the line breaks the author typed */
    }
    .card-text.editable {
      cursor: pointer;
    }
    .card-text.editable:hover {
      text-decoration: underline dotted var(--retro-text-muted);
    }
    .card-text a {
      color: var(--retro-accent-ink);
    }
    .card-text code {
      font-family: ui-monospace, SFMono-Regular, 'SF Mono', Menlo, monospace;
      font-size: 0.9em;
      background: var(--retro-bg-subtle);
      border-radius: 4px;
      padding: 1px 4px;
    }
    .card-text-image {
      display: block;
      max-width: 100%;
      max-height: 220px;
      border-radius: var(--retro-radius-sm);
      margin-top: 6px;
    }
    .card-edit-input {
      width: 100%;
      box-sizing: border-box;
      font-size: 14px;
      line-height: 1.55;
      font-family: inherit;
      color: var(--retro-text-primary);
      background: var(--retro-bg-surface);
      border: 1.5px solid var(--retro-accent);
      border-radius: var(--retro-radius-sm);
      padding: 4px 8px;
      margin-bottom: 10px;
      resize: none;
      outline: none;
      overflow: hidden;
    }
    .reactions-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px;
      margin-bottom: 8px;
    }
    .reaction-btn {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      background: var(--retro-bg-subtle);
      border: 1px solid var(--retro-border-default);
      border-radius: var(--retro-radius-md);
      padding: 2px 7px;
      font-size: 12px;
      cursor: pointer;
      font-family: inherit;
      transition: all 0.12s ease;
      line-height: 15px;
      height: 21px;
    }
    .reaction-btn:hover:not(:disabled) {
      border-color: var(--retro-accent-border);
      background: var(--retro-accent-tint);
    }
    .reaction-btn.reacted {
      background: var(--retro-accent-tint);
      border-color: color-mix(in srgb, var(--retro-accent) 50%, transparent);
    }
    .reaction-btn:disabled {
      cursor: default;
      /* a disabled button would grey its emoji; presenting shows reactions as plain chips */
      color: var(--retro-text-primary);
    }
    .reaction-count {
      font-size: 10px;
      font-weight: 600;
      color: var(--retro-text-secondary);
    }
    .assignee-row {
      margin-bottom: 8px;
    }
    .assignee-chip {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      background: var(--retro-accent-tint);
      border: 1px solid color-mix(in srgb, var(--retro-accent) 35%, transparent);
      border-radius: var(--retro-radius-md);
      padding: 2px 8px 2px 8px;
      font-size: 11px;
      color: var(--retro-accent-ink);
      font-weight: 500;
    }
    .unassign-btn {
      background: none;
      border: none;
      cursor: pointer;
      color: var(--retro-text-secondary);
      font-size: 12px;
      font-family: inherit;
      padding: 0;
      margin-left: 2px;
      transition: color 0.12s;
    }
    .unassign-btn:hover {
      color: var(--retro-error);
    }
    .assign-select {
      font-size: 11px;
      padding: 2px 6px;
      border: 1px solid var(--retro-border-default);
      border-radius: var(--retro-radius-sm);
      background: var(--retro-bg-surface);
      color: var(--retro-text-secondary);
      font-family: inherit;
      cursor: pointer;
    }
    .assign-select:focus {
      outline: none;
      border-color: var(--retro-accent);
    }
    /* Matches emoji-picker's .trigger, its neighbour in the footer */
    .assign-btn {
      width: 24px;
      height: 24px;
      border-radius: 50%;
      border: 1px solid var(--retro-border-default);
      background: var(--retro-bg-subtle);
      color: var(--retro-text-secondary);
      cursor: pointer;
      font-size: 11px;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 0;
    }
    .assign-btn:hover {
      border-color: var(--retro-accent);
      color: var(--retro-accent);
    }
    .card-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .card-meta {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
    }
    .card-author {
      font-size: 11px;
      color: var(--retro-text-muted);
      font-weight: 500;
      letter-spacing: 0.2px;
    }
    .draft-badge {
      font-size: 10px;
      font-weight: 700;
      color: var(--retro-accent-ink);
      background: var(--retro-accent-tint);
      text-transform: uppercase;
      letter-spacing: 0.4px;
      border-radius: var(--retro-radius-sm);
      padding: 1px 6px;
    }
    .card-actions {
      display: flex;
      align-items: center;
      gap: 4px;
    }
    .vote-btn {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      /* enabled: a white pill with a firm outline, so it reads as pressable on the light theme */
      background: var(--retro-bg-surface);
      border: 1px solid var(--retro-border-strong);
      border-radius: 999px;
      padding: 3px 10px;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      color: var(--retro-text-primary);
      transition: all 0.12s ease;
      font-family: inherit;
    }
    .vote-btn:hover:not(:disabled) {
      border-color: var(--retro-accent-border);
      color: var(--retro-accent-ink);
      background: var(--retro-accent-tint);
    }
    .vote-btn.voted {
      background: var(--retro-accent);
      border-color: var(--retro-accent);
      color: var(--retro-accent-contrast);
      font-weight: 600;
    }
    .vote-btn:disabled {
      cursor: default;
    }
    /* disabled: flat and dimmed, never confusable with the enabled pill (a vote you cast stays accent) */
    .vote-btn:disabled:not(.voted) {
      background: var(--retro-bg-subtle);
      border-color: var(--retro-border-default);
      color: var(--retro-text-secondary);
      opacity: 0.55;
    }
    /* presenting: nobody can vote on the meeting screen, so the count is a plain chip */
    :host([presenting]) .vote-btn:disabled {
      opacity: 1;
    }
    .publish-btn {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      background: var(--retro-bg-subtle);
      border: 1px solid var(--retro-border-default);
      border-radius: var(--retro-radius-sm);
      padding: 3px 10px;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      color: var(--retro-accent-ink);
      font-family: inherit;
      transition: opacity 0.12s ease;
    }
    .publish-btn:hover {
      opacity: 0.85;
    }
    .delete-btn {
      background: none;
      border: none;
      cursor: pointer;
      color: var(--retro-text-secondary);
      font-size: 14px;
      font-family: inherit;
      padding: 2px 4px;
      transition: color 0.12s;
    }
    .delete-btn:hover {
      color: var(--retro-error);
    }
    .unpublish-btn {
      background: none;
      border: none;
      cursor: pointer;
      color: var(--retro-text-secondary);
      font-size: 11px;
      padding: 2px 4px;
      font-family: inherit;
      transition: color 0.12s;
    }
    .unpublish-btn:hover {
      color: var(--retro-accent-ink);
    }

    /* Phones: nothing under 11 px */
    @media (max-width: 640px) {
      .reaction-count,
      .draft-badge {
        font-size: 11px;
      }
    }

    /* Touch screens only: the picker is the whole button, drawn as an icon, so there is nothing to drag */
    .touch-move {
      display: none;
    }
    @media (pointer: coarse) {
      .touch-move {
        position: relative;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 32px;
        height: 32px;
        border-radius: 50%;
        background: var(--retro-bg-subtle);
        border: 1px solid var(--retro-border-default);
        color: var(--retro-text-secondary);
      }
      .touch-move svg {
        pointer-events: none;
      }
      .move-select {
        position: absolute;
        inset: -1px; /* over the circle's border too, so the whole 32 px is the target */
        width: calc(100% + 2px);
        height: calc(100% + 2px);
        opacity: 0;
        font-size: 16px; /* anything smaller makes iOS zoom the page */
      }
    }
  `]

  private get hasVoted(): boolean {
    return this.card.votes.some((v) => v.participant_name === this.participantName)
  }

  private get reactionGroups(): { emoji: string; displayEmoji: string; count: number; myReaction: boolean }[] {
    const distinctEmoji = [...new Set(this.card.reactions.map((r) => r.emoji))]
    return distinctEmoji.map((emoji) => ({
      emoji,
      displayEmoji: emoji === '🥓' ? bacon() : emoji,
      count: this.card.reactions.filter((r) => r.emoji === emoji).length,
      myReaction: this.card.reactions.some(
        (r) => r.emoji === emoji && r.participant_name === this.participantName,
      ),
    }))
  }

  private onVoteClick(): void {
    const type = this.hasVoted ? 'unvote' : 'vote'
    this.dispatchEvent(
      new CustomEvent(type, {
        detail: { cardId: this.card.id },
        bubbles: true,
        composed: true,
      }),
    )
  }

  private onDeleteClick(): void {
    this.dispatchEvent(
      new CustomEvent('delete-card', {
        detail: { cardId: this.card.id },
        bubbles: true,
        composed: true,
      }),
    )
  }

  private onTextClick(e: Event): void {
    if (!this.canEdit) return
    // A link/image inside the text should open, not trigger edit mode.
    if ((e.target as HTMLElement).closest('a')) return
    this.editText = this.card.text
    this.editing = true
    void this.updateComplete.then(() => {
      const input = this.shadowRoot?.querySelector<HTMLTextAreaElement>('.card-edit-input')
      if (!input) return
      this.fitEditInput(input)
      input.focus()
    })
  }

  /** The box does not scroll, so it has to be as tall as the text. */
  private fitEditInput(input: HTMLTextAreaElement): void {
    input.style.height = 'auto'
    input.style.height = `${input.scrollHeight + input.offsetHeight - input.clientHeight}px`
  }

  /** Same keys as the add-card box: Enter is a new line, Ctrl/Cmd+Enter saves (so does leaving the box). */
  private onEditKeydown(e: KeyboardEvent): void {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      this._saveEdit()
    } else if (e.key === 'Escape') {
      this.editing = false
    }
  }

  private _saveEdit(): void {
    const text = this.editText.trim()
    if (text && text !== this.card.text) {
      this.dispatchEvent(
        new CustomEvent('edit-card', {
          detail: { cardId: this.card.id, text },
          bubbles: true,
          composed: true,
        }),
      )
    }
    this.editing = false
  }

  private onPublishClick(): void {
    this.dispatchEvent(
      new CustomEvent('publish-card', {
        detail: { cardId: this.card.id },
        bubbles: true,
        composed: true,
      }),
    )
  }

  private onUnpublishClick(): void {
    this.dispatchEvent(
      new CustomEvent('unpublish-card', {
        detail: { cardId: this.card.id },
        bubbles: true,
        composed: true,
      }),
    )
  }

  private onReactClick(emoji: string, myReaction: boolean): void {
    const type = myReaction ? 'unreact' : 'react'
    this.dispatchEvent(
      new CustomEvent(type, {
        detail: { cardId: this.card.id, emoji },
        bubbles: true,
        composed: true,
      }),
    )
  }

  private onPickEmoji(e: CustomEvent<{ emoji: string }>): void {
    const { emoji } = e.detail
    const myReaction = this.card.reactions.some(
      (r) => r.emoji === emoji && r.participant_name === this.participantName,
    )
    this.onReactClick(emoji, myReaction)
  }

  private onAssignChange(e: Event): void {
    const assignee = (e.target as HTMLSelectElement).value
    if (!assignee) return
    this.dispatchEvent(
      new CustomEvent('assign-card', {
        detail: { cardId: this.card.id, assignee },
        bubbles: true,
        composed: true,
      }),
    )
      ; (e.target as HTMLSelectElement).value = ''
    this.assigning = false
  }

  private onAssignClick(): void {
    this.assigning = true
    void this.updateComplete.then(() => {
      (this.shadowRoot?.querySelector('.assign-select') as HTMLElement | null)?.focus()
    })
  }

  private onUnassignClick(): void {
    this.dispatchEvent(
      new CustomEvent('unassign-card', {
        detail: { cardId: this.card.id },
        bubbles: true,
        composed: true,
      }),
    )
  }

  /** The phone's own picker: "move:<column>" or "group:<card id>", then the same events dragging fires. */
  private onTouchMove(e: Event): void {
    const select = e.target as HTMLSelectElement
    const [kind, ...rest] = select.value.split(':')
    const value = rest.join(':')
    select.value = ''
    if (kind === 'move') {
      this.dispatchEvent(new CustomEvent('move-card', { bubbles: true, composed: true, detail: { cardId: this.card.id, column: value } }))
    } else if (kind === 'group') {
      this.dispatchEvent(new CustomEvent('group-cards', { bubbles: true, composed: true, detail: { cardId: this.card.id, targetCardId: value } }))
    }
  }

  private _onDragStart(e: DragEvent): void {
    _draggedCardId = this.card.id
    _draggedCardColumn = this.card.column
    _draggedCardCanGroup = this.canGroup
    _draggedCardCanMove = this.canMove
    e.dataTransfer?.setData('text/plain', this.card.id)
  }

  // Grouping: a groupable card dropped onto another groupable card in the same column.
  // Anything else bubbles up to retro-column, which handles moves to another column.
  private _isGroupDrop(sourceId: string | null | undefined): boolean {
    return !!sourceId && sourceId !== this.card.id && this.canGroup && _draggedCardCanGroup &&
      _draggedCardColumn === this.card.column
  }

  private _onDragOver(e: DragEvent): void {
    const sourceId = e.dataTransfer?.getData('text/plain') || _draggedCardId
    if (this._isGroupDrop(sourceId)) {
      e.preventDefault()
      this.isDragOver = true
    }
  }

  private _onDragLeave(): void {
    this.isDragOver = false
  }

  private _onDrop(e: DragEvent): void {
    this.isDragOver = false
    const sourceId = e.dataTransfer?.getData('text/plain') || _draggedCardId
    if (!this._isGroupDrop(sourceId)) return
    e.preventDefault()
    e.stopPropagation()
    this.dispatchEvent(new CustomEvent('group-cards', {
      bubbles: true,
      composed: true,
      detail: { cardId: sourceId, targetCardId: this.card.id },
    }))
    clearDraggedCard()
  }

  render() {
    const { card, canVote, canDelete, canPublish, canUnpublish } = this
    const groups = this.reactionGroups
    return html`
      <div
        class="card ${canPublish ? 'draft' : ''} ${this.isDragOver ? 'drag-over' : ''}"
        draggable=${this.canGroup || this.canMove ? 'true' : 'false'}
        @dragstart=${this._onDragStart}
        @dragend=${clearDraggedCard}
        @dragover=${this._onDragOver}
        @dragleave=${this._onDragLeave}
        @drop=${this._onDrop}
      >
        ${this.editing
          ? html`<textarea
              class="card-edit-input"
              .value=${this.editText}
              rows="3"
              @input=${(e: Event) => {
                const input = e.target as HTMLTextAreaElement
                this.editText = input.value
                this.fitEditInput(input)
              }}
              @keydown=${this.onEditKeydown}
              @blur=${() => { if (this.editing) this._saveEdit() }}
            ></textarea>`
          : html`<p
              class="card-text ${this.canEdit ? 'editable' : ''}"
              @click=${this.onTextClick}
            >${renderCardText(card.text)}</p>`}

        ${this.reactionsEnabled && groups.length > 0
        ? html`
              <div class="reactions-row">
                ${groups.map(
          (g) => html`
                    <button
                      class="reaction-btn ${g.myReaction ? 'reacted' : ''}"
                      ?disabled=${!this.canReact}
                      @click=${() => { if (this.canReact) this.onReactClick(g.emoji, g.myReaction) }}
                      title="${g.displayEmoji}"
                    >
                      ${g.displayEmoji}<span class="reaction-count">${g.count}</span>
                    </button>
                  `,
        )}
                ${this.canReact
          ? html`<emoji-picker @pick-emoji=${this.onPickEmoji}></emoji-picker>`
          : ''}
              </div>
            `
        : ''}

        ${card.assignee || (this.canAssign && this.assigning)
        ? html`
              <div class="assignee-row">
                ${card.assignee
            ? html`
                      <span class="assignee-chip">
                        Assigned: ${card.assignee}
                        ${this.canAssign
                ? html`<button class="unassign-btn" @click=${this.onUnassignClick} title="Remove assignee">×</button>`
                : ''}
                      </span>
                    `
            : html`
                      <select
                        class="assign-select"
                        @change=${this.onAssignChange}
                        @blur=${() => { this.assigning = false }}
                      >
                        <option value="">Assign to…</option>
                        ${this.participantNames.map(
              (name) => html`<option value="${name}">${name}</option>`,
            )}
                      </select>
                    `}
              </div>
            `
        : ''}

        <div class="card-footer">
          <div class="card-meta">
            <span class="card-author">${card.author_name}</span>
            ${canPublish ? html`<span class="draft-badge">draft</span>` : ''}
          </div>
          <div class="card-actions">
            ${this.reactionsEnabled && this.canReact && groups.length === 0
        ? html`<emoji-picker @pick-emoji=${this.onPickEmoji}></emoji-picker>`
        : ''}
            ${this.moveTargets.length || this.groupTargets.length
        ? html`<span class="touch-move">
                  <select class="move-select" aria-label="Move or group this card" @change=${this.onTouchMove}>
                    <option value="">Move or group…</option>
                    ${this.moveTargets.length
            ? html`<optgroup label="Move to">${this.moveTargets.map((column) => html`<option value=${`move:${column}`}>${column}</option>`)}</optgroup>`
            : ''}
                    ${this.groupTargets.length
            ? html`<optgroup label="Group with">${this.groupTargets.map((target) => html`<option value=${`group:${target.id}`}>${target.text}</option>`)}</optgroup>`
            : ''}
                  </select>
                  ${designIcon('move', 14)}
                </span>`
        : ''}
            ${this.canAssign && !card.assignee && !this.assigning
        ? html`<button class="assign-btn" @click=${this.onAssignClick} title="Assign to…">
                  ${designIcon('user', 13)}
                </button>`
        : ''}
            ${canUnpublish
        ? html`<button class="unpublish-btn" @click=${this.onUnpublishClick} title="Unpublish card">
                  Unpublish
                </button>`
        : ''}
            ${canPublish
        ? html`
                  <button class="publish-btn" @click=${this.onPublishClick} title="Publish card">
                    Publish
                  </button>
                `
        : this.showVote
          ? html`
                  <button
                    class="vote-btn ${this.hasVoted ? 'voted' : ''}"
                    ?disabled=${!canVote}
                    @click=${this.onVoteClick}
                    title="${this.hasVoted ? 'Remove vote' : 'Vote'}"
                  >
                    ${designIcon('thumb', 13)} ${card.votes.length}
                  </button>
                `
          : ''}
            ${canDelete
        ? html`<button class="delete-btn" @click=${this.onDeleteClick} title="Delete card">
                  ×
                </button>`
        : ''}
          </div>
        </div>
      </div>
    `
  }
}
