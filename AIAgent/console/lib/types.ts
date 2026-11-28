// Shared between the API (server) and the pages (browser).

export type StageStatus = 'not_started' | 'running' | 'needs_input' | 'review' | 'paused' | 'approved' | string;

export interface Stage {
  id: string;
  name: string;
  status: StageStatus;
  runs: number;
  costEur: number;
  summary: string;
  pauseReason: string;
}

export interface Screen {
  path: string;
  title: string;
}

export type AskKind = 'questions' | 'review' | 'ui-review' | 'release' | 'pause' | 'stage-paused' | 'hold' | 'text';

export interface Ask {
  id: string;
  created: string;
  kind: AskKind;
  stage: string;
  text: string;
  hint: string;
  questions: string[];
  screens: Screen[];
  summary: string;
  error: string;
}

/** What the dashboard and the task page show as the task's state. */
export type TaskPhase = 'waiting' | 'working' | 'paused' | 'released' | 'closed' | 'not_started' | 'stopped';

export interface TaskSummary {
  id: string;
  name: string;
  path: string;
  domain: string;
  phase: TaskPhase;
  phaseText: string;
  running: boolean;
  runningAction: string;
  ask: Ask | null;
  stages: Stage[];
  spentEur: number;
  budgetEur: number;
  updated: string;
  closed: string;
}

export interface Deliverable {
  label: string;
  path: string;
  exists: boolean;
  kind: 'doc' | 'html' | 'script' | 'folder' | 'image';
}

export interface TaskDetail extends TaskSummary {
  events: { t: string; text: string; kind: string }[];
  deliverables: Deliverable[];
  approvedScreens: Screen[];
  releaseScreens: Screen[];
  taskText: string;
}

export interface LogChunk {
  text: string;
  offset: number;
  size: number;
}
