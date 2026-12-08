export type UserRole = 'admin' | 'manager' | 'analyst';

export interface User {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  organization_id?: string;
  is_active: boolean;
}

export interface Incident {
  id: string;
  title: string;
  description: string;
  category: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  status:
    | 'received'
    | 'analyzing'
    | 'recommendation_ready'
    | 'pending_approval'
    | 'approved'
    | 'rejected'
    | 'closed';
  latitude: number | null;
  longitude: number | null;
  district: string | null;
  language: string;
  source: string;
  is_synthetic: boolean;
  created_at: string;
  updated_at: string;
}

export interface StationObservation {
  id: string;
  station_id: string;
  station_name: string;
  district: string;
  latitude: number | null;
  longitude: number | null;
  level: number;
  unit: string;
  danger_level: number;
  recorded_at: string;
  source: string;
  is_synthetic: boolean;
}

/** One real reading from a live public feed (Open-Meteo). */
export interface LiveReading {
  station_id: string;
  name: string;
  district: string;
  kind: 'river_discharge' | 'rainfall';
  value: number;
  unit: string;
  recorded_at: string | null;
  source: string;
}

export interface LiveFeedRefresh {
  ok: boolean;
  stored: number;
  at: string;
  error: string | null;
}

export interface LiveFeeds {
  enabled: boolean;
  refresh: Record<string, LiveFeedRefresh>;
  readings: LiveReading[];
}

export interface Document {
  id: string;
  title: string;
  file_path: string;
  file_type: string;
  version: number;
  status: 'pending' | 'indexing' | 'indexed' | 'failed';
  visibility: 'public' | 'org' | 'restricted';
  uploaded_by?: string | null;
  is_synthetic: boolean;
  created_at: string;
}

export interface RiskFactor {
  water_level?: number;
  forecast_trend?: number;
  asset_exposure?: number;
  historical_frequency?: number;
  incident_severity?: number;
  [key: string]: number | undefined;
}

export interface RiskAssessment {
  id: string;
  incident_id: string;
  score: number;
  risk_level: 'low' | 'medium' | 'high' | 'critical';
  model_version: string;
  factors: RiskFactor;
  missing_factors: string[];
  limitations: string[];
  created_at: string;
}

export interface Task {
  id: string;
  incident_id: string;
  parent_task_id?: string | null;
  title: string;
  description: string;
  priority: 'low' | 'medium' | 'high' | 'critical';
  status: 'pending' | 'in_progress' | 'completed' | 'failed' | 'cancelled';
  assigned_agent_id?: string | null;
  assigned_team_id?: string | null;
  dependencies: string[];
  created_at: string;
}

export interface Team {
  id: string;
  name: string;
  /**
   * The API returns the team's operating area as `zone`. The backend Team
   * model has no separate `district` column, so it is derived from `zone`
   * here rather than read as a field that does not exist.
   */
  district: string | null;
  zone: string | null;
  status: 'available' | 'busy' | 'unavailable';
  skills?: Array<{ skill: string; proficiency: number }>;
}

export interface Agent {
  id: string;
  name: string;
  /** The backend calls this `agent_type`; `role` is kept as the display alias. */
  agent_type: string;
  role: string;
  description?: string | null;
  status: 'active' | 'inactive' | 'paused';
  permissions?: string[];
  capabilities: string[];
}

export interface Approval {
  id: string;
  incident_id: string;
  task_id?: string | null;
  recommendation: {
    approval_id?: string;
    incident_id?: string;
    summary?: string;
    priority?: string;
    risk_score?: number;
    risk_level?: string;
    category?: string;
    recommended_actions?: string[];
    /** The API names this field `evidence`; `evidence_summary` is the alias. */
    evidence?: string[];
    evidence_summary?: string[];
    risk_factors?: Record<string, number>;
    assigned_teams?: string[];
    caveats?: string[];
    missing_information?: string[];
    limitations?: string[];
    status?: string;
    [key: string]: any;
  };
  reviewer_id?: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'needs_revision';
  comment?: string | null;
  version: number;
  created_at: string;
  reviewed_at?: string | null;
}

export interface AuditEvent {
  id: string;
  actor: string;
  event_type: string;
  entity_type: string;
  entity_id: string;
  previous_hash: string;
  event_hash: string;
  payload: Record<string, any>;
  created_at: string;
}

export interface AgentRun {
  id: string;
  incident_id: string;
  agent_id: string;
  workflow_id: string;
  status:
    | 'pending'
    | 'running'
    | 'completed'
    | 'failed'
    | 'paused'
    | 'circuit_broken'
    | 'cancelled';
  started_at?: string | null;
  completed_at?: string | null;
  step_count: number;
  retry_count: number;
  duration_ms?: number | null;
  error_message?: string | null;
}

/**
 * A circuit breaker control for one agent.
 *
 * `agent_id` matches the id used in the agent run telemetry (for example
 * `triage_agent`), so the id shown in the table is the id that can be
 * tripped and reset.
 */
export interface CircuitBreaker {
  agent_id: string;
  agent_name: string;
  state: 'closed' | 'open' | 'tripped' | 'half_open';
  reason?: string | null;
  trip_count: number;
  tripped_at?: string | null;
  updated_at?: string | null;
  limits: {
    max_steps: number;
    max_retries: number;
    max_duration_seconds: number;
    max_repeated_calls: number;
  };
}

/** A single traced step within an agent run. */
export interface AgentSpan {
  span_id: string;
  run_id: string;
  parent_span_id?: string | null;
  operation: string;
  agent_id: string;
  status: string;
  payload: Record<string, any>;
  timestamp: string;
  duration_ms?: number | null;
}

export interface SecurityEvent {
  id: string;
  threat_type: string;
  decision: 'allow' | 'block' | 'flag' | 'quarantine';
  severity: 'low' | 'medium' | 'high' | 'critical';
  confidence: number | null;
  input_snippet?: string | null;
  reasons: string[];
  created_at: string;
}
