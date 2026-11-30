import type { ColumnColor } from './column-colors'
export type SessionPhase = 'collecting' | 'discussing' | 'closed'

export interface Vote {
  participant_name: string
}

export interface Reaction {
  emoji: string
  participant_name: string
}

export interface Note {
  id: string
  title: string | null
  text: string
  author_name: string
  created_at: string
}

export interface Card {
  id: string
  column: string
  text: string
  author_name: string
  published: boolean
  votes: Vote[]
  reactions: Reaction[]
  assignee: string | null
  group_id: string | null
  created_at: string
}

export interface Participant {
  name: string
  joined_at: string
}

export interface TimerState {
  duration_seconds: number
  started_at: string | null
  paused_remaining: number | null
}

export interface Session {
  id: string
  name: string
  columns: string[]
  column_sorts: Record<string, boolean>
  column_colors?: Record<string, ColumnColor>
  phase: SessionPhase
  participants: Participant[]
  cards: Card[]
  notes: Note[]
  timer: TimerState | null
  reactions_enabled: boolean
  open_facilitator: boolean
  max_votes_per_participant: number | null
  created_at: string
  updated_at: string
}

export interface CreateSessionResponse extends Session {
  facilitator_token: string
}

// ---------------------------------------------------------------------------
// Stats types
// ---------------------------------------------------------------------------

export interface PhaseCount {
  phase: string
  count: number
}

export interface DailyCount {
  date: string
  count: number
}

export interface ReactionCount {
  emoji: string
  count: number
}

export interface ColumnCount {
  column: string
  count: number
}

export interface FunnelStats {
  created: number
  has_cards: number
  has_votes: number
  closed: number
}

export interface PublicStats {
  total_sessions: number
  active_sessions: number
  sessions_by_phase: PhaseCount[]
  sessions_per_day: DailyCount[]
  total_cards: number
  avg_cards_per_session: number
  total_votes: number
  total_reactions: number
  feedback_total: number
  reaction_breakdown: ReactionCount[]
  cards_per_column: ColumnCount[]
  engagement_funnel: FunnelStats
  session_lifetime: SessionLifetimeStats
  feedback_avg_rating: number | null
  feedback_by_rating: RatingCount[]
}

export interface LifetimeBucket {
  label: string
  count: number
}

export interface ExpiryCountdown {
  expiring_within_7_days: number
  expiring_within_30_days: number
}

export interface AvgDurationByPhase {
  open_avg_hours: number | null
  closed_avg_hours: number | null
}

export interface SessionLifetimeStats {
  expiry_countdown: ExpiryCountdown
  lifetime_distribution: LifetimeBucket[]
  avg_duration: AvgDurationByPhase
  avg_time_to_close_hours: number | null
}

export interface SentryIssue {
  id: string
  title: string
  count: number
  last_seen: string
}

export interface SentryDataPoint {
  date: string
  value: number | null
}

export interface SentryHealth {
  unresolved_count: number
  top_issues: SentryIssue[]
  error_rate_7d: SentryDataPoint[]
  p95_latency_7d: SentryDataPoint[]
  error: string | null
}

export interface GifResult {
  id: string
  preview_url: string
  url: string
  provider: 'giphy' | 'tenor'
}

export interface Feedback {
  id: string
  rating: number | null
  comment: string
  session_id: string | null
  participant_name: string | null
  app_version: string
  status: FeedbackStatus
  fixed_in_version: string | null
  created_at: string
}

export interface RatingCount {
  rating: number
  count: number
}

export type FeedbackStatus = 'new' | 'ignored' | 'fixed'

export interface RecentFeedbackEntry {
  id: string
  rating: number | null
  comment: string
  participant_name: string | null
  app_version: string
  status: FeedbackStatus
  fixed_in_version: string | null
  created_at: string
}

export interface FeedbackStats {
  total: number
  avg_rating: number | null
  by_rating: RatingCount[]
  recent: RecentFeedbackEntry[]
}

export interface AdminStats {
  sentry: SentryHealth | null
  sentry_frontend: SentryHealth | null
  feedback: FeedbackStats
}

export const PARTICIPANT_COLORS = [
  '#7c3aed', '#0284c7', '#059669', '#d97706', '#db2777',
  '#0891b2', '#65a30d', '#9333ea', '#ea580c', '#0d9488',
]

export function buildParticipantColorMap(participants: Participant[]): Record<string, string> {
  const map: Record<string, string> = {}
  participants.forEach((p, i) => {
    map[p.name] = PARTICIPANT_COLORS[i % PARTICIPANT_COLORS.length]
  })
  return map
}
