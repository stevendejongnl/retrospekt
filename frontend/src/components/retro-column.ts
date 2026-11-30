import { baseStyles } from '../styles'
import { LitElement, css, html } from 'lit'
import type { TemplateResult } from 'lit'
import { customElement, property, state } from 'lit/decorators.js'

import type { Card, SessionPhase } from '../types'
import { COLUMN_COLORS, columnColorVar } from '../column-colors'
import type { ColumnColor } from '../column-colors'
import { designIcon, faIconStyles, iconLayerGroup, iconThumbsUp } from '../icons'
import './retro-card'
import { getDraggedCardInfo } from './retro-card'
import './emoji-picker'
import './gif-picker'

type CardItem =
  | { kind: 'single'; card: Card }
  | { kind: 'group'; groupId: string; cards: Card[] }

const isMac = navigator.userAgent.includes('Mac')
/* istanbul ignore next -- Mac keyboard shortcut: '⌘' branch unreachable on Linux/Chromium CI */
const modKey = isMac ? '⌘' : 'Ctrl'

@customElement('retro-column')
export class RetroColumn extends LitElement {
  @property({ type: String }) title = ''
  @property({ type: Array }) cards: Card[] = []
  @property({ type: String }) participantName = ''
  @property({ type: String }) phase: SessionPhase = 'collecting'
  @property({ type: String }) accent = '#e85d04'
  @property({ type: String }) color: ColumnColor | '' = ''
  @property({ type: Boolean }) isFacilitator = false
  // Presentation mode: published cards only, nothing to press (the board decides who the audience is)
  @property({ type: Boolean, reflect: true }) presenting = false
  // Every column of the board, for the touch picker's "Move to"
  @property({ type: Array }) columns: string[] = []
  @property({ type: Object }) participantColorMap: Record<string, string> = {}
  @property({ type: Array }) participantNames: string[] = []
  @property({ type: Boolean }) reactionsEnabled = true
  @property({ type: Boolean }) sortByVotes = false

  @state() private newCardText = ''
  @state() private isAdding = false
  @state() private editingTitle = false
  @state() private editTitleValue = ''
  @state() private expandedGroupId: string | null = null
  @state() private dragOverGroupId: string | null = null
  @state() private isMoveTarget = false

  static styles = [baseStyles, faIconStyles, css`
    :host {
      display: flex;
      flex-direction: column;
      flex: 1;
      min-width: 280px;
    }
    .column {
      /* tinted by the column's own colour, flat, no shadow */
      background: color-mix(in srgb, var(--col-accent) var(--retro-col-tint), var(--retro-glass-bg-light));
      border: 1px solid var(--retro-glass-border);
      border-radius: var(--retro-radius-lg);
      padding: 12px;
      height: 100%;
      display: flex;
      flex-direction: column;
    }
    .column-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 10px;
      padding: 0 4px;
      gap: 8px;
    }
    .column-title {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 14px;
      font-weight: 700;
      color: var(--retro-text-primary);
      letter-spacing: -0.01em;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .header-right {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    /* the design's header is as tall as the delete cross it draws; keep that height now the button only shows in edit mode */
    .header-right.facilitating {
      min-height: 19px;
    }
    .count-badge[role='button'] {
      cursor: pointer;
    }
    /* presenting: an empty column is just its note, not a drop zone */
    :host([presenting]) .cards-list.empty {
      display: none;
    }
    .empty-note {
      padding: 18px 12px;
      border-radius: var(--retro-radius-md);
      border: 1px dashed var(--retro-border-default);
      text-align: center;
      font-size: 12px;
      color: var(--retro-text-muted);
    }
    .color-picker {
      display: flex;
      gap: 8px;
      padding: 0 2px 10px;
    }
    .color-swatch {
      width: 22px;
      height: 22px;
      padding: 0;
      border-radius: 50%;
      border: 2px solid transparent;
      cursor: pointer;
    }
    .color-swatch[aria-checked='true'] {
      border-color: var(--retro-text-primary);
    }
    .color-swatch:focus-visible {
      outline: 2px solid var(--retro-accent);
      outline-offset: 2px;
    }
    .count-badge {
      font-size: 11px;
      font-weight: 700;
      color: var(--retro-col-ink);
      border-radius: 999px;
      padding: 2px 8px;
      min-width: 22px;
      text-align: center;
    }
    .publish-all-btn {
      background: var(--retro-bg-subtle);
      border: 1px solid var(--retro-border-default);
      border-radius: var(--retro-radius-sm);
      padding: 2px 8px;
      font-size: 11px;
      font-weight: 500;
      color: var(--retro-accent-ink);
      cursor: pointer;
      font-family: inherit;
      transition: all 0.12s;
      white-space: nowrap;
    }
    .publish-all-btn:hover {
      border-color: var(--retro-accent-border);
      background: var(--retro-accent-tint);
    }
    .cards-list {
      flex: 1;
      overflow-y: auto;
    }
    .cards-list.empty {
      min-height: 100px;
    }
    .add-area {
      margin-top: 0;
    }
    .add-btn {
      width: 100%;
      background: transparent;
      border: 1px dashed color-mix(in srgb, var(--retro-text-primary) 10%, transparent);
      border-radius: var(--retro-radius-md);
      padding: 12px;
      cursor: pointer;
      color: var(--retro-text-muted);
      font-size: 13px;
      font-family: inherit;
      transition: border-color 0.12s, color 0.12s;
      text-align: center;
    }
    .add-btn:hover {
      border-color: var(--col-accent);
      color: var(--col-accent);
    }
    .add-form {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .textarea-row {
      display: flex;
      align-items: flex-end;
      gap: 6px;
    }
    textarea {
      flex: 1;
      padding: 10px 12px;
      border: 1px solid var(--retro-border-default);
      border-radius: var(--retro-radius-md);
      font-size: 13px;
      font-family: inherit;
      resize: vertical;
      min-height: 76px;
      box-sizing: border-box;
      line-height: 1.5;
      transition: border-color 0.12s;
      color: var(--retro-text-primary);
      background: var(--retro-glass-bg-medium);
      backdrop-filter: blur(var(--retro-glass-blur-light));
      -webkit-backdrop-filter: blur(var(--retro-glass-blur-light));
    }
    textarea:focus {
      outline: none;
      border-color: var(--col-accent);
    }
    .form-row {
      display: flex;
      gap: 6px;
    }
    .btn-submit {
      background: var(--col-accent);
      color: white;
      border: none;
      border-radius: var(--retro-radius-sm);
      padding: 7px 16px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      font-family: inherit;
    }
    .btn-submit:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }
    .btn-cancel {
      background: none;
      border: 1.5px solid var(--retro-border-default);
      border-radius: var(--retro-radius-sm);
      padding: 7px 14px;
      font-size: 13px;
      cursor: pointer;
      color: var(--retro-text-secondary);
      font-family: inherit;
    }
    .hint {
      font-size: 11px;
      color: var(--retro-text-disabled);
      text-align: right;
    }
    .title-input {
      font-size: 14px;
      font-weight: 700;
      color: var(--retro-text-primary);
      border: 1.5px solid var(--col-accent);
      border-radius: var(--retro-radius-sm);
      padding: 1px 6px;
      background: var(--retro-bg-surface);
      font-family: inherit;
      width: 100%;
      min-width: 0;
    }
    .title-input:focus {
      outline: none;
    }
    .delete-col-btn,
    .close-edit-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      background: none;
      border: none;
      cursor: pointer;
      font-family: inherit;
      color: var(--retro-text-muted);
      padding: 2px;
      transition: color 0.12s;
      flex-shrink: 0;
    }
    .delete-col-btn:hover,
    .close-edit-btn:hover {
      color: var(--retro-accent);
    }
    .sort-votes-btn {
      background: var(--retro-bg-subtle);
      border: 1px solid var(--retro-border-default);
      border-radius: var(--retro-radius-sm);
      padding: 2px 8px;
      font-size: 11px;
      font-weight: 500;
      color: var(--retro-text-secondary);
      cursor: pointer;
      font-family: inherit;
      transition: all 0.12s;
      white-space: nowrap;
    }
    .sort-votes-btn:hover {
      border-color: var(--retro-accent-border);
      color: var(--retro-accent-ink);
    }
    .sort-votes-btn.active {
      border-color: color-mix(in srgb, var(--retro-accent) 50%, transparent);
      color: var(--retro-accent-ink);
      font-weight: 600;
      background: var(--retro-accent-tint);
    }

    /* ── Card group stack ── */
    .stack-tile {
      background: var(--retro-bg-surface);
      border-radius: var(--retro-radius-sm);
      padding: 12px 14px;
      margin-bottom: 8px;
      box-shadow: 0 1px 3px var(--retro-card-shadow);
      border-left: 3px solid var(--col-accent);
      cursor: pointer;
      position: relative;
      transition: box-shadow 0.12s;
    }
    .stack-tile::before {
      content: '';
      position: absolute;
      top: -4px;
      left: 4px;
      right: 4px;
      bottom: 4px;
      background: var(--retro-bg-surface);
      border-radius: var(--retro-radius-sm);
      border-left: 3px solid var(--col-accent);
      box-shadow: 0 1px 3px var(--retro-card-shadow);
      z-index: -1;
    }
    .stack-tile:hover {
      box-shadow: 0 2px 8px var(--retro-card-shadow);
    }
    .stack-tile-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .stack-preview-text {
      font-size: 14px;
      line-height: 1.4;
      color: var(--retro-text-primary);
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .stack-count {
      font-size: 11px;
      font-weight: 700;
      color: white;
      background: var(--col-accent);
      border-radius: var(--retro-radius-md);
      padding: 1px 7px;
      min-width: 20px;
      text-align: center;
      flex-shrink: 0;
    }
    .stack-hint {
      font-size: 11px;
      color: var(--retro-text-disabled);
      margin-top: 4px;
    }
    .column.move-target {
      outline: 2px dashed var(--col-accent);
      outline-offset: -2px;
    }
    .stack-tile.drag-over {
      outline: 2px dashed var(--col-accent);
      outline-offset: 2px;
    }
    .stack-expanded {
      margin-bottom: 8px;
      border-left: 3px solid var(--col-accent);
      border-radius: var(--retro-radius-sm);
      overflow: hidden;
      background: color-mix(in srgb, var(--col-accent) 4%, transparent);
      padding-bottom: 4px;
    }
    .stack-expanded-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 6px 10px;
      background: color-mix(in srgb, var(--col-accent) 10%, transparent);
      border-radius: 0;
      border-left: none;
      margin-bottom: 0;
    }
    .stack-label {
      font-size: 12px;
      font-weight: 600;
      color: var(--col-accent);
    }
    .stack-collapse {
      background: none;
      border: none;
      cursor: pointer;
      font-size: 11px;
      color: var(--retro-text-disabled);
      font-family: inherit;
      padding: 2px 6px;
      border-radius: 4px;
      transition: color 0.12s;
    }
    .stack-collapse:hover {
      color: var(--retro-text-secondary);
    }
    .stack-card-wrapper {
      position: relative;
      padding: 0 8px;
    }
    .ungroup-btn {
      display: flex;
      align-items: center;
      gap: 4px;
      background: none;
      border: none;
      cursor: pointer;
      font-size: 11px;
      color: var(--retro-text-disabled);
      font-family: inherit;
      padding: 2px 6px 4px;
      transition: color 0.12s;
    }
    .ungroup-btn:hover {
      color: var(--retro-text-secondary);
    }
    .stack-vote-row {
      display: flex;
      justify-content: flex-end;
      padding: 4px 8px 4px;
    }
    .stack-tile .vote-btn {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 4px 10px;
      border: 1px solid var(--retro-border);
      border-radius: 999px;
      background: transparent;
      color: var(--retro-text-primary);
      font-size: 0.8rem;
      cursor: pointer;
    }
    .stack-tile .vote-btn.voted {
      background: var(--retro-accent);
      color: #fff;
      border-color: var(--retro-accent);
    }
    .stack-tile .vote-btn:disabled {
      opacity: 0.4;
      cursor: default;
    }
  `]

  private async submitCard(): Promise<void> {
    const text = this.newCardText.trim()
    if (!text || !this.participantName) return

    this.dispatchEvent(
      new CustomEvent('add-card', {
        detail: { column: this.title, text, authorName: this.participantName },
        bubbles: true,
        composed: true,
      }),
    )

    this.newCardText = ''
    this.isAdding = false
  }

  private onTextKeydown(e: KeyboardEvent): void {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      void this.submitCard()
    }
    if (e.key === 'Escape') {
      this.newCardText = ''
      this.isAdding = false
    }
  }

  private insertEmoji(emoji: string): void {
    const ta = this.shadowRoot?.querySelector('textarea') as HTMLTextAreaElement | null
    const start = ta?.selectionStart ?? this.newCardText.length
    const end = ta?.selectionEnd ?? this.newCardText.length
    this.newCardText = this.newCardText.slice(0, start) + emoji + this.newCardText.slice(end)
    void this.updateComplete.then(() => {
      const newTa = this.shadowRoot?.querySelector('textarea') as HTMLTextAreaElement | null
      if (newTa) {
        const pos = start + emoji.length
        newTa.setSelectionRange(pos, pos)
        newTa.focus()
      }
    })
  }

  private get hasUnpublishedCards(): boolean {
    return this.cards.some((c) => c.author_name === this.participantName && !c.published)
  }

  private onPublishAllClick(): void {
    this.dispatchEvent(
      new CustomEvent('publish-all-cards', {
        detail: { column: this.title },
        bubbles: true,
        composed: true,
      }),
    )
  }

  private startEditTitle(): void {
    this.editTitleValue = this.title
    this.editingTitle = true
  }

  private commitTitleEdit(): void {
    const newName = this.editTitleValue.trim()
    this.editingTitle = false
    if (!newName || newName === this.title) return
    this.dispatchEvent(
      new CustomEvent('rename-column', {
        detail: { oldName: this.title, newName },
        bubbles: true,
        composed: true,
      }),
    )
  }

  private onTitleKeydown(e: KeyboardEvent): void {
    if (e.key === 'Enter') this.commitTitleEdit()
    if (e.key === 'Escape') this.editingTitle = false
  }

  private get canPickColor(): boolean {
    return this.isFacilitator && this.phase !== 'closed'
  }

  /** Edit mode ends when focus leaves the title input, the colour swatches and the delete/close buttons. */
  private onEditFocusOut(e: FocusEvent): void {
    const next = e.relatedTarget as Node | null
    const root = this.shadowRoot
    const stays = next && (root?.querySelector('.title-input') === next
      || root?.querySelector('.color-picker')?.contains(next)
      || root?.querySelector('.delete-col-btn') === next
      || root?.querySelector('.close-edit-btn') === next)
    if (!stays) this.commitTitleEdit()
  }

  private pickColor(color: ColumnColor): void {
    if (color === this.color) return
    this.dispatchEvent(
      new CustomEvent('set-column-color', {
        detail: { column: this.title, color },
        bubbles: true,
        composed: true,
      }),
    )
  }

  private renderColorPicker(): TemplateResult | string {
    if (!this.editingTitle || !this.canPickColor) return ''
    return html`<div class="color-picker" role="radiogroup" aria-label="Column colour" @focusout=${this.onEditFocusOut}>
      ${COLUMN_COLORS.map(
        (color) => html`<button
          class="color-swatch"
          role="radio"
          data-color=${color}
          aria-label=${color}
          aria-checked=${color === this.color ? 'true' : 'false'}
          style="background:${columnColorVar(color)}"
          @mousedown=${(e: Event) => e.preventDefault()}
          @click=${() => this.pickColor(color)}
        ></button>`,
      )}
    </div>`
  }

  private onRemoveColumn(): void {
    this.dispatchEvent(
      new CustomEvent('remove-column', {
        detail: { column: this.title },
        bubbles: true,
        composed: true,
      }),
    )
  }

  private get visibleCards(): Card[] {
    if (this.presenting) {
      // Collecting is private, even for cards published before the facilitator stepped back
      if (this.phase === 'collecting') return []
      // The room sees what the team sees: published cards, none of anyone's drafts
      const published = this.cards.filter((c) => c.published)
      if (this.phase === 'closed' || (this.phase === 'discussing' && this.sortByVotes)) {
        return [...published].sort((a, b) => b.votes.length - a.votes.length)
      }
      return published
    }
    if (this.phase === 'collecting') {
      // During collection, each participant only sees their own cards
      return this.cards.filter((c) => c.author_name === this.participantName)
    }
    // During discussing/closed: published cards are visible to all;
    // unpublished cards are only visible to their author
    const visible = this.cards.filter((c) => c.published || c.author_name === this.participantName)
    if (this.phase === 'closed' || (this.phase === 'discussing' && this.sortByVotes)) {
      return [...visible].sort((a, b) => b.votes.length - a.votes.length)
    }
    return visible
  }

  private get cardItems(): CardItem[] {
    if (this.phase !== 'discussing') {
      return this.visibleCards.map((card) => ({ kind: 'single' as const, card }))
    }
    const seenGroups = new Set<string>()
    const result: CardItem[] = []
    for (const card of this.visibleCards) {
      if (card.group_id && card.published) {
        if (!seenGroups.has(card.group_id)) {
          seenGroups.add(card.group_id)
          const groupCards = this.visibleCards.filter(
            (c) => c.group_id === card.group_id && c.published,
          )
          result.push({ kind: 'group', groupId: card.group_id, cards: groupCards })
        }
        // else: already added as part of the group
      } else {
        result.push({ kind: 'single' as const, card })
      }
    }
    return result
  }

  updated(changedProps: Map<string, unknown>): void {
    if (changedProps.has('phase') && this.phase !== 'discussing') {
      this.expandedGroupId = null
    }
  }

  // A card dragged in from another column, which the dragging participant may move
  private _isMoveDrop(): boolean {
    const info = getDraggedCardInfo()
    return !!info.id && info.canMove && info.column !== this.title
  }

  private _onColumnDragOver(e: DragEvent): void {
    if (!this._isMoveDrop()) return
    e.preventDefault()
    this.isMoveTarget = true
  }

  private _onColumnDragLeave(e: DragEvent): void {
    // dragleave also fires when entering a child; only reset when leaving the column itself
    const column = e.currentTarget as HTMLElement
    if (!column.contains(e.relatedTarget as Node | null)) this.isMoveTarget = false
  }

  private _onColumnDrop(e: DragEvent): void {
    this.isMoveTarget = false
    if (!this._isMoveDrop()) return
    e.preventDefault()
    this.dispatchEvent(new CustomEvent('move-card', {
      bubbles: true,
      composed: true,
      detail: { cardId: getDraggedCardInfo().id, column: this.title },
    }))
  }

  private _dispatchUngroup(cardId: string): void {
    this.dispatchEvent(
      new CustomEvent('ungroup-card', {
        bubbles: true,
        composed: true,
        detail: { cardId },
      }),
    )
  }

  private _onStackVote(item: { groupId: string; cards: Card[] }): void {
    const hasVoted = item.cards.some((c) =>
      c.votes.some((v) => v.participant_name === this.participantName)
    ) && !this.presenting
    const eventType = hasVoted ? 'group-unvote' : 'group-vote'
    this.dispatchEvent(
      new CustomEvent(eventType, {
        bubbles: true,
        composed: true,
        detail: { groupCards: item.cards },
      }),
    )
  }

  private _renderStackVote(item: CardItem): TemplateResult {
    if (item.kind !== 'group') return html``
    const groupVoters = new Set(item.cards.flatMap((c) => c.votes.map((v) => v.participant_name)))
    const hasVotedOnGroup = item.cards.some((c) =>
      c.votes.some((v) => v.participant_name === this.participantName)
    )
    return html`
      <button
        class="vote-btn ${hasVotedOnGroup ? 'voted' : ''}"
        ?disabled=${this.presenting || this.phase !== 'discussing' || !this.participantName}
        title="${hasVotedOnGroup ? 'Remove vote from group' : 'Vote for group'}"
        @click=${() => this._onStackVote(item)}
      >
        ${iconThumbsUp()} ${groupVoters.size}
      </button>
    `
  }

  render() {
    const canAdd = !this.presenting && this.phase !== 'closed' && !!this.participantName
    const live = !this.presenting
    const accentStyle = `--col-accent: ${this.accent};`
    const items = this.cardItems
    const canReact = this.phase === 'discussing' || this.phase === 'closed'

    const renderSingleCard = (card: Card) => html`
      <retro-card
        .card=${card}
        .participantName=${this.participantName}
        .participantNames=${this.participantNames}
        .showVote=${this.phase !== 'collecting'}
        ?presenting=${this.presenting}
        ?canVote=${live && this.phase === 'discussing' &&
        card.published &&
        card.author_name !== this.participantName}
        ?canDelete=${live && card.author_name === this.participantName &&
        !card.group_id}
        ?canEdit=${live && card.author_name === this.participantName &&
        this.phase !== 'closed'}
        ?canPublish=${live && this.phase === 'discussing' &&
        !card.published &&
        card.author_name === this.participantName}
        ?canUnpublish=${live && card.published &&
        card.author_name === this.participantName &&
        !card.group_id}
        .reactionsEnabled=${this.reactionsEnabled}
        ?canReact=${live && canReact && card.published}
        ?canAssign=${live && this.phase !== 'collecting' &&
        card.published &&
        (card.author_name === this.participantName || this.isFacilitator)}
        ?canGroup=${live && this.phase === 'discussing' && card.published}
        ?canMove=${live && this.phase !== 'closed' &&
        !card.group_id &&
        (card.author_name === this.participantName || this.isFacilitator)}
        .moveTargets=${live && this.phase !== 'closed' && !card.group_id &&
        (card.author_name === this.participantName || this.isFacilitator)
          ? this.columns.filter((column) => column !== this.title)
          : []}
        .groupTargets=${live && this.phase === 'discussing' && card.published && !card.group_id
          ? this.visibleCards
            .filter((other) => other.id !== card.id && other.published && !other.group_id)
            .map((other) => ({ id: other.id, text: other.text }))
          : []}
        style="--card-edge: ${card.published ? 'var(--col-accent)' : 'var(--retro-text-muted)'}"
      ></retro-card>
    `

    return html`
      <div
        class="column ${this.isMoveTarget ? 'move-target' : ''}"
        style=${accentStyle}
        @dragover=${this._onColumnDragOver}
        @dragleave=${this._onColumnDragLeave}
        @drop=${this._onColumnDrop}
      >
        <div class="column-header">
          <span class="column-title" style="flex:1;min-width:0;">
            ${this.isFacilitator && this.phase === 'collecting'
              ? this.editingTitle
                ? html`<input
                    class="title-input"
                    .value=${this.editTitleValue}
                    @input=${(e: Event) => {
                      this.editTitleValue = (e.target as HTMLInputElement).value
                    }}
                    @blur=${this.onEditFocusOut}
                    @keydown=${this.onTitleKeydown}
                    @click=${(e: Event) => e.stopPropagation()}
                  />`
                : html`<span style="cursor:pointer" @click=${this.startEditTitle}>${this.title}</span>`
              : this.title}
          </span>
          <div class="header-right ${this.isFacilitator && this.phase === 'collecting' ? 'facilitating' : ''}">
            ${this.phase === 'discussing' && this.hasUnpublishedCards
              ? html`<button class="publish-all-btn" @click=${this.onPublishAllClick}>Publish all</button>`
              : ''}
            ${this.phase === 'discussing' && this.isFacilitator
              ? html`<button
                  class="sort-votes-btn ${this.sortByVotes ? 'active' : ''}"
                  title="${this.sortByVotes ? 'Default order' : 'Sort by votes'}"
                  @click=${() => {
                    this.dispatchEvent(new CustomEvent('sort-column', {
                      detail: { column: this.title, sortByVotes: !this.sortByVotes },
                      bubbles: true,
                      composed: true,
                    }))
                  }}
                >↕ Votes</button>`
              : ''}
            ${this.editingTitle
              ? html`<button
                    class="delete-col-btn"
                    aria-label="Remove column"
                    title="Remove column"
                    @mousedown=${(e: Event) => e.preventDefault()}
                    @focusout=${this.onEditFocusOut}
                    @click=${this.onRemoveColumn}
                  >${designIcon('trash', 15)}</button>
                  <button
                    class="close-edit-btn"
                    aria-label="Close edit mode"
                    title="Close edit mode"
                    @mousedown=${(e: Event) => e.preventDefault()}
                    @focusout=${this.onEditFocusOut}
                    @click=${this.commitTitleEdit}
                  >${designIcon('close', 15)}</button>`
              : ''}
            <span class="count-badge" style="background:${this.accent}">${this.visibleCards.length}</span>
          </div>
        </div>
        ${this.renderColorPicker()}

        ${this.presenting && items.length === 0
          ? html`<div class="empty-note">Cards appear here once they are published</div>`
          : ''}
        <div class="cards-list ${items.length === 0 ? 'empty' : ''}">
          ${items.map((item) =>
            item.kind === 'single'
              ? renderSingleCard(item.card)
              : item.groupId === this.expandedGroupId
                ? html`
                    <div class="stack-expanded">
                      <div class="stack-expanded-header">
                        <span class="stack-label">${iconLayerGroup()} Group (${item.cards.length})</span>
                        <button
                          class="stack-collapse"
                          @click=${() => { this.expandedGroupId = null }}
                        >Collapse ↑</button>
                      </div>
                      ${item.cards.map((card) => html`
                        <div class="stack-card-wrapper">
                          <retro-card
                            .card=${card}
                            .participantName=${this.participantName}
                            .participantNames=${this.participantNames}
                            ?canVote=${false}
                            .showVote=${false}
                            ?canDelete=${false}
                            ?canEdit=${live && card.author_name === this.participantName && this.phase !== 'closed'}
                            ?canPublish=${false}
                            .reactionsEnabled=${this.reactionsEnabled}
                            ?canReact=${live && (this.phase === 'discussing' || this.phase === 'closed') && card.published}
                            ?canAssign=${false}
                            ?canGroup=${false}
                            style="--card-edge: var(--col-accent)"
                          ></retro-card>
                          ${live
                            ? html`<button
                                class="ungroup-btn"
                                @click=${() => this._dispatchUngroup(card.id)}
                              >${iconLayerGroup()} Ungroup</button>`
                            : ''}
                        </div>
                      `)}
                    </div>
                  `
                : html`
                    <div
                      class="stack-tile ${this.dragOverGroupId === item.groupId ? 'drag-over' : ''}"
                      @click=${() => { this.expandedGroupId = item.groupId }}
                      @dragover=${(e: DragEvent) => {
                        const info = getDraggedCardInfo()
                        if (info.id && info.canGroup && info.column === this.title) {
                          e.preventDefault()
                          this.dragOverGroupId = item.groupId
                        }
                      }}
                      @dragleave=${() => { this.dragOverGroupId = null }}
                      @dragend=${() => { this.dragOverGroupId = null }}
                      @drop=${(e: DragEvent) => {
                        e.preventDefault()
                        this.dragOverGroupId = null
                        const info = getDraggedCardInfo()
                        if (info.id && info.canGroup && info.column === this.title) {
                          this.dispatchEvent(new CustomEvent('group-cards', {
                            bubbles: true,
                            composed: true,
                            detail: { cardId: info.id, targetCardId: item.cards[0].id },
                          }))
                        }
                      }}
                    >
                      <div class="stack-tile-header">
                        <span class="stack-preview-text">${item.cards[0]?.text ?? ''}</span>
                        <span class="stack-count">${item.cards.length}</span>
                      </div>
                      <p class="stack-hint">+${item.cards.length - 1} more · click to expand</p>
                      <div class="stack-vote-row" @click=${(e: Event) => e.stopPropagation()}>
                        ${this._renderStackVote(item)}
                      </div>
                    </div>
                  `,
          )}
        </div>

        ${canAdd
          ? html`
              <div class="add-area">
                ${this.isAdding
                  ? html`
                      <div class="add-form">
                        <div class="textarea-row">
                          <textarea
                            .value=${this.newCardText}
                            placeholder=${`What's on your mind? (${modKey}↵ to add)`}
                            @input=${(e: Event) => {
                              this.newCardText = (e.target as HTMLTextAreaElement).value
                            }}
                            @keydown=${this.onTextKeydown}
                            autofocus
                          ></textarea>
                          <emoji-picker
                            trigger-label="😊"
                            trigger-title="Insert emoji"
                            @pick-emoji=${(e: CustomEvent<{ emoji: string }>) => this.insertEmoji(e.detail.emoji)}
                          ></emoji-picker>
                          <gif-picker
                            @pick-gif=${(e: CustomEvent<{ url: string }>) => this.insertEmoji(e.detail.url)}
                          ></gif-picker>
                        </div>
                        <div class="form-row">
                          <button
                            class="btn-submit"
                            @click=${this.submitCard}
                            ?disabled=${!this.newCardText.trim()}
                          >
                            Add card
                          </button>
                          <button
                            class="btn-cancel"
                            @click=${() => {
                              this.isAdding = false
                              this.newCardText = ''
                            }}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    `
                  : html`
                      <button class="add-btn" @click=${() => (this.isAdding = true)}>
                        + Add a card
                      </button>
                    `}
              </div>
            `
          : ''}
      </div>
    `
  }
}
