export const SCENARIOS = [
  { id: 'white-tennis-shoes', label: 'White tennis ball, white shoes in the picture' },
  { id: 'logos', label: 'Round logos and bright background objects' },
  { id: 'red-ball', label: 'Red cricket ball' },
  { id: 'white-hard-ball', label: 'White hard cricket ball' },
  { id: 'yellow-tennis', label: 'Yellow tennis ball' },
  { id: 'blur', label: 'Motion blur' },
  { id: 'hand', label: 'Ball partly hidden by the bowler’s hand' },
  { id: 'similar-background', label: 'Ball against a similar coloured background' },
  { id: 'side', label: 'Side view' },
  { id: 'front', label: 'Front view' },
  { id: 'shake', label: 'Camera movement and shake' },
  { id: 'people', label: 'Several people in the picture' },
  { id: 'no-ball', label: 'Frames where the ball is not visible' },
] as const;

export type ScenarioId = (typeof SCENARIOS)[number]['id'];
export type Verdict = 'passed' | 'failed';

export const MIN_EVIDENCE_FRAMES = 10;

export interface Evidence {
  projectId: string;
  video: string;
  labelledFrames: number;
  ballFrames: number;
  noBallFrames: number;
  run: string;
  /** Scores of the tracker when the verdict was given. */
  found: number;
  falsePositives: number;
  date: number;
}

export interface ScenarioResult {
  verdict: Verdict;
  evidence: Evidence;
}

export type ScenarioResults = Partial<Record<ScenarioId, ScenarioResult>>;

/** Why this video cannot support a verdict, or null if it can. */
export function missingEvidence(id: ScenarioId, evidence: Evidence | null): string | null {
  if (!evidence) return 'Run detection on this video first.';
  if (evidence.labelledFrames < MIN_EVIDENCE_FRAMES) return `Label at least ${MIN_EVIDENCE_FRAMES} frames of this video first.`;
  if (id === 'no-ball') return evidence.noBallFrames ? null : 'Mark some frames as “No ball in this frame” first.';
  return evidence.ballFrames ? null : 'Label the ball on some frames first.';
}
