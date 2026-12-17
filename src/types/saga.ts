export type LanguageCode = 'ES' | 'EN' | 'FR' | 'PT' | 'IT' | 'DE';

export type TargetLanguageCode = Exclude<LanguageCode, 'ES'>;

export type BookNumber = 1 | 2 | 3;

export type POVCharacter = 'Claire' | 'Ethan';

export type ThinkingLevelName = 'minimal' | 'low' | 'medium' | 'high';

export interface TokenUsageStats {
  model: string;
  thinkingLevel: string;
  promptTokens: number;
  outputTokens: number;
  thoughtsTokens: number;
  cachedTokens: number;
  totalTokens: number;
}

export interface BudgetConfig {
  /** User-configured credit cap in EUR (e.g. 8.99 or 3.00) */
  limitEur: number;
  /** Prior EUR already spent in Google Billing before in-app real tracking */
  initialSpentEur: number;
  /** Paid-rate EUR equivalent from measured tokens; not an actual bill on the free tier. */
  trackedSpentEur: number;
  updatedAt: string;
}

export type AgentId =
  | 'AGENT_1'
  | 'AGENT_2A'
  | 'AGENT_2B'
  | 'AGENT_3A'
  | 'AGENT_3B'
  | 'AGENT_4'
  | 'AGENT_5';

export interface AuditReport {
  reviewState?: 'invalid' | 'uncertain';
  checks?: import('../services/editorialControls').EditorialCheck[];
  controlVersion?: string;
  score: number;
  passed: boolean;
  diagnosis: string;
  corrections: string[];
  auditedAt: string;
}

export interface DoubleAuditResult {
  agent2A: AuditReport;
  agent2B: AuditReport;
  bothCertified: boolean;
  iterations: number;
}

export interface CriticQAReport {
  score: number;
  diagnosis: string;
  strengths: string[];
  issues: string[];
  revisionNotes: string;
  auditedAt: string;
}

export interface ChapterLanguageVersion {
  text: string;
  translatedTitle?: string;
  wordCount: number;
  updatedAt: string;
  qaReport?: CriticQAReport;
  continuitySummary?: string;
}

export interface ChapterProductionRun {
  id: string;
  contextKey: string;
  startedAt: string;
  status: 'running' | 'pending' | 'certified' | 'interrupted';
  round: number;
  text: string;
  reviewerA?: AuditReport;
  reviewerB?: AuditReport;
  continuitySummary?: string;
  previousVersion?: ChapterLanguageVersion;
  mode?: 'generation' | 'review' | 'literal';
  literalEdits?: LiteralReplacement[];
  literalCheck?: { applied: number; alreadyApplied: number; verified: true };
  calls: Array<{
    step: 'write' | 'local-edit' | '2A' | '2B';
    round: number;
    usage?: TokenUsageStats;
  }>;
  error?: string;
}

export interface LiteralReplacement {
  from: string;
  to: string;
}

export interface LiteralEditVerification {
  originalText: string;
  replacements: LiteralReplacement[];
}

export interface ParallelCharacterAppearance {
  bookNumber: BookNumber;
  chapterRef: string;
  sceneContext: string;
}

export interface ParallelCharacterSeed {
  id: string;
  name: string;
  roleInDailyLife: string;
  appearances: ParallelCharacterAppearance[];
  easterEggs: string[];
  spinOffHook: string;
  sourceAgent: 'AGENT_1' | 'AGENT_5' | 'MANUAL';
  updatedAt: string;
}

export interface ChapterData {
  number: number;
  title: string;
  pov: POVCharacter;
  targetWords: number;
  synopsis: string;
  microStory: string;
  foreshadowingSeed: string;
  parallelCharacterNote?: string;
  timePlane: string;
  // Phase 1 Mini-Libro (~500–600 words / ~2 pages prose excerpt per chapter, per language)
  miniBookExcerpts?: Partial<Record<LanguageCode, string>>;
  // Phase 2 detailed outline & certification
  detailedOutline?: string;
  outlineAudit?: DoubleAuditResult;
  // Drafts & transcreations per language
  versions: Partial<Record<LanguageCode, ChapterLanguageVersion>>;
  // Phase 2 strict chapter-by-chapter human validation & per-chapter editor feedback
  humanValidated?: boolean;
  humanValidatedAt?: string;
  chapterFeedback?: string;
  productionRun?: ChapterProductionRun;
}

export interface BookAssemblyData {
  coverTitle: string;
  coverSubtitle: string;
  authorName: string;
  tagline: string;
  seriesLabel: string;
  creditsPage: string;
  dedication: string;
  prologue: string;
  includeChapterIndex: boolean;
  includePovInIndex: boolean;
  epilogue: string;
  authorNote: string;
  updatedAt?: string;
}

export interface VolumeChronicle {
  fromBook: BookNumber;
  bookTitle: string;
  chronicleMarkdown: string;
  zoeAgeEnd: string;
  mayaAgeEnd: string;
  ethanHannahStatus: string;
  openThreads: string[];
  parallelCharactersIndex: ParallelCharacterSeed[];
  generatedAt: string;
}

export interface Phase1LiveProgress {
  stage: 'escaleta' | 'audit-escaleta' | 'minibook-batch' | 'audit-final' | 'transcreate-minibook';
  iteration: number;
  maxIterations: number;
  batchCurrent: number;
  batchTotal: number;
  chaptersCompleted: number;
  chaptersTotal: number;
  statusMessage: string;
}

export interface EditorFeedbackRecord {
  id: string;
  scope: 'global' | 'chapter';
  bookNumber: BookNumber;
  chapterNumber?: number;
  text: string;
  savedAt: string;
  appliedAt?: string;
  revisionNumber?: number;
  /** When true (default for global feedback), stays active across Books 1, 2, and 3 */
  activeInSaga?: boolean;
}

export interface AppliedFeedbackSnapshot {
  text: string;
  appliedAt: string;
  revisionNumber: number;
  bookNumber: BookNumber;
  /** Count of earlier cumulative global feedbacks also active when this run executed */
  cumulativeCount?: number;
}

export interface BookState {
  bookNumber: BookNumber;
  title: string;
  subtitle: string;
  targetChapterCount: number;
  globalContinuityCheckpoints?: GlobalContinuityCheckpoint[];
  // Phase 1: Escaleta (44 caps) & Multilingual Mini-Book (~2 pages per chapter)
  miniBookOverviewEs?: string;
  miniBooks: Partial<Record<LanguageCode, string>>;
  phase1Audit?: DoubleAuditResult;
  phase1Approved: boolean;
  phase1ApprovedAt?: string;
  /** Exact latest feedback applied to the current Phase 1 Escaleta/Mini-Libro dossier (shown above PDF download) */
  phase1AppliedFeedback?: AppliedFeedbackSnapshot;
  // Chapters (44 by default: 22 Claire / 22 Ethan)
  chapters: ChapterData[];
  // Phase 3: Final Book Assembly (Frontmatter, Index, Epilogue)
  assembly?: BookAssemblyData;
  // Closure status
  closed: boolean;
  closedAt?: string;
}

export interface GlobalContinuityIssue {
  chapters: number[];
  category: string;
  message: string;
  correction: string;
}

export interface GlobalContinuityReport {
  score: number;
  passed: boolean;
  diagnosis: string;
  issues: GlobalContinuityIssue[];
  /** Factual continuity memory, with unresolved issues carried forward explicitly. */
  ledger: string;
  auditedAt: string;
}

export interface GlobalContinuityCheckpoint {
  through: number;
  contextKey: string;
  chapterHashes: Record<number, string>;
  report: GlobalContinuityReport;
  usage?: TokenUsageStats;
}

export interface AgentLogEntry {
  id: string;
  timestamp: string;
  bookNumber: BookNumber;
  agentId: AgentId;
  agentName: string;
  thinkingLevel: ThinkingLevelName;
  model: string;
  status: 'running' | 'success' | 'warning' | 'error';
  message: string;
  scoreLabel?: string;
  iteration?: number;
  detail?: string;
  usage?: TokenUsageStats;
}

export interface SagaState {
  version: number;
  activeBook: BookNumber;
  bible: string;
  bibleSourceName: string;
  chronicles: Partial<Record<BookNumber, VolumeChronicle>>;
  sharedUniverseSeeds: ParallelCharacterSeed[];
  books: Record<BookNumber, BookState>;
  logs: AgentLogEntry[];
  editorNotes?: string;
  /** Permanent chronological archive of all saved/applied editor feedbacks across Books 1, 2 & 3 */
  feedbackHistory?: EditorFeedbackRecord[];
  /** Persisted credit cap & real EUR spend tracker */
  budget?: BudgetConfig;
  lastSavedAt: string;
}
