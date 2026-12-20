import type { PageDesign } from './pageDesign';
import type {
  CanonEntityCounts,
  CanonSearchResult,
  EditorialEntityType,
  GlobalDashboardResponse,
  UniverseSummary,
} from './types';

/**
 * The editorial frontend's only route to the server.
 *
 * Errors are thrown, not swallowed: a surface decides how to present a failure,
 * and a client that returns an empty list on a 500 makes "nothing here" and
 * "the request failed" indistinguishable. Every call takes an AbortSignal so a
 * surface can cancel on unmount.
 */

export const API_BASE = `${import.meta.env.BASE_URL.replace(/\/+$/, "")}/api`;

export class EditorialApiError extends Error {
  readonly status: number;
  constructor(status: number, method: string, path: string) {
    super(`${method} ${path} failed: ${status}`);
    this.name = 'EditorialApiError';
    this.status = status;
  }
}

/** Fired when a request for the agent has been filed, so the page can say whether anything will answer it. */
export const REQUEST_FILED = 'editorial:request-filed';

async function request<T>(
  method: string,
  path: string,
  { signal, body, details = false }: { signal?: AbortSignal; body?: unknown; details?: boolean } = {},
): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    method,
    signal,
    headers: body === undefined ? { Accept: 'application/json' } : {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  if (!response.ok) {
    if (details) {
      const error = await response.json().catch(() => ({}));
      if (typeof error.error === 'string') throw new Error(error.error);
    }
    throw new EditorialApiError(response.status, method, path);
  }

  if (method === 'POST' && path === '/generated-drafts') {
    try { window.dispatchEvent(new CustomEvent(REQUEST_FILED)); } catch { /* no window */ }
  }

  const text = await response.text();
  if (!text) return null as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    // A 200 that is not JSON is a proxy or an index.html fallback, not data.
    throw new EditorialApiError(response.status, method, path);
  }
}

/**
 * A Collaborate call. On the public site the asker's own agent answers it,
 * which can take longer than a request may stay open, so the server says
 * `{ pending }` and the answer is collected, as often as it takes, from
 * /collaborate/pending/:id. On the operator's instance the answer comes back
 * at once and this is a plain POST.
 */
async function collaborate<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  let answer = await request<unknown>('POST', path, { signal, body, details: true });
  while (answer && typeof answer === 'object' && typeof (answer as { pending?: unknown }).pending === 'string') {
    const id = (answer as { pending: string }).pending;
    answer = await request<unknown>('GET', `/collaborate/pending/${encodeURIComponent(id)}`, { signal, details: true });
  }
  return answer as T;
}

export type CanonRow = Record<string, unknown> & { id?: string; name?: string; title?: string };

/** The artifact type a request for canon is stored under. */
export const CANON_REQUEST = 'character_canon_request';
/** And one for a picture of somebody. Same queue, same review, same revisions. */
export const IMAGE_REQUEST = 'character_image_request';
export const SURVEY_REQUEST = 'universe_survey_request';
export const MAP_REQUEST = 'location_map_request';
export const PLACE_REQUEST = 'location_proposal_request';
export const PLACE_IMAGE_REQUEST = 'location_image_request';
export const PLACE_CANON_REQUEST = 'location_canon_request';
export const EVENT_CANON_REQUEST = 'timeline_event_canon_request';
export const EVENT_IMAGE_REQUEST = 'timeline_event_image_request';
export const EVENT_PARTS_REQUEST = 'timeline_event_parts_request';
export const SOCIETY_CANON_REQUEST = 'faction_canon_request';
export const SOCIETY_IMAGE_REQUEST = 'faction_image_request';
export const CREATURE_CANON_REQUEST = 'bestiary_canon_request';
export const CREATURE_IMAGE_REQUEST = 'bestiary_image_request';
export const TECHNOLOGY_CANON_REQUEST = 'technology_canon_request';
export const TECHNOLOGY_IMAGE_REQUEST = 'technology_image_request';
export const ARC_CANON_REQUEST = 'arc_canon_request';
export const WORK_CANON_REQUEST = 'work_canon_request';
export const WORK_PARTS_REQUEST = 'work_parts_request';
const WORK_PANELS_REQUEST = 'work_panels_request';
/** Where the pictures fall in a chapter of prose, and what each one shows. */
export const WORK_PLATES_REQUEST = 'work_plates_request';
export const PANEL_IMAGE_REQUEST = 'panel_image_request';
export const DIRECTION_REQUEST = 'universe_direction_request';

export interface CanonRequest {
  id: string;
  artifactType: string;
  status: string;
  payload: {
    characterId?: string;
    fields?: string[];
    /** Filled in when the request is answered. */
    proposed?: Record<string, string | string[]>;
    /** Survey only: which findings have been struck off, so it survives a reload. */
    done?: string[];
    /** Which source to draw with, when it is not the universe's default. */
    sourceId?: string;
    /** What the last attempt said, when one has been sent back. */
    previous?: Record<string, string | string[]>;
    /** What the owner said was wrong with it. */
    note?: string;
    /** Written prose asked to be revised, rather than composed again. */
    revise?: boolean;
    /** Why the agent could not answer. The request is refused when this is set. */
    failed?: { reason: string; at: string };
  };
  createdAt?: string;
  updatedAt?: string;
  /** Set on a harness draft: whether it passed the consistency gate, and what failed it. */
  gateResult?: { ok: boolean; violations?: Array<{ code?: string; path?: string; message?: string }> };
  modelName?: string;
  dashboardTaskId?: string;
}

export interface EncyclopediaCatalog {
  characters: CanonRow[];
  locations: CanonRow[];
  factions: CanonRow[];
  timelineEvents: CanonRow[];
  technologies: CanonRow[];
  signals: CanonRow[];
  bestiary: CanonRow[];
  religions: CanonRow[];
  languages: CanonRow[];
  cultures: CanonRow[];
  derivatives: CanonRow[];
  arcs: CanonRow[];
}

export interface MediaAsset {
  id: string;
  universeId: string;
  url: string;
  kind: 'reference' | 'generated' | 'panel' | 'cover' | 'map';
  title: string;
  caption: string;
  /** The picture's own shape, read when it was kept; null for pictures kept before that was recorded. */
  width?: number | null;
  height?: number | null;
  /** `name` is what the subject is called, when it still exists to be named. */
  subject: { type: string; id: string; name?: string | null } | null;
  observableTraits: string[];
  inferredTraits: string[];
  uncertainties: string[];
  visualDescription: string;
  descriptionStatus: 'none' | 'requested' | 'ready' | 'accepted';
  dashboardTaskId: string | null;
  /** The work whose style it was drawn in, when it was drawn for one. */
  work?: { id: string; title: string | null } | null;
  updatedAt?: string;
}

/**
 * A cataloged asset, plus what happened to its bytes.
 *
 * `stored` is about the request rather than the row: it says whether the
 * picture was copied onto storage or is still only where it was made. Worth
 * saying out loud, because the difference is invisible later.
 */
/** One thing worth doing next, and where it would be done. */
export interface ActivityRow {
  id: string;
  title: string;
  at: string;
  kind: string;
  /** The lens this row opens in, so the front door can be a way in. */
  lens: string | null;
}

export interface UniverseActivity {
  universeId: string;
  /** Records with no timestamp, which predate migration 024 and cannot be placed. */
  undated: number;
  /** How many dated records there are, which is usually more than `rows` holds. */
  dated: number;
  rows: ActivityRow[];
}

/** One entity in a universe's register. */
export interface IndexRow {
  id: string;
  kind: string;
  /** The lens that owns this kind, or null when nothing else shows it. */
  lens: string | null;
  title: string;
  detail: string;
  at: string | null;
  isProtected: boolean;
}

export interface UniverseIndex {
  universeId: string;
  dated: IndexRow[];
  /** Records that predate the timestamps and cannot be placed in time. */
  undated: IndexRow[];
}

export interface SurveyFinding {
  title: string;
  detail: string;
  where: string | null;
}

export interface KeptImage extends MediaAsset {
  stored: boolean;
  storage: string;
}

export interface UniverseDirectionResponse {
  universeId: string;
  persistentGoal: string;
  temporaryFocus: string;
  guardrails: string[];
  autonomyMode: 'manual' | 'assisted' | 'autonomous_explore';
  theme?: { id: string; overrides: Record<string, string>; coverImageUrl?: string };
}

export interface LineageMember {
  id: string;
  name?: string;
  role?: string;
  importance?: string;
  activeTimeframeStart?: number;
  activeTimeframeEnd?: number;
  parents?: string[];
  children?: string[];
  spouses?: string[];
  siblings?: string[];
}

export interface Lineage {
  id: string;
  name: string;
  memberCount: number;
  principalCharacterId?: string;
  members?: LineageMember[];
}

/**
 * An edge in the canon relationship graph. `family-tree` reads the genealogy
 * subset of this; the rest -- protective bonds, feuds, skirmishes, uneasy
 * alliances -- is how the cast relates outside its bloodlines, and nothing on
 * the characters surface has ever read it.
 */
export interface CanonRelationship {
  id: string;
  projectId: string;
  sourceEntityId: string;
  sourceEntityType: string;
  targetEntityId: string;
  targetEntityType: string;
  relationshipType: string;
  confidence?: string;
  isProtected?: boolean;
  notes?: string;
}

/**
 * A character's billing in one work. Importance belongs here rather than on the
 * character: the figure who carries one story stands at the edge of another.
 * `workImportance` null means "however this character is normally recorded".
 */
export interface WorkCastMember {
  characterId: string;
  billing: number;
  workImportance: 'principal' | 'supporting' | 'background' | null;
  characterImportance: string | null;
  source: 'authored' | 'derived';
  notes: string;
  name: string;
  role: string;
}

export interface FamilyTree {
  lineages: Lineage[];
  standaloneCount: number;
}

export interface DerivativeWork {
  id: string;
  projectId: string;
  type: string;
  title: string;
  description?: string;
  status?: string;
  content?: string;
  createdAt?: string;
  updatedAt?: string;
  metadata?: Record<string, unknown>;
}

/**
 * A pin: which place, on which drawing, and where.
 *
 * `name` and `description` are read from the location on every request rather
 * than stored here, so the map cannot disagree with the record. `proposed` is
 * an agent's guess and has to keep looking like one until somebody places it.
 */
export interface MapPin {
  id: string;
  mapId: string;
  locationId: string;
  x: number;
  y: number;
  status: 'proposed' | 'placed';
  name: string;
  description: string;
}

/** One drawing of a place. A place may have many, each with a different job. */
export interface PlaceMap {
  id: string;
  locationId: string;
  mediaAssetId: string;
  url: string;
  title: string;
  caption: string;
  purpose: string;
  isPrimary: boolean;
  createdAt: string;
  pins: MapPin[];
}

/** A place, its drawings, its pictures, and what sits inside it. */
export interface PlaceGeography {
  place: {
    /** True when this is the universe itself rather than a place inside it. */
    isUniverse?: boolean;
    id: string;
    name: string;
    description: string;
    parentId: string | null;
    regionType: string;
    politicalNotes: string;
    history: string;
    folklore: string;
    biome: string;
    ecology: string;
    isProtected: boolean;
  };
  maps: PlaceMap[];
  /** Reference art and illustrations. Not cartography, and not pinnable. */
  pictures: Array<{ id: string; url: string; kind: string; title: string; caption: string }>;
  /** What is inside but absent from each drawing, keyed by map id. */
  unplaced: Record<string, Array<{ id: string; name: string; description: string }>>;
  inside: Array<{ id: string; name: string; description: string }>;
}

export interface PlacesIndex {
  places: Array<{
    id: string; name: string; description: string; parentId: string | null;
    level: number; regionType: string; mapCount: number; pictureCount: number;
    insideCount: number;
  }>;
  opens: string | null;
}

/** One entry on the timeline, with its own record. */
export interface TimelineEvent {
  id: string;
  projectId: string;
  /** What the author wrote. The only form ever shown. */
  date: string;
  /** A number parsed out of the date, for ordering and ranges. Never shown. */
  year: number | null;
  title: string;
  description: string;
  account: string;
  consequences: string;
  remembrance: string;
  parentId: string | null;
  locationId: string | null;
  locationName: string | null;
  isProtected: boolean;
  /** The events this one comes before: the order within a year. */
  beforeEventIds?: string[];
  insideCount?: number;
  pictureCount?: number;
}

export interface TimelineIndex {
  /** The whole universe's range, not the filtered one. */
  span: { first: number | null; last: number | null; total: number; undated: number };
  events: TimelineEvent[];
}

export interface EventInDepth {
  event: TimelineEvent;
  inside: TimelineEvent[];
  partOf: { id: string; title: string; date: string } | null;
  pictures: Array<{ id: string; url: string; kind: string; title: string; caption: string }>;
}

/** One group, and everything recorded about it. */
export interface Society {
  id: string;
  projectId: string;
  name: string;
  description: string;
  history: string;
  doctrine: string;
  technology: string;
  economy: string;
  structure: string;
  goals: string[];
  assets: unknown[];
  isProtected: boolean;
  tieCount?: number;
  pictureCount?: number;
}

/**
 * A recorded relationship, read from whichever end this group sits on.
 *
 * `otherType` is what the far end is -- a faction or a character -- because the
 * link goes to a different surface depending, and a tie to somebody who has
 * since been deleted still has to render.
 */
export interface SocietyTie {
  id: string;
  kind: string;
  /** True when this group is the edge's source, which decides how it reads. */
  forward: boolean;
  /** How the tie reads from this group's end. Decided by the server, with the
      direction that decides it, so no surface keeps its own table. */
  reads: string;
  /** Standing with somebody rather than against them. An alliance shown under
      a heading about enemies tells an author the opposite of the canon. */
  aligned: boolean;
  notes: string;
  otherId: string;
  otherName: string;
  otherType: string;
}

export interface SocietyInDepth {
  faction: Society;
  ties: SocietyTie[];
  pictures: Array<{ id: string; url: string; kind: string; title: string; caption: string }>;
}

/** One creature, and everything recorded about it. */
export interface Creature {
  id: string;
  projectId?: string;
  name: string;
  category: string;
  status: string;
  description: string;
  ecologicalNiche: string;
  inUniverseBackstory: string;
  motivation: string;
  notes: string;
  tactics: string[];
  hearts: number | null;
  isProtected: boolean;
  /** Where it is recorded, as place ids. The tree turns these into a filter. */
  locationIds?: string[];
  pictureCount?: number;
}

/** One place a creature is found, and what it does there. */
export interface CreatureRange {
  id: string;
  locationId: string;
  locationName: string;
  regionType: string;
  notes: string;
}

export interface CreatureInDepth {
  creature: Creature;
  range: CreatureRange[];
  pictures: Array<{ id: string; url: string; kind: string; title: string; caption: string }>;
}

/** One technology, and everything recorded about it. */
export interface Technology {
  id: string;
  projectId?: string;
  name: string;
  description: string;
  principles: string;
  history: string;
  limitations: string;
  patentsOrTaboos: string;
  proliferation: string;
  classification: string;
  /** What the author wrote, and the only form ever shown. */
  originDate: string;
  /** A number parsed out of the date, so a list can be ordered. Never shown. */
  originYear: number | null;
  originLocationId: string | null;
  originLocationName: string | null;
  holderFactionId: string | null;
  holderFactionName: string | null;
  isProtected: boolean;
  pictureCount?: number;
}

export interface TechnologyInDepth {
  technology: Technology;
  pictures: Array<{ id: string; url: string; kind: string; title: string; caption: string }>;
}

/** One act of an arc: its own part of the telling, with its own beats. */
export interface ArcAct {
  id: string;
  arcId: string;
  actNumber: number;
  title: string;
  /** Where it falls in the works: "Chapters 1 and 2". */
  span: string;
  /** What the act does: where it starts, what turns, where it leaves things. */
  summary: string;
  /** In order. Position is part of what each one says. */
  beats: string[];
  /** The parts of works that tell this act. */
  parts?: Array<{ id: string; title: string; workId: string; partNumber: number | null }>;
}

/** One arc: the shape a telling takes through this universe. */
export interface Arc {
  id: string;
  projectId: string;
  arcNumber: number;
  title: string;
  description: string;
  /** What drives it underneath the events. */
  throughline: string;
  /** What it deliberately leaves out or keeps hidden; the writing holds to these. */
  outOfScope: string[];
  /** Bookkeeping: what has been done, what is still to do. Never written by an agent. */
  notes: string[];
  /** Beats that belong to no act yet, in order. */
  details: string[];
  acts: ArcAct[];
  /** The works built from this arc. */
  works?: Array<{ id: string; title: string }>;
  isProtected: boolean;
}

/** A work or a part of one, as the library tree draws it. */
export interface WorkNode {
  id: string;
  title: string;
  type: string;
  status: string;
  description: string;
  /** The work this is a part of, or null for a work that stands alone. */
  parentId: string | null;
  partNumber: number | null;
  words: number;
  partCount?: number;
  /** For a part: the act of its work's arc that it tells. */
  actId?: string | null;
  /** Who it is for: 'pg13', or '' for none given. */
  audience?: string;
  /** The work, or the part, it adapts. */
  adaptedFromId?: string | null;
}

/** One turn of a conversation with the agent about a record. */
export interface CollaborateTurn {
  role: 'author' | 'agent';
  text: string;
}

/** A record the agent proposes making, from a conversation. Nothing is made yet. */
export interface OfferedRecord {
  kind: string;
  name: string;
  /** What it is, as the conversation has it: carried to the request that writes it. */
  brief: string;
  /** Where it goes: the place or event it sits inside, the arc of an act, the work of a part. */
  parentId: string | null;
  parentName: string | null;
  /** For a person or a group: who it is tied to, and how. `toId` is null for another new record. */
  ties?: Array<{ kind: string; reads: string; toId: string | null; toName: string; toType: string; note: string }>;
}

/** One change a conversation settled on: which part (0 is the record itself), which fields, and what to do. */
export interface PlannedChange {
  id: string;
  number: number;
  title: string;
  fields: string[];
  instruction: string;
  /** The requests filed for it, so their progress can be followed. */
  requests?: string[];
}

/** Every kind of record that can be deleted from an editorial surface. */
export type RecordKind =
  | 'character' | 'place' | 'event' | 'society' | 'creature' | 'technology'
  | 'arc' | 'act' | 'work' | 'picture';

/** What deleting a record would change, and what can be chosen about it. */
export interface RecordConsequences {
  name: string;
  protected: boolean;
  effects: string[];
  /** Its pictures in Media, which can be deleted with it or left unlinked. */
  pictures: number;
  /** Records that name it in their text, which an agent can be asked to tidy. */
  mentions: Array<{ kind: string; name: string }>;
}

/** What a work's prose was before something replaced it. */
export interface WorkDraft {
  id: string;
  words: number;
  /** What replaced it: "Before an edit", "Before a composed version was put in force". */
  reason: string;
  createdAt: string;
  /** Its first few hundred characters; the rest is read on request. */
  opening: string;
}

export interface WorkInDepth {
  /** Newest first. */
  drafts: WorkDraft[];
  work: WorkNode & {
    projectId: string;
    content: string;
    arcId?: string | null;
    /** The style its pictures are drawn in while it is the universe's active work. */
    imageStyle?: string;
    imageStyleNegative?: string;
    metadata: Record<string, unknown>;
    sourceCanonReferences: Array<{ name: string; entityId: string; entityType: string }>;
  };
  parts: WorkNode[];
  parent: { id: string; title: string } | null;
  cast: Array<{ id: string; name: string; billing: number | null }>;
  /** The arc it is built from: its own, or `inherited` from the work it is part of. */
  arc: { id: string; title: string; inherited: boolean } | null;
  /** That arc's acts, in order, for choosing which one a part tells. */
  acts: Array<{ id: string; actNumber: number; title: string }>;
  /** The act this part tells. */
  act: { id: string; actNumber: number; title: string } | null;
  /** The work or part it adapts. */
  adaptedFrom?: { id: string; title: string; type: string } | null;
  /** What has been made from it. */
  adaptations?: Array<{ id: string; title: string; type: string }>;
}

/** One panel: what is drawn, and what is heard over it. */
export interface PanelImageSettings {
  positive: string; negative: string; width: number; height: number;
  steps: number; cfg: number; seed: number | null;
}
export interface PanelImagePrompt {
  settings: PanelImageSettings; sourceId: string; sourceLabel: string; model: string;
  sampler: string; scheduler: string; batch: number;
}

export interface WorkPanel {
  id: string;
  panelNumber: number;
  /** Wide, medium, close: what the eye is given. A storyboard reads this column. */
  framing: string;
  description: string;
  caption: string;
  dialogue: Array<{ speaker: string; line: string }>;
  sfx: string[];
}

/** A page of a graphic novel, or a scene of a storyboard. */
export interface WorkPage {
  design?: Partial<PageDesign>;
  id: string;
  pageNumber: number;
  /** What the page as a whole is for, when it says so. */
  note: string;
  /**
   * For a plate in an illustrated work: how many paragraphs of the prose come
   * before it. Null on a page that is not placed into prose -- every page of a
   * graphic novel, and a plate nobody has placed yet.
   */
  afterParagraph?: number | null;
  panels: WorkPanel[];
}

export interface Encyclopedia {
  project: { id: string; title: string; description?: string; updatedAt?: string };
  counts: Record<string, number>;
  catalog: EncyclopediaCatalog;
}

interface RawEncyclopedia {
  project: Encyclopedia['project'];
  counts?: Record<string, number>;
  catalog?: Partial<EncyclopediaCatalog>;
}

/** The shape server/routes/stories.js returns for a project. */
interface StoryRow {
  id: string;
  title: string;
  description: string | null;
  type?: string;
  updatedAt?: string;
  createdAt?: string;
  counts?: {
    characters?: number;
    locations?: number;
    factions?: number;
    timelineEvents?: number;
    bestiary?: number;
    technologies?: number;
    arcs?: number;
    drafts?: number;
    derivatives?: number;
  };
}

const emptyCounts = (): CanonEntityCounts => ({
  characters: 0, locations: 0, factions: 0, timelineEvents: 0,
  bestiaryEntries: 0, technologies: 0, mysterySignals: 0, arcs: 0, relationships: 0,
});

function toUniverseSummary(row: StoryRow): UniverseSummary {
  const c = row.counts ?? {};
  return {
    id: String(row.id),
    title: row.title ?? 'Untitled universe',
    description: row.description ?? '',
    canonCounts: {
      ...emptyCounts(),
      characters: c.characters ?? 0,
      locations: c.locations ?? 0,
      factions: c.factions ?? 0,
      timelineEvents: c.timelineEvents ?? 0,
      bestiaryEntries: c.bestiary ?? 0,
      // Both have lenses of their own now, so both need a count beside them.
      technologies: c.technologies ?? 0,
      arcs: c.arcs ?? 0,
    },
    worksCount: c.derivatives ?? 0,
    // Until the concerns table exists, no universe claims to have concerns.
    // Reporting zero is honest; inventing a number would not be.
    concernsCount: 0,
    lastActiveAt: row.updatedAt,
    activeWorkId: (row as StoryRow & { activeWorkId?: string | null }).activeWorkId ?? null,
  };
}


/** The privacy notice the public site shows before anything else (server/privacy.js). */
export interface PrivacyNotice {
  version: string;
  title: string;
  sections: { heading: string; paragraphs: string[] }[];
}

/** The signed-in person on the public site. The operator's own instance has no account. */
export interface AccountInfo {
  email: string;
  /** The name the person goes by here: from Google at first, or given with the notice. */
  displayName: string;
  isOperator: boolean;
  consented: boolean;
  notice: PrivacyNotice;
  universes: { id: string; title: string; role: 'owner' | 'member' }[];
  /** How this site signs people in: its own sign-in, or Cloudflare Access in front of it. */
  signIn: 'site' | 'access' | null;
}

/** The ways in the public site offers (server/siteAuth.js). */
export interface SignInProviders {
  google: boolean;
  github: boolean;
  apple: boolean;
  email: boolean;
  signup: 'invite' | 'open';
}

/** Whether an account's requests have an agent to answer them. */
export interface RunnerStatus {
  connected: number;
  online: boolean;
  waiting: number;
}

/** A computer whose own agent answers this account's requests (docs/agent-runner.md). */
export interface Runner {
  id: string;
  name: string;
  agents: string[];
  createdAt: string;
  lastSeenAt: string | null;
}

export interface Invite {
  email: string;
  invitedAt: string;
  acceptedAt: string | null;
}

/** A published work, as anyone reads it: a frozen copy of the story (server/editions.js). */
export interface Edition {
  slug: string;
  title: string;
  type: string;
  publishedAt: string;
  cover: WorkPage | null;
  parts: { id: string; title: string; type: string; content: string; pages: WorkPage[] }[];
  pictures: Record<string, { url: string; width: number | null; height: number | null }>;
}

/** Whether, and where, the story a work belongs to is published. */
export interface EditionInfo {
  storyId: string;
  published: boolean;
  slug?: string;
  path?: string;
  url?: string;
  publishedAt?: string;
  withdrawnAt?: string | null;
}

/** Nobody is signed in to the public site. */
export const SIGNED_OUT = 'signed-out' as const;

export const editorialApi = {
  /**
   * Who is signed in, on the public site. The operator's own instance has no
   * account route, and answers 404: that is null here, not an error.
   */
  async getAccount(signal?: AbortSignal): Promise<AccountInfo | null | typeof SIGNED_OUT> {
    try {
      return await request<AccountInfo>('GET', '/account', { signal });
    } catch (error) {
      if (error instanceof EditorialApiError && error.status === 404) return null;
      if (error instanceof EditorialApiError && error.status === 401) return SIGNED_OUT;
      throw error;
    }
  },

  getEdition(slug: string, signal?: AbortSignal): Promise<Edition> {
    return request('GET', `/editions/${encodeURIComponent(slug)}`, { signal, details: true });
  },

  getWorkEdition(workId: string, signal?: AbortSignal): Promise<EditionInfo> {
    return request('GET', `/derivatives/${encodeURIComponent(workId)}/edition`, { signal });
  },

  publishWork(workId: string, signal?: AbortSignal): Promise<EditionInfo> {
    return request('POST', `/derivatives/${encodeURIComponent(workId)}/edition`, { signal, details: true });
  },

  withdrawWork(workId: string, signal?: AbortSignal): Promise<EditionInfo> {
    return request('DELETE', `/derivatives/${encodeURIComponent(workId)}/edition`, { signal, details: true });
  },

  signInProviders(signal?: AbortSignal): Promise<SignInProviders> {
    return request('GET', '/auth/providers', { signal });
  },

  /** Where the browser goes to sign in with Google. */
  googleSignInUrl(): string {
    return `${API_BASE}/auth/google/start`;
  },

  /** Where the browser goes to sign in with Apple. */
  appleSignInUrl(): string {
    return `${API_BASE}/auth/apple/start`;
  },

  /** Where the browser goes to sign in with GitHub. */
  githubSignInUrl(): string {
    return `${API_BASE}/auth/github/start`;
  },

  sendSignInLink(email: string, signal?: AbortSignal): Promise<{ sent: boolean; message: string }> {
    return request('POST', '/auth/email', { signal, body: { email }, details: true });
  },

  finishSignIn(token: string, signal?: AbortSignal): Promise<{ signedIn: boolean; email: string }> {
    return request('POST', '/auth/email/verify', { signal, body: { token }, details: true });
  },

  signOut(signal?: AbortSignal): Promise<{ signedOut: boolean }> {
    return request('POST', '/auth/signout', { signal });
  },

  /** Contesora Desk's own status: its agent, and requests waiting for one (desk profile only). */
  deskStatus(signal?: AbortSignal): Promise<{ agent: { name: string; reach: string; label: string } | null; waiting: number }> {
    return request('GET', '/desk/status', { signal });
  },

  runnerStatus(signal?: AbortSignal): Promise<RunnerStatus> {
    return request('GET', '/account/runners/status', { signal });
  },

  listRunners(signal?: AbortSignal): Promise<Runner[]> {
    return request('GET', '/account/runners', { signal });
  },

  approveRunner(userCode: string, signal?: AbortSignal): Promise<{ approved: boolean; name: string }> {
    return request('POST', '/account/runners/approve', { signal, body: { userCode }, details: true });
  },

  removeRunner(id: string, signal?: AbortSignal): Promise<{ revoked: number }> {
    return request('DELETE', `/account/runners/${encodeURIComponent(id)}`, { signal });
  },

  listInvites(signal?: AbortSignal): Promise<Invite[]> {
    return request('GET', '/account/invites', { signal });
  },

  invite(email: string, signal?: AbortSignal): Promise<{ email: string }> {
    return request('POST', '/account/invites', { signal, body: { email }, details: true });
  },

  uninvite(email: string, signal?: AbortSignal): Promise<{ removed: number }> {
    return request('DELETE', `/account/invites/${encodeURIComponent(email)}`, { signal });
  },

  acceptNotice(version: string, displayName?: string, signal?: AbortSignal): Promise<{ consented: boolean }> {
    return request('POST', '/account/consent', { signal, body: { version, displayName }, details: true });
  },

  setDisplayName(displayName: string, signal?: AbortSignal): Promise<{ displayName: string }> {
    return request('PATCH', '/account', { signal, body: { displayName }, details: true });
  },

  deleteAccount(confirm: string, signal?: AbortSignal): Promise<{ deleted: boolean; universes: number }> {
    return request('DELETE', '/account', { signal, body: { confirm }, details: true });
  },

  /** Where a universe downloads as one file: its records and its pictures. */
  /** Contesora Desk for Mac: a short-lived link to the current release. */
  deskDownloadUrl(): string {
    return `${API_BASE}/downloads/desk`;
  },

  universeExportUrl(universeId: string): string {
    return `${API_BASE}/stories/${encodeURIComponent(universeId)}/export`;
  },
  async listUniverses(signal?: AbortSignal): Promise<UniverseSummary[]> {
    const rows = await request<StoryRow[]>('GET', '/stories', { signal });
    return (rows ?? []).map(toUniverseSummary);
  },

  async getUniverse(id: string, signal?: AbortSignal): Promise<UniverseSummary> {
    const row = await request<StoryRow>('GET', `/stories/${encodeURIComponent(id)}`, { signal });
    return toUniverseSummary(row);
  },

  /** The cross-universe briefing, assembled by the server. */
  async getGlobalDashboard(signal?: AbortSignal): Promise<GlobalDashboardResponse> {
    return request<GlobalDashboardResponse>('GET', '/editorial/dashboard', { signal });
  },

  async getDirection(universeId: string, signal?: AbortSignal): Promise<UniverseDirectionResponse> {
    return request<UniverseDirectionResponse>(
      'GET', `/editorial/universes/${encodeURIComponent(universeId)}/direction`, { signal },
    );
  },

  async saveDirection(
    universeId: string,
    body: Partial<Omit<UniverseDirectionResponse, 'universeId' | 'theme'>>,
    signal?: AbortSignal,
  ): Promise<UniverseDirectionResponse> {
    return request<UniverseDirectionResponse>(
      'PATCH', `/editorial/universes/${encodeURIComponent(universeId)}/direction`, { signal, body },
    );
  },

  async saveTheme(
    universeId: string,
    body: { themeId?: string; overrides?: Record<string, string>; previousOverrides?: Record<string, string>; coverImageUrl?: string },
    signal?: AbortSignal,
  ): Promise<{ id: string; overrides: Record<string, string>; coverImageUrl?: string }> {
    return request('PATCH', `/editorial/universes/${encodeURIComponent(universeId)}/theme`, { signal, body });
  },

  async getEncyclopedia(universeId: string, signal?: AbortSignal): Promise<Encyclopedia> {
    const raw = await request<RawEncyclopedia>(
      'GET', `/stories/${encodeURIComponent(universeId)}/encyclopedia`, { signal },
    );
    return {
      project: raw.project,
      counts: raw.counts ?? {},
      catalog: {
        characters: raw.catalog?.characters ?? [],
        locations: raw.catalog?.locations ?? [],
        factions: raw.catalog?.factions ?? [],
        timelineEvents: raw.catalog?.timelineEvents ?? [],
        technologies: raw.catalog?.technologies ?? [],
        signals: raw.catalog?.signals ?? [],
        bestiary: raw.catalog?.bestiary ?? [],
        religions: raw.catalog?.religions ?? [],
        languages: raw.catalog?.languages ?? [],
        cultures: raw.catalog?.cultures ?? [],
        derivatives: raw.catalog?.derivatives ?? [],
        arcs: raw.catalog?.arcs ?? [],
      },
    };
  },

  /**
   * Canon search across every universe. Performed client-side over the
   * encyclopedia aggregates until a server-side search endpoint exists, so the
   * result shape is already the one the surfaces consume.
   */
  async createUniverse(
    input: { title: string; description: string; premise?: string },
    signal?: AbortSignal,
  ): Promise<UniverseSummary> {
    const row = await request<StoryRow>('POST', '/stories', {
      signal,
      body: {
        title: input.title,
        description: input.description,
        content: input.premise ?? '',
        type: 'universe',
      },
    });
    return toUniverseSummary(row);
  },

  async listCharacters(universeId: string, signal?: AbortSignal): Promise<CanonRow[]> {
    return (await request<CanonRow[]>(
      'GET', `/characters?projectId=${encodeURIComponent(universeId)}`, { signal },
    )) ?? [];
  },

  /** Houses and clans, as the relationship graph already records them. */
  async getFamilyTree(universeId: string, signal?: AbortSignal): Promise<FamilyTree> {
    return (await request<FamilyTree>(
      'GET', `/characters/family-tree?projectId=${encodeURIComponent(universeId)}`, { signal },
    )) ?? { lineages: [], standaloneCount: 0 };
  },

  async listRelationships(universeId: string, signal?: AbortSignal): Promise<CanonRelationship[]> {
    const rows = await request<CanonRelationship[] | { relationships: CanonRelationship[] }>(
      'GET', `/relationships?projectId=${encodeURIComponent(universeId)}`, { signal },
    );
    if (!rows) return [];
    return Array.isArray(rows) ? rows : rows.relationships ?? [];
  },

  /**
   * Canon somebody has asked for but nobody has written.
   *
   * A request and its answer are one draft row: the payload says which
   * character and which fields are wanted, and `proposed` arrives later. They
   * cannot drift apart because there is nothing to keep in step.
   */
  /** One request, as it stands now: waiting, answered, put in force or refused. */
  async getCanonRequest(id: string, signal?: AbortSignal): Promise<CanonRequest> {
    return request('GET', `/generated-drafts/${encodeURIComponent(id)}`, { signal }) as Promise<CanonRequest>;
  },

  async listCanonRequests(projectId: string, signal?: AbortSignal): Promise<CanonRequest[]> {
    const rows = await request<CanonRequest[]>(
      'GET', `/generated-drafts?projectId=${encodeURIComponent(projectId)}&status=generated`, { signal },
    );
    return (rows ?? []).filter((row) => row.artifactType === CANON_REQUEST
      || row.artifactType === IMAGE_REQUEST);
  },

  /** What moved, newest first, with what could not be placed in time. */
  async getActivity(universeId: string, signal?: AbortSignal): Promise<UniverseActivity> {
    return request<UniverseActivity>(
      'GET', `/editorial/universes/${encodeURIComponent(universeId)}/activity`, { signal },
    );
  },

  /** Strike one finding off a survey, so the progress survives a reload. */
  async markSurveyProgress(
    row: CanonRequest, done: string[], signal?: AbortSignal,
  ): Promise<CanonRequest> {
    return request<CanonRequest>('PATCH', `/generated-drafts/${encodeURIComponent(row.id)}`, {
      signal, body: { payload: { ...row.payload, done } },
    });
  },

  /**
   * Ask an agent what this universe appears to be for.
   *
   * It proposes the instructions the other agents are given, and never applies
   * them: the loop stays open at exactly one point, and that point is a person
   * reading it.
   */
  async askForDirection(
    projectId: string, fields: string[], note?: string, signal?: AbortSignal,
  ): Promise<CanonRequest> {
    return request<CanonRequest>('POST', '/generated-drafts', {
      signal,
      body: {
        projectId,
        artifactType: DIRECTION_REQUEST,
        payload: { fields, note: note ?? '', at: Date.now() },
      },
    }) as Promise<CanonRequest>;
  },

  /** Direction proposals waiting to be read. */
  async listDirectionRequests(projectId: string, signal?: AbortSignal): Promise<CanonRequest[]> {
    const rows = await request<CanonRequest[]>(
      'GET', `/generated-drafts?projectId=${encodeURIComponent(projectId)}&status=generated`, { signal },
    );
    return (rows ?? []).filter((row) => row.artifactType === DIRECTION_REQUEST);
  },

  /** Everything in one universe, newest first, with the undated kept apart. */
  async getIndex(universeId: string, signal?: AbortSignal): Promise<UniverseIndex> {
    return request<UniverseIndex>(
      'GET', `/editorial/universes/${encodeURIComponent(universeId)}/index`, { signal },
    );
  },

  /** Surveys of the whole universe, newest first. Never mixed with canon. */
  async listSurveys(projectId: string, signal?: AbortSignal): Promise<CanonRequest[]> {
    const rows = await request<CanonRequest[]>(
      'GET', `/generated-drafts?projectId=${encodeURIComponent(projectId)}&status=generated`, { signal },
    );
    return (rows ?? []).filter((row) => row.artifactType === SURVEY_REQUEST);
  },

  /** Ask for pictures of somebody, in the active work's style. */
  async askForImages(
    projectId: string, characterId: string, note?: string, signal?: AbortSignal,
  ): Promise<CanonRequest> {
    return request<CanonRequest>('POST', '/generated-drafts', {
      signal,
      body: {
        projectId,
        artifactType: IMAGE_REQUEST,
        // A seed of its own, so asking twice is two different pictures rather
        // than the fingerprint refusing the second as already asked.
        payload: { characterId, note, at: Date.now() },
      },
    }) as Promise<CanonRequest>;
  },

  /**
   * Keep one preview: it becomes a reference image of that character.
   *
   * `adopt` asks the server to copy the bytes onto storage first. The URL a
   * preview arrives with points into the render machine's output folder, which
   * is cleared, so keeping the URL alone keeps nothing. What comes back says
   * whether the copy happened, because when no storage is configured it
   * honestly did not.
   */
  async keepImage(
    projectId: string, characterId: string, url: string, caption: string, signal?: AbortSignal,
  ): Promise<KeptImage> {
    return request<KeptImage>('POST', '/media', {
      signal,
      body: {
        projectId,
        url,
        kind: 'reference',
        title: caption,
        adopt: true,
        subject: { type: 'character', id: characterId },
      },
    });
  },

  /**
   * Ask what this universe needs next.
   *
   * Unlike the other two this proposes nothing to write down: what comes back
   * is findings to read and act on. A timestamp is in the payload on purpose,
   * so asking again a week later is a new survey rather than the fingerprint
   * refusing it as already asked.
   */
  async askForSurvey(projectId: string, note?: string, signal?: AbortSignal): Promise<CanonRequest> {
    return request<CanonRequest>('POST', '/generated-drafts', {
      signal,
      body: {
        projectId,
        artifactType: SURVEY_REQUEST,
        payload: { note: note ?? '', at: Date.now() },
      },
    }) as Promise<CanonRequest>;
  },

  async askForCanon(
    projectId: string, characterId: string, fields: string[], brief?: string,
    signal?: AbortSignal,
  ): Promise<CanonRequest> {
    return request<CanonRequest>('POST', '/generated-drafts', {
      signal,
      body: {
        projectId,
        artifactType: CANON_REQUEST,
        // No timestamp in here. The server fingerprints the payload to catch
        // the same thing being asked for twice, and a clock in it makes every
        // ask unique, which turns that check off without anybody noticing.
        payload: { characterId, fields, brief },
      },
    }) as Promise<CanonRequest>;
  },

  /**
   * Send a draft back with direction, rather than only being able to refuse it.
   *
   * The attempt becomes `previous` and the note travels with it, so the next
   * pass sees what it wrote and what was wrong with it. Clearing `proposed` is
   * what puts the request back in the queue -- the same field the agent fills,
   * so there is no second state to keep in step.
   */
  async reviseCanonRequest(
    row: CanonRequest, note: string, signal?: AbortSignal,
  ): Promise<CanonRequest> {
    const { proposed, ...rest } = row.payload;
    return request('PATCH', `/generated-drafts/${encodeURIComponent(row.id)}`, {
      signal,
      body: { payload: { ...rest, previous: proposed, note } },
    }) as Promise<CanonRequest>;
  },

  /**
   * What the dashboard harness drafted for a universe and is waiting on.
   *
   * The harness writes drafts of its own kinds -- a campaign bundle, a family
   * lineage, a history expansion -- that no surface proposes, so no surface
   * shows. Every request a surface files ends in `_request`; everything else is
   * the harness. Reviewed on the legacy /drafts page until cutover.
   */
  async listHarnessDrafts(projectId: string, signal?: AbortSignal): Promise<CanonRequest[]> {
    const rows = await request<CanonRequest[]>(
      'GET', `/generated-drafts?projectId=${encodeURIComponent(projectId)}&status=generated`, { signal },
    );
    return (rows ?? []).filter((row) => !row.artifactType.endsWith('_request'));
  },

  /** Accept a harness draft into canon: the server writes what it holds into the records. */
  async promoteDraft(draftId: string, signal?: AbortSignal): Promise<unknown> {
    return request('POST', `/generated-drafts/${encodeURIComponent(draftId)}/promote`, { signal, body: {}, details: true });
  },

  /**
   * Forget a request and everything recorded on it.
   *
   * Turning one down keeps the row: the prompt that produced it is worth
   * reading again. But a panel gathers every prompt ever tried on it, and a
   * list nothing can be removed from stops being a history and becomes
   * clutter. A picture kept from the attempt is untouched.
   */
  async forgetCanonRequest(draftId: string, signal?: AbortSignal): Promise<void> {
    await request<null>('DELETE', `/generated-drafts/${encodeURIComponent(draftId)}`, { signal });
  },

  async resolveCanonRequest(draftId: string, status: 'accepted' | 'rejected', signal?: AbortSignal) {
    return request('PATCH', `/generated-drafts/${encodeURIComponent(draftId)}`, {
      signal, body: { status },
    });
  },

  /** Partial update. The server COALESCEs, so an omitted field is left alone. */
  async updateCharacter(
    characterId: string, patch: Record<string, unknown>, signal?: AbortSignal,
  ): Promise<CanonRow> {
    return request<CanonRow>(
      'PATCH', `/characters/${encodeURIComponent(characterId)}`, { signal, body: patch },
    ) as Promise<CanonRow>;
  },

  /**
   * Say who a work bills, and in what order. The whole cast in one write: a
   * running order is a whole, and merging would leave somebody taken out of
   * the work still billed in it.
   */
  async setWorkCast(
    workId: string,
    cast: Array<{ characterId: string; billing: number; importance?: string | null }>,
    signal?: AbortSignal,
  ): Promise<WorkCastMember[]> {
    return (await request<WorkCastMember[]>(
      'PUT', `/derivatives/${encodeURIComponent(workId)}/cast`,
      { signal, body: { cast, source: 'authored' } },
    )) ?? [];
  },

  /** The cast of one work, in billing order. */
  async listWorkCast(workId: string, signal?: AbortSignal): Promise<WorkCastMember[]> {
    return (await request<WorkCastMember[]>(
      'GET', `/derivatives/${encodeURIComponent(workId)}/cast`, { signal },
    )) ?? [];
  },

  /** Set (or clear, with null) the work this universe is read through. */
  async setActiveWork(
    universeId: string, workId: string | null, signal?: AbortSignal,
  ): Promise<void> {
    await request('PATCH', `/stories/${encodeURIComponent(universeId)}`, {
      signal, body: { activeWorkId: workId },
    });
  },

  async listFactions(universeId: string, signal?: AbortSignal): Promise<CanonRow[]> {
    const rows = await request<CanonRow[] | { factions: CanonRow[] }>(
      'GET', `/factions?projectId=${encodeURIComponent(universeId)}`, { signal },
    );
    if (!rows) return [];
    return Array.isArray(rows) ? rows : rows.factions ?? [];
  },

  async listWorks(universeId: string, signal?: AbortSignal): Promise<DerivativeWork[]> {
    const rows = await request<DerivativeWork[]>(
      'GET', `/derivatives?projectId=${encodeURIComponent(universeId)}`, { signal },
    );
    return rows ?? [];
  },

  /** Every derivative work across every universe, for the cross-universe library. */
  async listAllWorks(signal?: AbortSignal): Promise<Array<DerivativeWork & { universeTitle: string }>> {
    const universes = await editorialApi.listUniverses(signal);
    const perUniverse = await Promise.all(universes.map(async (universe) => {
      const works = await editorialApi.listWorks(universe.id, signal).catch(() => []);
      return works.map((work) => ({ ...work, universeTitle: universe.title }));
    }));
    return perUniverse.flat()
      .sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')));
  },

  async getWork(workId: string, signal?: AbortSignal): Promise<DerivativeWork> {
    return request<DerivativeWork>('GET', `/derivatives/${encodeURIComponent(workId)}`, { signal });
  },

  /** Say which work a picture was drawn for, or null for none. */
  async setPictureWork(assetId: string, workId: string | null, signal?: AbortSignal): Promise<MediaAsset> {
    return request<MediaAsset>('PATCH', `/media/${encodeURIComponent(assetId)}`, { signal, body: { workId } });
  },

  async listMedia(universeId: string, signal?: AbortSignal): Promise<MediaAsset[]> {
    return (await request<MediaAsset[]>(
      'GET', `/media?projectId=${encodeURIComponent(universeId)}`, { signal },
    )) ?? [];
  },

  async addMedia(
    body: { projectId: string; url: string; kind?: string; title?: string; caption?: string },
    signal?: AbortSignal,
  ): Promise<MediaAsset> {
    return request<MediaAsset>('POST', '/media', { signal, body });
  },

  async requestVisualDescription(assetId: string, signal?: AbortSignal): Promise<MediaAsset> {
    return request<MediaAsset>('POST', `/media/${encodeURIComponent(assetId)}/describe`, { signal, body: {} });
  },

  async listSharedCharacters(signal?: AbortSignal): Promise<CanonRow[]> {
    return (await request<CanonRow[]>('GET', '/characters/shared', { signal })) ?? [];
  },

  async listSharedBestiary(signal?: AbortSignal): Promise<CanonRow[]> {
    return (await request<CanonRow[]>('GET', '/bestiary/shared', { signal })) ?? [];
  },

  async searchCanon(
    query: string,
    options: { universeId?: string; signal?: AbortSignal } = {},
  ): Promise<CanonSearchResult[]> {
    const term = query.trim().toLowerCase();
    if (!term) return [];

    const universes = options.universeId
      ? [await editorialApi.getUniverse(options.universeId, options.signal)]
      : await editorialApi.listUniverses(options.signal);

    const results: CanonSearchResult[] = [];
    for (const universe of universes) {
      const encyclopedia = await editorialApi
        .getEncyclopedia(universe.id, options.signal)
        .catch(() => null);
      if (!encyclopedia) continue;

      for (const [group, entityType] of Object.entries(SEARCHABLE_GROUPS)) {
        // The catalog is nested: reading the top level found nothing and
        // returned no results for every query.
        const rows = encyclopedia.catalog[group as keyof EncyclopediaCatalog];
        if (!Array.isArray(rows)) continue;

        for (const raw of rows) {
          const row = raw as Record<string, unknown>;
          const name = String(row.name ?? row.title ?? '');
          const summary = String(row.description ?? row.summary ?? '');
          const haystack = `${name} ${summary}`.toLowerCase();
          if (!haystack.includes(term)) continue;

          results.push({
            id: String(row.id ?? name),
            universeId: universe.id,
            universeTitle: universe.title,
            entityType,
            name,
            summary,
            // A name hit outranks a hit that only appears in the summary.
            matchScore: name.toLowerCase().includes(term) ? 1 : 0.5,
            matchSnippet: summary ? summary.slice(0, 180) : undefined,
            isProtected: row.is_protected === true || row.isProtected === true,
            tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
            updatedAt: String(row.updated_at ?? row.updatedAt ?? ''),
          });
        }
      }
    }
    return results.sort((a, b) => b.matchScore - a.matchScore || a.name.localeCompare(b.name));
  },

  /**
   * Ask for a picture of a place, which is not the same as asking for a map.
   *
   * A map is a diagram and is prompted as one; a picture is the work's
   * illustration style applied to a place, seen from inside it. Wanting one
   * is not wanting the other.
   */
  /**
   * The prompt that would be sent, assembled by the same builders the agent
   * uses, so what is shown is what would run.
   */
  async getDrawingPrompt(
    projectId: string, kind: 'picture' | 'map', locationId: string | null,
    { plain = false, signal }: { plain?: boolean; signal?: AbortSignal } = {},
  ): Promise<{ positive: string; negative: string; subject: string }> {
    const where = locationId ? `&locationId=${encodeURIComponent(locationId)}` : '';
    return request(
      'GET',
      `/maps/prompt?projectId=${encodeURIComponent(projectId)}&kind=${kind}${where}${plain ? '&plain=1' : ''}`,
      { signal },
    );
  },

  /**
   * Ask with a prompt written by hand.
   *
   * Sent verbatim: an author who has edited the prompt has said exactly what
   * they want, and rebuilding it around their words would be the application
   * arguing with the instruction it was given.
   */
  async askWithPrompt(
    projectId: string,
    what: 'picture' | 'map',
    locationId: string | null,
    prompt: { positive: string; negative: string },
    { plain = false, signal }: { plain?: boolean; signal?: AbortSignal } = {},
  ): Promise<CanonRequest> {
    return request<CanonRequest>('POST', '/generated-drafts', {
      signal,
      body: {
        projectId,
        artifactType: what === 'map' ? MAP_REQUEST : PLACE_IMAGE_REQUEST,
        payload: {
          ...(locationId ? { locationId } : { universe: true }),
          positive: prompt.positive,
          negative: prompt.negative,
          ...(plain ? { plain: true } : {}),
          at: Date.now(),
        },
      },
    }) as Promise<CanonRequest>;
  },

  /**
   * A picture the author already has.
   *
   * The bytes go up as the request body rather than as multipart, so there is
   * no parser and no dependency, and the content type is the one the file
   * already declares.
   */
  async uploadPicture(
    projectId: string,
    file: File,
    subject: { type: string; id: string } | null,
    kind: 'reference' | 'map' | 'panel' = 'reference',
    signal?: AbortSignal,
  ): Promise<MediaAsset & { stored: boolean; storage: string }> {
    // No title. A filename is not one -- least of all the ones this produces,
    // which are a uuid and an extension -- and a picture that has none reads
    // as a picture of the place it belongs to, which is what it is.
    const params = new URLSearchParams({ projectId, kind });
    if (subject) {
      params.set('subjectType', subject.type);
      params.set('subjectId', subject.id);
    }
    const response = await fetch(`${API_BASE}/media/upload?${params}`, {
      method: 'POST',
      headers: { 'content-type': file.type || 'image/png' },
      body: file,
      signal,
    });
    if (!response.ok) {
      const said = await response.json().catch(() => ({}));
      throw new Error(said.error ?? `Upload failed: ${response.status}`);
    }
    return response.json();
  },

  async askForPlacePicture(
    projectId: string, locationId: string, note?: string, signal?: AbortSignal,
  ): Promise<CanonRequest> {
    return request<CanonRequest>('POST', '/generated-drafts', {
      signal,
      body: {
        projectId,
        artifactType: PLACE_IMAGE_REQUEST,
        payload: { locationId, note, at: Date.now() },
      },
    }) as Promise<CanonRequest>;
  },

  /**
   * Ask an agent to write canon for a place that already exists.
   *
   * Not the same as proposing a new place, and not the same as asking for a
   * picture. No timestamp in the payload: the server fingerprints it to catch
   * the same thing being asked for twice, and a clock in there turns that
   * check off without anybody noticing.
   */
  async askForPlaceCanon(
    projectId: string, locationId: string, fields: string[], brief?: string,
    signal?: AbortSignal,
  ): Promise<CanonRequest> {
    return request<CanonRequest>('POST', '/generated-drafts', {
      signal,
      body: {
        projectId,
        artifactType: PLACE_CANON_REQUEST,
        payload: { locationId, fields, brief },
      },
    }) as Promise<CanonRequest>;
  },

  /** Ask an agent to write the universe's own record, field by field. */
  async askForUniverseCanon(
    projectId: string, fields: string[], signal?: AbortSignal,
  ): Promise<CanonRequest> {
    return request<CanonRequest>('POST', '/generated-drafts', {
      signal,
      body: {
        projectId,
        artifactType: PLACE_CANON_REQUEST,
        payload: { universe: true, fields },
      },
    }) as Promise<CanonRequest>;
  },

  /** The universe's record, written through the universe rather than a place. */
  async updateUniverseRecord(
    projectId: string, patch: Record<string, unknown>, signal?: AbortSignal,
  ): Promise<CanonRow> {
    return request<CanonRow>(
      'PATCH', `/stories/${encodeURIComponent(projectId)}`, { signal, body: patch },
    );
  },

  async listPlaceCanonRequests(projectId: string, signal?: AbortSignal): Promise<CanonRequest[]> {
    const rows = await request<CanonRequest[]>(
      'GET', `/generated-drafts?projectId=${encodeURIComponent(projectId)}&status=generated`, { signal },
    );
    return (rows ?? []).filter((row) => row.artifactType === PLACE_CANON_REQUEST);
  },

  /**
   * Send a drawing request back with direction, rather than only being able to
   * refuse it.
   *
   * Clearing `proposed` is what puts the request back in the queue -- the same
   * field the agent fills, so there is no second state to keep in step -- and
   * the note travels with it, so the next pass is told what was wrong rather
   * than drawing the same thing again from the same words.
   */
  async reviseDrawing(row: CanonRequest, note: string, signal?: AbortSignal): Promise<CanonRequest> {
    const { proposed, ...rest } = row.payload as Record<string, unknown>;
    return request('PATCH', `/generated-drafts/${encodeURIComponent(row.id)}`, {
      signal,
      // A seed, because the fingerprint would otherwise refuse a second run of
      // a request it has already seen the shape of.
      body: { payload: { ...rest, previous: proposed, note, at: Date.now() } },
    }) as Promise<CanonRequest>;
  },

  async listPlacePictureRequests(projectId: string, signal?: AbortSignal): Promise<CanonRequest[]> {
    const rows = await request<CanonRequest[]>(
      'GET', `/generated-drafts?projectId=${encodeURIComponent(projectId)}&status=generated`, { signal },
    );
    return (rows ?? []).filter((row) => row.artifactType === PLACE_IMAGE_REQUEST);
  },

  /** Keep one picture of a place. The bytes are copied onto storage first. */
  async keepPlacePicture(
    projectId: string, locationId: string, url: string, title: string, signal?: AbortSignal,
  ): Promise<KeptImage> {
    return request<KeptImage>('POST', '/media', {
      signal,
      body: {
        projectId,
        url,
        kind: 'reference',
        title,
        adopt: true,
        subject: { type: 'location', id: locationId },
      },
    });
  },

  async removePicture(assetId: string, signal?: AbortSignal) {
    return request('DELETE', `/media/${encodeURIComponent(assetId)}`, { signal });
  },

  /** The timeline, optionally narrowed to a range of years. */
  async listEvents(
    projectId: string, range?: { from?: number; to?: number }, signal?: AbortSignal,
  ): Promise<TimelineIndex> {
    const params = new URLSearchParams({ projectId });
    if (range?.from !== undefined) params.set('from', String(range.from));
    if (range?.to !== undefined) params.set('to', String(range.to));
    return request<TimelineIndex>('GET', `/events?${params}`, { signal });
  },

  async getEvent(eventId: string, signal?: AbortSignal): Promise<EventInDepth> {
    return request<EventInDepth>('GET', `/events/${encodeURIComponent(eventId)}`, { signal });
  },

  /** Break an event into a part of itself. */
  async addEventInside(
    eventId: string, title: string, date?: string, signal?: AbortSignal,
  ): Promise<TimelineEvent> {
    return request<TimelineEvent>('POST', `/events/${encodeURIComponent(eventId)}/inside`, {
      signal, body: { title, date },
    });
  },

  async updateEvent(
    eventId: string, patch: Record<string, unknown>, signal?: AbortSignal,
  ): Promise<TimelineEvent> {
    return request<TimelineEvent>('PATCH', `/events/${encodeURIComponent(eventId)}`, {
      signal, body: patch,
    });
  },

  async askForEventCanon(
    projectId: string, eventId: string, fields: string[], brief?: string, signal?: AbortSignal,
  ): Promise<CanonRequest> {
    return request<CanonRequest>('POST', '/generated-drafts', {
      signal,
      body: {
        projectId,
        artifactType: EVENT_CANON_REQUEST,
        payload: { eventId, fields, brief },
      },
    }) as Promise<CanonRequest>;
  },

  async askForEventPicture(
    projectId: string, eventId: string, note?: string, signal?: AbortSignal,
  ): Promise<CanonRequest> {
    return request<CanonRequest>('POST', '/generated-drafts', {
      signal,
      body: {
        projectId,
        artifactType: EVENT_IMAGE_REQUEST,
        payload: { eventId, note, at: Date.now() },
      },
    }) as Promise<CanonRequest>;
  },

  /** Ask what sequence an event breaks into. Nothing is created by asking. */
  async askForEventParts(
    projectId: string, eventId: string, note?: string, signal?: AbortSignal,
  ): Promise<CanonRequest> {
    return request<CanonRequest>('POST', '/generated-drafts', {
      signal,
      body: {
        projectId,
        artifactType: EVENT_PARTS_REQUEST,
        payload: { eventId, note, at: Date.now() },
      },
    }) as Promise<CanonRequest>;
  },

  async listEventRequests(projectId: string, signal?: AbortSignal): Promise<CanonRequest[]> {
    const rows = await request<CanonRequest[]>(
      'GET', `/generated-drafts?projectId=${encodeURIComponent(projectId)}&status=generated`, { signal },
    );
    return (rows ?? []).filter(
      (row) => row.artifactType === EVENT_CANON_REQUEST
        || row.artifactType === EVENT_IMAGE_REQUEST
        || row.artifactType === EVENT_PARTS_REQUEST,
    );
  },

  async keepEventPicture(
    projectId: string, eventId: string, url: string, signal?: AbortSignal,
  ): Promise<KeptImage> {
    return request<KeptImage>('POST', '/media', {
      signal,
      body: {
        projectId, url, kind: 'reference', title: '', adopt: true,
        subject: { type: 'event', id: eventId },
      },
    });
  },

  /** Every group in the universe, with how entangled and how pictured each is. */
  async listSocieties(
    projectId: string, signal?: AbortSignal,
  ): Promise<{ factions: Society[] }> {
    return request<{ factions: Society[] }>(
      'GET', `/societies?projectId=${encodeURIComponent(projectId)}`, { signal },
    );
  },

  async getSociety(factionId: string, signal?: AbortSignal): Promise<SocietyInDepth> {
    return request<SocietyInDepth>('GET', `/societies/${encodeURIComponent(factionId)}`, { signal });
  },

  async updateSociety(
    factionId: string, patch: Record<string, unknown>, signal?: AbortSignal,
  ): Promise<Society> {
    return request<Society>('PATCH', `/societies/${encodeURIComponent(factionId)}`, {
      signal, body: patch,
    });
  },

  async askForSocietyCanon(
    projectId: string, factionId: string, fields: string[], brief?: string, signal?: AbortSignal,
  ): Promise<CanonRequest> {
    return request<CanonRequest>('POST', '/generated-drafts', {
      signal,
      body: {
        projectId,
        artifactType: SOCIETY_CANON_REQUEST,
        payload: { factionId, fields, brief },
      },
    }) as Promise<CanonRequest>;
  },

  async askForSocietyPicture(
    projectId: string, factionId: string, note?: string, signal?: AbortSignal,
  ): Promise<CanonRequest> {
    return request<CanonRequest>('POST', '/generated-drafts', {
      signal,
      body: {
        projectId,
        artifactType: SOCIETY_IMAGE_REQUEST,
        payload: { factionId, note, at: Date.now() },
      },
    }) as Promise<CanonRequest>;
  },

  async listSocietyRequests(projectId: string, signal?: AbortSignal): Promise<CanonRequest[]> {
    const rows = await request<CanonRequest[]>(
      'GET', `/generated-drafts?projectId=${encodeURIComponent(projectId)}&status=generated`, { signal },
    );
    return (rows ?? []).filter(
      (row) => row.artifactType === SOCIETY_CANON_REQUEST
        || row.artifactType === SOCIETY_IMAGE_REQUEST,
    );
  },

  async keepSocietyPicture(
    projectId: string, factionId: string, url: string, signal?: AbortSignal,
  ): Promise<KeptImage> {
    return request<KeptImage>('POST', '/media', {
      signal,
      body: {
        projectId, url, kind: 'reference', title: '', adopt: true,
        subject: { type: 'faction_crest', id: factionId },
      },
    });
  },

  /** Every creature, with where it is found and what has been drawn of it. */
  async listCreatures(
    projectId: string, signal?: AbortSignal,
  ): Promise<{ creatures: Creature[] }> {
    return request<{ creatures: Creature[] }>(
      'GET', `/bestiary/surface/index?projectId=${encodeURIComponent(projectId)}`, { signal },
    );
  },

  async getCreature(creatureId: string, signal?: AbortSignal): Promise<CreatureInDepth> {
    return request<CreatureInDepth>(
      'GET', `/bestiary/surface/${encodeURIComponent(creatureId)}`, { signal },
    );
  },

  async updateCreature(
    creatureId: string, patch: Record<string, unknown>, signal?: AbortSignal,
  ): Promise<Creature> {
    return request<Creature>('PATCH', `/bestiary/surface/${encodeURIComponent(creatureId)}`, {
      signal, body: patch,
    });
  },

  /** Record that a creature is found somewhere. Saying it twice is once. */
  async addCreatureRange(
    creatureId: string, locationId: string, notes?: string, signal?: AbortSignal,
  ): Promise<CreatureRange> {
    return request<CreatureRange>(
      'POST', `/bestiary/surface/${encodeURIComponent(creatureId)}/range`,
      { signal, body: { locationId, notes } },
    );
  },

  async removeCreatureRange(rangeId: string, signal?: AbortSignal) {
    return request('DELETE', `/bestiary/surface/range/${encodeURIComponent(rangeId)}`, { signal });
  },

  async askForCreatureCanon(
    projectId: string, creatureId: string, fields: string[], brief?: string, signal?: AbortSignal,
  ): Promise<CanonRequest> {
    return request<CanonRequest>('POST', '/generated-drafts', {
      signal,
      body: {
        projectId,
        artifactType: CREATURE_CANON_REQUEST,
        payload: { creatureId, fields, brief },
      },
    }) as Promise<CanonRequest>;
  },

  async askForCreaturePicture(
    projectId: string, creatureId: string, note?: string, signal?: AbortSignal,
  ): Promise<CanonRequest> {
    return request<CanonRequest>('POST', '/generated-drafts', {
      signal,
      body: {
        projectId,
        artifactType: CREATURE_IMAGE_REQUEST,
        payload: { creatureId, note, at: Date.now() },
      },
    }) as Promise<CanonRequest>;
  },

  async listCreatureRequests(projectId: string, signal?: AbortSignal): Promise<CanonRequest[]> {
    const rows = await request<CanonRequest[]>(
      'GET', `/generated-drafts?projectId=${encodeURIComponent(projectId)}&status=generated`, { signal },
    );
    return (rows ?? []).filter(
      (row) => row.artifactType === CREATURE_CANON_REQUEST
        || row.artifactType === CREATURE_IMAGE_REQUEST,
    );
  },

  async keepCreaturePicture(
    projectId: string, creatureId: string, url: string, signal?: AbortSignal,
  ): Promise<KeptImage> {
    return request<KeptImage>('POST', '/media', {
      signal,
      body: {
        projectId, url, kind: 'reference', title: '', adopt: true,
        subject: { type: 'creature', id: creatureId },
      },
    });
  },

  /**
   * Starting a record, on each of the surfaces that holds one.
   *
   * A name is all any of them asks for. Everything else is written afterwards
   * or handed to an agent, which is what the record panel is for.
   */
  async createCreature(
    projectId: string, name: string, signal?: AbortSignal,
  ): Promise<{ id: string }> {
    return request<{ id: string }>('POST', '/bestiary', { signal, body: { projectId, name } });
  },

  async createSociety(
    projectId: string, name: string, signal?: AbortSignal,
  ): Promise<{ id: string }> {
    return request<{ id: string }>('POST', '/factions', { signal, body: { projectId, name } });
  },

  async createEvent(
    projectId: string, title: string, date?: string, signal?: AbortSignal,
  ): Promise<TimelineEvent> {
    return request<TimelineEvent>('POST', '/events', { signal, body: { projectId, title, date } });
  },

  async createCharacter(
    projectId: string, name: string, signal?: AbortSignal,
  ): Promise<{ id: string }> {
    return request<{ id: string }>('POST', '/characters', { signal, body: { projectId, name } });
  },

  /** Every technology, with the edges that let the list be ordered. */
  async listTechnologies(
    projectId: string, signal?: AbortSignal,
  ): Promise<{ technologies: Technology[] }> {
    return request<{ technologies: Technology[] }>(
      'GET', `/technologies/surface/index?projectId=${encodeURIComponent(projectId)}`, { signal },
    );
  },

  async getTechnology(id: string, signal?: AbortSignal): Promise<TechnologyInDepth> {
    return request<TechnologyInDepth>(
      'GET', `/technologies/surface/${encodeURIComponent(id)}`, { signal },
    );
  },

  /** A new faith, by name. */
  async createFaith(universeId: string, name: string, signal?: AbortSignal): Promise<{ id: string; name: string }> {
    return request('POST', `/universe-view/${encodeURIComponent(universeId)}/faiths`, { signal, body: { name } });
  },

  /** Delete a faith, with the ties that say who holds it. */
  async deleteFaith(universeId: string, faithId: string, signal?: AbortSignal) {
    return request('DELETE', `/universe-view/${encodeURIComponent(universeId)}/faiths/${encodeURIComponent(faithId)}`, { signal });
  },

  /** Set a tie directly on a record: who follows a faith, who rules a place, who contests it. Said twice it is one tie. */
  async setViewTie(universeId: string, type: 'follows' | 'rules' | 'contests', from: { kind: string; id: string }, to: { kind: string; id: string }, signal?: AbortSignal): Promise<{ id: string }> {
    return request('POST', `/universe-view/${encodeURIComponent(universeId)}/tie`, { signal, body: { type, from, to } });
  },

  /** Take back a tie set that way. */
  async removeViewTie(universeId: string, tieId: string, signal?: AbortSignal) {
    return request('DELETE', `/universe-view/${encodeURIComponent(universeId)}/tie/${encodeURIComponent(tieId)}`, { signal });
  },

  /** Put a technology on a shelf of the universe's list (vehicle, medicine, weapon), or on none (''). */
  async setTechnologyShelf(universeId: string, technologyId: string, shelf: string, signal?: AbortSignal): Promise<{ id: string; shelf: string; kind: string }> {
    return request('POST', `/universe-view/${encodeURIComponent(universeId)}/shelf/${encodeURIComponent(technologyId)}`, { signal, body: { shelf } });
  },

  async updateTechnology(
    id: string, patch: Record<string, unknown>, signal?: AbortSignal,
  ): Promise<Technology> {
    return request<Technology>('PATCH', `/technologies/surface/${encodeURIComponent(id)}`, {
      signal, body: patch,
    });
  },

  async createTechnology(
    projectId: string, name: string, signal?: AbortSignal,
  ): Promise<{ id: string }> {
    return request<{ id: string }>('POST', '/technologies', { signal, body: { projectId, name } });
  },

  async askForTechnologyCanon(
    projectId: string, technologyId: string, fields: string[], brief?: string,
    signal?: AbortSignal,
  ): Promise<CanonRequest> {
    return request<CanonRequest>('POST', '/generated-drafts', {
      signal,
      body: {
        projectId,
        artifactType: TECHNOLOGY_CANON_REQUEST,
        payload: { technologyId, fields, brief },
      },
    }) as Promise<CanonRequest>;
  },

  async askForTechnologyPicture(
    projectId: string, technologyId: string, note?: string, signal?: AbortSignal,
  ): Promise<CanonRequest> {
    return request<CanonRequest>('POST', '/generated-drafts', {
      signal,
      body: {
        projectId,
        artifactType: TECHNOLOGY_IMAGE_REQUEST,
        payload: { technologyId, note, at: Date.now() },
      },
    }) as Promise<CanonRequest>;
  },

  async listTechnologyRequests(projectId: string, signal?: AbortSignal): Promise<CanonRequest[]> {
    const rows = await request<CanonRequest[]>(
      'GET', `/generated-drafts?projectId=${encodeURIComponent(projectId)}&status=generated`, { signal },
    );
    return (rows ?? []).filter(
      (row) => row.artifactType === TECHNOLOGY_CANON_REQUEST
        || row.artifactType === TECHNOLOGY_IMAGE_REQUEST,
    );
  },

  async keepTechnologyPicture(
    projectId: string, technologyId: string, url: string, signal?: AbortSignal,
  ): Promise<KeptImage> {
    return request<KeptImage>('POST', '/media', {
      signal,
      body: {
        projectId, url, kind: 'reference', title: '', adopt: true,
        subject: { type: 'technology', id: technologyId },
      },
    });
  },

  /** Every arc in the universe, in the order they are numbered. */
  async listArcs(projectId: string, signal?: AbortSignal): Promise<Arc[]> {
    return request<Arc[]>('GET', `/arcs?projectId=${encodeURIComponent(projectId)}`, { signal });
  },

  async getArc(arcId: string, signal?: AbortSignal): Promise<Arc> {
    return request<Arc>('GET', `/arcs/${encodeURIComponent(arcId)}`, { signal });
  },

  async updateArc(arcId: string, patch: Record<string, unknown>, signal?: AbortSignal): Promise<Arc> {
    return request<Arc>('PATCH', `/arcs/${encodeURIComponent(arcId)}`, { signal, body: patch });
  },

  /** Numbered after the last one by the server. */
  async createArc(projectId: string, title: string, signal?: AbortSignal): Promise<Arc> {
    return request<Arc>('POST', '/arcs', { signal, body: { projectId, title } });
  },

  async askForArcCanon(
    projectId: string, arcId: string, fields: string[], brief?: string, signal?: AbortSignal,
  ): Promise<CanonRequest> {
    return request<CanonRequest>('POST', '/generated-drafts', {
      signal,
      body: { projectId, artifactType: ARC_CANON_REQUEST, payload: { arcId, fields, brief } },
    }) as Promise<CanonRequest>;
  },

  /** Numbered after the arc's last act by the server. */
  async createArcAct(arcId: string, title: string, signal?: AbortSignal): Promise<ArcAct> {
    return request<ArcAct>('POST', `/arcs/${encodeURIComponent(arcId)}/acts`, { signal, body: { title } });
  },

  async updateArcAct(actId: string, patch: Record<string, unknown>, signal?: AbortSignal): Promise<ArcAct> {
    return request<ArcAct>('PATCH', `/arcs/acts/${encodeURIComponent(actId)}`, { signal, body: patch });
  },

  /** The same request as an arc's own, naming the act it is for. */
  async askForArcActCanon(
    projectId: string, arcId: string, actId: string, fields: string[], brief?: string,
    signal?: AbortSignal,
  ): Promise<CanonRequest> {
    return request<CanonRequest>('POST', '/generated-drafts', {
      signal,
      body: { projectId, artifactType: ARC_CANON_REQUEST, payload: { arcId, actId, fields, brief } },
    }) as Promise<CanonRequest>;
  },

  async listArcRequests(projectId: string, signal?: AbortSignal): Promise<CanonRequest[]> {
    const rows = await request<CanonRequest[]>(
      'GET', `/generated-drafts?projectId=${encodeURIComponent(projectId)}&status=generated`, { signal },
    );
    return (rows ?? []).filter((row) => row.artifactType === ARC_CANON_REQUEST);
  },

  /** The library as a tree: every work, and which work each is a part of. */
  async listWorkTree(projectId: string, signal?: AbortSignal): Promise<{ works: WorkNode[] }> {
    return request<{ works: WorkNode[] }>(
      'GET', `/derivatives/surface/index?projectId=${encodeURIComponent(projectId)}`, { signal },
    );
  },

  async getWorkInDepth(workId: string, signal?: AbortSignal): Promise<WorkInDepth> {
    return request<WorkInDepth>('GET', `/derivatives/surface/${encodeURIComponent(workId)}`, { signal });
  },

  async updateWorkRecord(workId: string, patch: Record<string, unknown>, signal?: AbortSignal) {
    return request('PATCH', `/derivatives/surface/${encodeURIComponent(workId)}`, { signal, body: patch });
  },

  /**
   * A question about a record, answered in words. Nothing is filed and nothing
   * changes; the answer comes back with the request.
   */
  async askAbout(
    about: { kind: string; id: string; fields?: string[]; thread: CollaborateTurn[]; question: string },
    signal?: AbortSignal,
  ): Promise<{ answer: string }> {
    return collaborate<{ answer: string }>('/collaborate/ask', about, signal);
  },

  /**
   * The changes a conversation about a work or an arc settled on, planned
   * across it and its parts (or acts), each filed as its own request.
   */
  async proposeChanges(
    about: { kind: string; id: string; thread: CollaborateTurn[]; request?: string },
    signal?: AbortSignal,
  ): Promise<{ projectId: string; asked: PlannedChange[] }> {
    return collaborate<{ projectId: string; asked: PlannedChange[] }>('/collaborate/propose-changes', about, signal);
  },

  /** Records the agent would make from a conversation. Nothing is made by asking. */
  async proposeRecords(
    about: { kind: string; id: string; thread: CollaborateTurn[]; request?: string },
    signal?: AbortSignal,
  ): Promise<{ projectId: string; records: OfferedRecord[]; dropped?: Array<{ name: string; why: string }> }> {
    return collaborate<{ projectId: string; records: OfferedRecord[]; dropped?: Array<{ name: string; why: string }> }>(
      '/collaborate/propose-records', about, signal,
    );
  },

  /** Ask for newly made records to be written, carrying the conversation they came from. */
  async writeRecords(
    records: Array<{ kind: string; id: string; name: string; brief: string; ties?: OfferedRecord['ties'] }>,
    thread: CollaborateTurn[], signal?: AbortSignal,
  ): Promise<{ filed: number; tied: number; missing: string[] }> {
    return request('POST', '/collaborate/write', { signal, body: { records, thread }, details: true }) as Promise<
      { filed: number; tied: number; missing: string[] }>;
  },

  /** What deleting a record would change, in words, and whether it can be deleted at all. */
  async recordConsequences(
    kind: RecordKind, id: string, signal?: AbortSignal,
  ): Promise<RecordConsequences> {
    return request('GET', `/records/${kind}/${encodeURIComponent(id)}/consequences`, { signal }) as Promise<
      RecordConsequences>;
  },

  /**
   * Deletes it, and tidies what pointed at it, in one go. `pictures` deletes
   * its pictures too; `tidy` asks for the records that mention it by name to
   * be rewritten, as proposals on each.
   */
  async deleteRecord(
    kind: RecordKind, id: string, choices: { pictures?: boolean; tidy?: boolean } = {},
    signal?: AbortSignal,
  ): Promise<{ name: string; picturesDeleted: number; tidied: string[] }> {
    const query = new URLSearchParams();
    if (choices.pictures) query.set('pictures', '1');
    if (choices.tidy) query.set('tidy', '1');
    const suffix = query.toString() ? `?${query}` : '';
    return request('DELETE', `/records/${kind}/${encodeURIComponent(id)}${suffix}`, { signal }) as Promise<
      { name: string; picturesDeleted: number; tidied: string[] }>;
  },

  async getWorkDraft(draftId: string, signal?: AbortSignal): Promise<WorkDraft & { workId: string; content: string }> {
    return request('GET', `/derivatives/drafts/${encodeURIComponent(draftId)}`, { signal }) as Promise<
      WorkDraft & { workId: string; content: string }>;
  },

  /** The draft becomes the prose; what it replaces is kept as a draft. */
  async restoreWorkDraft(draftId: string, signal?: AbortSignal) {
    return request('POST', `/derivatives/drafts/${encodeURIComponent(draftId)}/restore`, { signal });
  },

  async deleteWorkDraft(draftId: string, signal?: AbortSignal) {
    return request('DELETE', `/derivatives/drafts/${encodeURIComponent(draftId)}`, { signal });
  },

  /** The drafts named, or every draft the work has when none are. */
  async deleteWorkDrafts(workId: string, ids?: string[], signal?: AbortSignal): Promise<{ deleted: number }> {
    return request<{ deleted: number }>('DELETE', `/derivatives/surface/${encodeURIComponent(workId)}/drafts`, {
      signal, body: ids ? { ids } : {},
    }) as Promise<{ deleted: number }>;
  },

  /**
   * A work that stands alone. Its parts are made from inside it -- or, for an
   * adaptation, from the parts of the work it adapts, one for each.
   */
  async createWork(
    projectId: string,
    spec: string | {
      title: string; type?: string; audience?: string; adaptedFromId?: string | null; adaptation?: string;
      /** What it is, in the author's own words, kept as its description from the start. */
      description?: string;
    },
    signal?: AbortSignal,
  ): Promise<{ id: string; partsMade?: number }> {
    const s = typeof spec === 'string' ? { title: spec } : spec;
    return request<{ id: string; partsMade?: number }>('POST', '/derivatives', {
      signal,
      body: {
        projectId,
        type: s.type ?? 'story',
        title: s.title,
        ...(s.description?.trim() ? { description: s.description.trim() } : {}),
        audience: s.audience ?? '',
        adaptedFromId: s.adaptedFromId ?? null,
        metadata: s.adaptation?.trim() ? { adaptation: s.adaptation.trim() } : {},
      },
    });
  },

  /**
   * The pages of a part, and the panels on them. Read the first time from the
   * script the agent wrote; from then on the records are the work.
   */
  async listWorkPages(workId: string, signal?: AbortSignal): Promise<{ pages: WorkPage[] }> {
    return request<{ pages: WorkPage[] }>(
      'GET', `/derivatives/surface/${encodeURIComponent(workId)}/pages`, { signal },
    );
  },

  async addWorkPage(
    workId: string, note = '', afterParagraph?: number | null, signal?: AbortSignal,
  ): Promise<{ id: string; pageNumber: number }> {
    return request('POST', `/derivatives/surface/${encodeURIComponent(workId)}/pages`, {
      signal, body: afterParagraph === undefined ? { note } : { note, afterParagraph },
    });
  },

  async updateWorkPage(pageId: string, patch: { note?: string; pageNumber?: number; design?: PageDesign; afterParagraph?: number | null }, signal?: AbortSignal) {
    return request('PATCH', `/derivatives/pages/${encodeURIComponent(pageId)}`, { signal, body: patch });
  },

  /** The work's pages in a new order, every one named; they are renumbered to match. */
  async reorderWorkPages(workId: string, ids: string[], signal?: AbortSignal): Promise<void> {
    await request('PUT', `/derivatives/surface/${encodeURIComponent(workId)}/pages/order`, { signal, body: { ids } });
  },

  async deleteWorkPage(pageId: string, signal?: AbortSignal) {
    return request('DELETE', `/derivatives/pages/${encodeURIComponent(pageId)}`, { signal });
  },

  async addWorkPanel(
    pageId: string, panel: Partial<WorkPanel> = {}, signal?: AbortSignal,
  ): Promise<{ id: string; panelNumber: number }> {
    return request('POST', `/derivatives/pages/${encodeURIComponent(pageId)}/panels`, { signal, body: panel });
  },

  async updateWorkPanel(panelId: string, patch: Partial<WorkPanel>, signal?: AbortSignal) {
    return request('PATCH', `/derivatives/panels/${encodeURIComponent(panelId)}`, { signal, body: patch });
  },

  /** Whether the server can render a PDF of the print view. */
  async pdfAvailable(signal?: AbortSignal): Promise<{ available: boolean }> {
    return request<{ available: boolean }>('GET', '/derivatives/pdf', { signal });
  },

  async deleteWorkPanel(panelId: string, signal?: AbortSignal) {
    return request('DELETE', `/derivatives/panels/${encodeURIComponent(panelId)}`, { signal });
  },

  /** A part of a work, numbered after the last. */
  async createWorkPart(
    workId: string, title: string, description?: string, actId?: string | null, signal?: AbortSignal,
  ): Promise<{ id: string; partNumber: number }> {
    return request<{ id: string; partNumber: number }>(
      'POST', `/derivatives/surface/${encodeURIComponent(workId)}/parts`,
      { signal, body: { title, description, actId: actId ?? null } },
    );
  },

  /** The work's parts in a new order, every one named; they are renumbered to match. */
  async reorderWorkParts(workId: string, ids: string[], signal?: AbortSignal): Promise<void> {
    await request('PUT', `/derivatives/surface/${encodeURIComponent(workId)}/parts/order`, { signal, body: { ids } });
  },

  async askForWorkCanon(
    projectId: string, workId: string, fields: string[], brief?: string,
    { revise = false, passage, signal }: {
      revise?: boolean;
      /** The passage a fix asked for in the reader is about, kept with the request so the proposal can say. */
      passage?: { paragraph: number; excerpt: string };
      signal?: AbortSignal;
    } = {},
  ): Promise<CanonRequest> {
    return request<CanonRequest>('POST', '/generated-drafts', {
      signal,
      body: {
        projectId,
        artifactType: WORK_CANON_REQUEST,
        payload: { workId, fields, brief, ...(revise ? { revise: true } : {}), ...(passage ? { passage } : {}) },
      },
    }) as Promise<CanonRequest>;
  },

  /**
   * Ask what is drawn on one page: its panels, in order. Nothing is created
   * by asking; the panels arrive as a proposal to accept or refuse.
   */
  async askForWorkPanels(
    projectId: string, workId: string, pageId: string, brief?: string, signal?: AbortSignal,
  ): Promise<CanonRequest> {
    return request<CanonRequest>('POST', '/generated-drafts', {
      signal,
      body: {
        projectId,
        artifactType: WORK_PANELS_REQUEST,
        payload: { workId, pageId, brief, at: Date.now() },
      },
    }) as Promise<CanonRequest>;
  },

  /**
   * Ask where the pictures fall in this part's prose.
   *
   * Asked of the whole part, not of a page: an illustrated novel is prose that
   * stops for a plate, and where it stops is the question.
   */
  async askForWorkPlates(
    projectId: string, workId: string, brief?: string, signal?: AbortSignal,
  ): Promise<CanonRequest> {
    return request<CanonRequest>('POST', '/generated-drafts', {
      signal,
      body: {
        projectId,
        artifactType: WORK_PLATES_REQUEST,
        payload: { workId, brief, at: Date.now() },
      },
    }) as Promise<CanonRequest>;
  },

  /** Ask for one panel on its own: the page around it is context. */
  async askForPanel(
    projectId: string, workId: string, pageId: string, panelId: string, brief?: string,
    signal?: AbortSignal,
  ): Promise<CanonRequest> {
    return request<CanonRequest>('POST', '/generated-drafts', {
      signal,
      body: {
        projectId,
        artifactType: WORK_PANELS_REQUEST,
        payload: { workId, pageId, panelId, brief, at: Date.now() },
      },
    }) as Promise<CanonRequest>;
  },

  /** Draw one panel, from what the panel says is in the frame. */
  async askForPanelPicture(
    projectId: string, panelId: string, note?: string, signal?: AbortSignal,
  ): Promise<CanonRequest> {
    return request<CanonRequest>('POST', '/generated-drafts', {
      signal,
      body: {
        projectId,
        artifactType: PANEL_IMAGE_REQUEST,
        payload: { panelId, note, at: Date.now() },
      },
    }) as Promise<CanonRequest>;
  },

  async getPanelImagePrompt(projectId: string, panelId: string, signal?: AbortSignal): Promise<PanelImagePrompt> {
    return request('GET', `/derivatives/panels/${encodeURIComponent(panelId)}/image-prompt?projectId=${encodeURIComponent(projectId)}`, { signal, details: true });
  },

  async generatePanelPicture(projectId: string, panelId: string, imagePrompt: PanelImageSettings, sourceId: string, revisionOf?: string): Promise<CanonRequest> {
    return request('POST', '/generated-drafts', { details: true, body: {
      projectId, artifactType: PANEL_IMAGE_REQUEST,
      payload: { panelId, imagePrompt, sourceId, revisionOf, at: Date.now() },
    } });
  },

  /** Keep one drawing as the picture of that panel. */
  async keepPanelPicture(
    projectId: string, panelId: string, url: string, title = '', signal?: AbortSignal,
  ): Promise<KeptImage> {
    return request<KeptImage>('POST', '/media', {
      signal,
      body: {
        projectId, url, kind: 'panel', title, adopt: true,
        subject: { type: 'panel', id: panelId },
      },
    });
  },

  /** What has been asked of a part's pages, answered or not. */
  async listPanelRequests(projectId: string, signal?: AbortSignal): Promise<CanonRequest[]> {
    const rows = await request<CanonRequest[]>(
      'GET', `/generated-drafts?projectId=${encodeURIComponent(projectId)}`, { signal },
    );
    return (rows ?? []).filter((row) => ((row.artifactType === WORK_PANELS_REQUEST
        || row.artifactType === WORK_PLATES_REQUEST) && row.status === 'generated')
      || row.artifactType === PANEL_IMAGE_REQUEST);
  },

  /** Ask what a work is made of. Nothing is created by asking. */
  async askForWorkParts(
    projectId: string, workId: string, brief?: string, signal?: AbortSignal,
  ): Promise<CanonRequest> {
    return request<CanonRequest>('POST', '/generated-drafts', {
      signal,
      body: {
        projectId, artifactType: WORK_PARTS_REQUEST, payload: { workId, brief, at: Date.now() },
      },
    }) as Promise<CanonRequest>;
  },

  /**
   * Everything asked of the works, answered or not.
   *
   * The open requests alone cannot say that one failed: a failure is refused
   * with its reason, and a refused request is not open. Reading them together
   * lets a part say "the last ask came to nothing, and why" instead of the ask
   * simply vanishing.
   */
  async listWorkDrafts(projectId: string, signal?: AbortSignal): Promise<CanonRequest[]> {
    const rows = await request<CanonRequest[]>(
      'GET', `/generated-drafts?projectId=${encodeURIComponent(projectId)}`, { signal },
    );
    return (rows ?? []).filter(
      (row) => row.artifactType === WORK_CANON_REQUEST || row.artifactType === WORK_PARTS_REQUEST,
    );
  },

  async listWorkRequests(projectId: string, signal?: AbortSignal): Promise<CanonRequest[]> {
    const rows = await request<CanonRequest[]>(
      'GET', `/generated-drafts?projectId=${encodeURIComponent(projectId)}&status=generated`, { signal },
    );
    return (rows ?? []).filter(
      (row) => row.artifactType === WORK_CANON_REQUEST || row.artifactType === WORK_PARTS_REQUEST,
    );
  },

  /** Every place, with what to open first and why. */
  async listPlaces(projectId: string, signal?: AbortSignal): Promise<PlacesIndex> {
    return request<PlacesIndex>(
      'GET', `/maps/places?projectId=${encodeURIComponent(projectId)}`, { signal },
    );
  },

  /**
   * The universe as a subject you can draw and pin on.
   *
   * Answers the same shape a place does, so the surface reading it does not
   * need to know whether it is looking at a station or at everything.
   */
  async getUniversePlace(projectId: string, signal?: AbortSignal): Promise<PlaceGeography> {
    return request<PlaceGeography>(
      'GET', `/maps/universe/${encodeURIComponent(projectId)}`, { signal },
    );
  },

  async keepUniverseMap(
    projectId: string,
    body: { url: string; purpose?: string; title?: string; primary?: boolean; workId?: string | null },
    signal?: AbortSignal,
  ): Promise<{ map: PlaceMap; stored: boolean; storage: string }> {
    return request('POST', `/maps/universe/${encodeURIComponent(projectId)}/keep`, { signal, body });
  },

  async keepUniversePicture(
    projectId: string, url: string, title: string, signal?: AbortSignal,
  ): Promise<KeptImage> {
    return request<KeptImage>('POST', '/media', {
      signal,
      body: {
        projectId, url, kind: 'reference', title, adopt: true,
        subject: { type: 'universe', id: projectId },
      },
    });
  },

  /** Ask for a picture or a map of the universe rather than of a place. */
  async askForUniverseDrawing(
    projectId: string, what: 'picture' | 'map', note?: string,
    { plain = false, signal }: { plain?: boolean; signal?: AbortSignal } = {},
  ): Promise<CanonRequest> {
    return request<CanonRequest>('POST', '/generated-drafts', {
      signal,
      body: {
        projectId,
        artifactType: what === 'map' ? MAP_REQUEST : PLACE_IMAGE_REQUEST,
        payload: { universe: true, note, ...(plain ? { plain: true } : {}), at: Date.now() },
      },
    }) as Promise<CanonRequest>;
  },

  /** One place: its record, its drawings and their pins, its pictures. */
  async getPlace(locationId: string, signal?: AbortSignal): Promise<PlaceGeography> {
    return request<PlaceGeography>(
      'GET', `/maps/place/${encodeURIComponent(locationId)}`, { signal },
    );
  },

  /** Ask for a map of somewhere. What comes back is candidates, never canon. */
  async askForMap(
    projectId: string, locationId: string, note?: string,
    { plain = false, signal }: { plain?: boolean; signal?: AbortSignal } = {},
  ): Promise<CanonRequest> {
    return request<CanonRequest>('POST', '/generated-drafts', {
      signal,
      body: {
        projectId,
        artifactType: MAP_REQUEST,
        // A seed, so asking twice draws twice rather than the fingerprint
        // refusing the second as already asked.
        payload: { locationId, note, ...(plain ? { plain: true } : {}), at: Date.now() },
      },
    }) as Promise<CanonRequest>;
  },

  async listMapRequests(projectId: string, signal?: AbortSignal): Promise<CanonRequest[]> {
    const rows = await request<CanonRequest[]>(
      'GET', `/generated-drafts?projectId=${encodeURIComponent(projectId)}&status=generated`, { signal },
    );
    return (rows ?? []).filter((row) => row.artifactType === MAP_REQUEST);
  },

  /**
   * Keep one candidate as another map of this place.
   *
   * The bytes are copied onto storage first, the way an accepted portrait is:
   * the URL a candidate arrives with points into the render machine's output
   * folder, which gets cleared, so keeping the URL alone keeps nothing.
   */
  async keepMap(
    locationId: string,
    body: { url: string; purpose?: string; title?: string; primary?: boolean; workId?: string | null },
    signal?: AbortSignal,
  ): Promise<{ map: PlaceMap; stored: boolean; storage: string }> {
    return request('POST', `/maps/place/${encodeURIComponent(locationId)}/keep`, { signal, body });
  },

  async updateMap(
    mapId: string, patch: { purpose?: string; title?: string; primary?: boolean }, signal?: AbortSignal,
  ): Promise<PlaceMap> {
    return request<PlaceMap>('PATCH', `/maps/${encodeURIComponent(mapId)}`, { signal, body: patch });
  },

  /**
   * This drawing is a picture of the place, not a plan of it.
   *
   * The picture survives as reference art; only its job changes. Its pins go,
   * because a pin is a position on a plan.
   */
  async notAMap(
    mapId: string, signal?: AbortSignal,
  ): Promise<{ pinsRemoved: number; detail: string }> {
    return request('POST', `/maps/${encodeURIComponent(mapId)}/not-a-map`, { signal });
  },

  async removeMap(mapId: string, signal?: AbortSignal) {
    return request('DELETE', `/maps/${encodeURIComponent(mapId)}`, { signal });
  },

  /** Put a pin down or move one. Position is a fraction of the image. */
  async placePin(
    mapId: string, locationId: string,
    at: { x: number; y: number; status?: 'proposed' | 'placed' },
    signal?: AbortSignal,
  ): Promise<MapPin> {
    return request<MapPin>(
      'PUT', `/maps/${encodeURIComponent(mapId)}/pins/${encodeURIComponent(locationId)}`,
      { signal, body: at },
    );
  },

  async removePin(mapId: string, locationId: string, signal?: AbortSignal) {
    return request(
      'DELETE', `/maps/${encodeURIComponent(mapId)}/pins/${encodeURIComponent(locationId)}`, { signal },
    );
  },

  /** A new place, born into the universe with its own record. */
  async createPlace(
    projectId: string, body: { name: string; description?: string; parentId?: string | null },
    signal?: AbortSignal,
  ): Promise<CanonRow> {
    return request<CanonRow>('POST', '/locations', { signal, body: { projectId, ...body } });
  },

  /**
   * Ask what belongs at a point on a map.
   *
   * Nothing is created by asking. What comes back is a name and a description
   * to accept or refuse, and accepting is what makes the place.
   */
  async askForPlace(
    projectId: string, parentId: string, mapId: string, at: { x: number; y: number },
    note?: string, signal?: AbortSignal,
  ): Promise<CanonRequest> {
    return request<CanonRequest>('POST', '/generated-drafts', {
      signal,
      body: {
        projectId,
        artifactType: PLACE_REQUEST,
        // The map travels with the request so an accepted proposal can be
        // pinned where it was asked for, rather than at the top-left of
        // whichever drawing happens to be open when the answer lands.
        payload: { parentId, mapId, at, note: note ?? '', seed: Date.now() },
      },
    }) as Promise<CanonRequest>;
  },

  async listPlaceRequests(projectId: string, signal?: AbortSignal): Promise<CanonRequest[]> {
    const rows = await request<CanonRequest[]>(
      'GET', `/generated-drafts?projectId=${encodeURIComponent(projectId)}&status=generated`, { signal },
    );
    return (rows ?? []).filter((row) => row.artifactType === PLACE_REQUEST);
  },

  async updatePlace(
    locationId: string, patch: Record<string, unknown>, signal?: AbortSignal,
  ): Promise<CanonRow> {
    return request<CanonRow>(
      'PATCH', `/locations/${encodeURIComponent(locationId)}`, { signal, body: patch },
    );
  },

  /** The universe's new view (docs/story-shaping-plan.md): the tree the left navigation shows. */
  async getUniverseTree(universeId: string, signal?: AbortSignal): Promise<UniverseTree> {
    return request<UniverseTree>('GET', `/universe-view/${encodeURIComponent(universeId)}/tree`, { signal });
  },

  /** One thing in view, as it is recorded. */
  async getViewItem(universeId: string, kind: string, itemId: string, signal?: AbortSignal): Promise<ViewItem> {
    return request<ViewItem>('GET', `/universe-view/${encodeURIComponent(universeId)}/item/${encodeURIComponent(kind)}/${encodeURIComponent(itemId)}`, { signal });
  },

  /**
   * Talk about what is in view; pictures in view are shown to the agent. The
   * answer comes as a stream, so `onStage` hears where it has got to (and
   * that the server is still waiting on the agent) before it arrives.
   */
  async viewConverse(
    universeId: string,
    body: { inView: { kind: string; id: string } | null; thread: Array<{ role: 'author' | 'agent'; text: string; about?: string }>; message: string },
    { signal, onStage }: { signal?: AbortSignal; onStage?: (stage: ViewStage) => void } = {},
  ): Promise<ViewAnswer> {
    const response = await fetch(`${API_BASE}/universe-view/${encodeURIComponent(universeId)}/converse`, {
      method: 'POST',
      signal,
      headers: { Accept: 'text/event-stream', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(typeof error.error === 'string' ? error.error : `The conversation could not be reached (${response.status}).`);
    }
    return readStages<ViewAnswer>(response, onStage);
  },

  /** A story zoomed out, as kept: its movement (or none yet), and whether its chapters have changed since. */
  async getMovement(universeId: string, storyId: string, signal?: AbortSignal): Promise<StoryMovement> {
    return request<StoryMovement>('GET', `/universe-view/${encodeURIComponent(universeId)}/movement/${encodeURIComponent(storyId)}`, { signal });
  },

  /** Has the agent draw a story's movement from its chapters (kept with the story); `onStage` hears where it has got to. */
  async drawMovement(universeId: string, storyId: string, { signal, onStage }: { signal?: AbortSignal; onStage?: (stage: ViewStage) => void } = {}): Promise<StoryMovement> {
    const response = await fetch(`${API_BASE}/universe-view/${encodeURIComponent(universeId)}/movement/${encodeURIComponent(storyId)}`, {
      method: 'POST',
      signal,
      headers: { Accept: 'text/event-stream', 'Content-Type': 'application/json' },
      body: '{}',
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(typeof error.error === 'string' ? error.error : `It could not be drawn (${response.status}).`);
    }
    return readStages<StoryMovement>(response, onStage);
  },

  /** Sets the structure a story follows (three-act, the hero's journey...), or none; the story comes back as kept. */
  async setStructure(universeId: string, storyId: string, key: string | null): Promise<StoryMovement> {
    return request<StoryMovement>('PUT', `/universe-view/${encodeURIComponent(universeId)}/structure/${encodeURIComponent(storyId)}`, { body: { key } });
  },

  /** Places a beat of the story's structure on a chapter by hand, or says no chapter carries it yet. */
  async placeBeat(universeId: string, storyId: string, beat: string, chapterId: string | null): Promise<StoryMovement> {
    return request<StoryMovement>('PUT', `/universe-view/${encodeURIComponent(universeId)}/structure/${encodeURIComponent(storyId)}/beats/${encodeURIComponent(beat)}`, { body: { chapterId } });
  },

  /** Has the agent find which chapter carries each beat the author has not placed; `onStage` hears where it has got to. */
  async placeBeats(universeId: string, storyId: string, { signal, onStage }: { signal?: AbortSignal; onStage?: (stage: ViewStage) => void } = {}): Promise<StoryMovement> {
    const response = await fetch(`${API_BASE}/universe-view/${encodeURIComponent(universeId)}/structure/${encodeURIComponent(storyId)}/place`, {
      method: 'POST',
      signal,
      headers: { Accept: 'text/event-stream', 'Content-Type': 'application/json' },
      body: '{}',
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(typeof error.error === 'string' ? error.error : `Its beats could not be placed (${response.status}).`);
    }
    return readStages<StoryMovement>(response, onStage);
  },

  /** Says how many chapters a story is planned to have (never fewer than it has), or null for no planned length. */
  async setPlannedLength(universeId: string, storyId: string, chapters: number | null): Promise<StoryMovement> {
    return request<StoryMovement>('PUT', `/universe-view/${encodeURIComponent(universeId)}/length/${encodeURIComponent(storyId)}`, { body: { chapters } });
  },

  /** Sets the plan a story follows: one of the universe's by id, 'new' for one of its own, or null for none. */
  async setPlan(universeId: string, storyId: string, arcId: string | null): Promise<{ arcId: string | null }> {
    return request<{ arcId: string | null }>('PUT', `/universe-view/${encodeURIComponent(universeId)}/plan/${encodeURIComponent(storyId)}`, { body: { arcId } });
  },

  /** Adds an act to the plan a story follows, after its last. */
  async addPlanAct(universeId: string, storyId: string, title = ''): Promise<{ id: string; number: number }> {
    return request<{ id: string; number: number }>('POST', `/universe-view/${encodeURIComponent(universeId)}/plan/${encodeURIComponent(storyId)}/acts`, { body: { title } });
  },

  /** Removes an act of the plan a story follows, while nothing is written of it and no chapter is placed in it. */
  async removePlanAct(universeId: string, storyId: string, actId: string): Promise<{ removed: boolean }> {
    return request<{ removed: boolean }>('DELETE', `/universe-view/${encodeURIComponent(universeId)}/plan/${encodeURIComponent(storyId)}/acts/${encodeURIComponent(actId)}`);
  },

  /** Says which chapter of the story a part of a telling retells, or null for no one chapter. */
  async setChapterRetells(universeId: string, partId: string, chapterId: string | null): Promise<{ chapterId: string | null }> {
    return request<{ chapterId: string | null }>('PUT', `/universe-view/${encodeURIComponent(universeId)}/chapter/${encodeURIComponent(partId)}/retells`, { body: { chapterId } });
  },

  /** Places a chapter in an act of its story's plan, or in none. */
  async setChapterAct(universeId: string, chapterId: string, actId: string | null): Promise<{ actId: string | null }> {
    return request<{ actId: string | null }>('PUT', `/universe-view/${encodeURIComponent(universeId)}/chapter/${encodeURIComponent(chapterId)}/act`, { body: { actId } });
  },

  /**
   * The universe's pictures for Inspiration, each with whether it has depth, and whether depth can be given here:
   * by the author's ChatGPT, through Codex, whatever agent answers ('chatgpt'), not yet (`depthNote` says why), or
   * not at all.
   */
  async getInspiration(universeId: string, signal?: AbortSignal): Promise<InspirationList> {
    return request<InspirationList>('GET', `/universe-view/${encodeURIComponent(universeId)}/inspiration`, { signal });
  },

  /** Stops giving a picture depth; the run that is giving it depth then ends, saying what it kept. */
  async stopLayers(universeId: string, pictureId: string): Promise<void> {
    await fetch(`${API_BASE}/universe-view/${encodeURIComponent(universeId)}/inspiration/${encodeURIComponent(pictureId)}/layers/stop`, {
      method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: '{}',
    });
  },

  /** A picture, the outline of what is near in it, or its far scene, from this server, so the browser can read their pixels. */
  inspirationFile(universeId: string, pictureId: string, which: 'picture' | 'outline' | 'far'): string {
    return `${API_BASE}/universe-view/${encodeURIComponent(universeId)}/inspiration/${encodeURIComponent(pictureId)}/${which}`;
  },

  /** Gives a picture depth: its outline and far scene, drawn by the author's ChatGPT; `onStage` hears where it has got to. */
  async makeLayers(universeId: string, pictureId: string, { signal, onStage }: { signal?: AbortSignal; onStage?: (stage: ViewStage) => void } = {}): Promise<{ pictureId: string; layered: boolean; madeAt: string }> {
    const response = await fetch(`${API_BASE}/universe-view/${encodeURIComponent(universeId)}/inspiration/${encodeURIComponent(pictureId)}/layers`, {
      method: 'POST',
      signal,
      headers: { Accept: 'text/event-stream', 'Content-Type': 'application/json' },
      body: '{}',
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(typeof error.error === 'string' ? error.error : `Its layers could not be made (${response.status}).`);
    }
    return readStages<{ pictureId: string; layered: boolean; madeAt: string }>(response, onStage);
  },

  /** Keeps the changes the author ticked, all or none; the result names what can undo it. */
  async viewKeep(universeId: string, changes: ViewChange[], about: ViewRef | null): Promise<{ kept: { id: string; count: number; at: string } }> {
    const response = await fetch(`${API_BASE}/universe-view/${encodeURIComponent(universeId)}/keep`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ changes, about }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new KeepRefused(typeof body.error === 'string' ? body.error : `Nothing was kept (${response.status}).`, Array.isArray(body.refused) ? body.refused : []);
    }
    return body;
  },

  /** Undoes a keep; a field changed again since is left as it is, and named. */
  async viewUndoKeep(universeId: string, keptId: string): Promise<{ undone: number; leftAsIs: string[]; already?: boolean }> {
    return request('POST', `/universe-view/${encodeURIComponent(universeId)}/keep/${encodeURIComponent(keptId)}/undo`, { body: {}, details: true });
  },
};


const SEARCHABLE_GROUPS: Partial<Record<keyof EncyclopediaCatalog, EditorialEntityType>> = {
  characters: 'character',
  locations: 'location',
  factions: 'faction',
  timelineEvents: 'timeline_event',
  bestiary: 'bestiary',
  technologies: 'technology',
  signals: 'mystery_signal',
};

export default editorialApi;

export interface TreeNode {
  id: string; name: string; detail?: string | null; children?: TreeNode[];
  /** A character recorded as a principal. */
  main?: boolean;
  /** The shelf a technology sits on in the list: vehicle, medicine, weapon, or none. */
  category?: string;
}
export interface TreeGroup {
  kind: string; label: string; items: TreeNode[];
  /** How many it holds; null for a part that is a page and lists nothing (Politics). */
  count: number | null;
  /** The section of the list it sits under: the universe's own parts, or Culture. */
  section?: 'universe' | 'culture';
  /** The kind of page its row opens on, when it has one that is not drawn from its own list (Religions, Politics). */
  opensOn?: string;
}
export interface TreeStory {
  /** Where it stands: chapters with prose, open questions, decisions, its seed and premise, when last touched. */
  written?: number; openQuestions?: number; decisions?: number; seed?: string; premise?: string; touched?: string | null;
  id: string; title: string; type: string;
  chapters: Array<{ id: string; title: string; number: number | null }>;
  tellings: Array<{ id: string; title: string; type: string }>;
}
export interface UniverseTree {
  /** The universe's own map, where Places opens; null when it has none. */
  universeMap?: { id: string } | null;
  universe: { id: string; title: string };
  universes: Array<{ id: string; title: string }>;
  stories: TreeStory[];
  groups: TreeGroup[];
}
export interface ViewRef { kind: string; id: string; name: string }
/** A picture of the universe for Inspiration: `layered` once it has been given depth. */
export interface InspirationPicture { id: string; title: string; kind: string; url: string; width: number | null; height: number | null; layered: boolean; subject?: string | null }
export type InspirationDepth = 'chatgpt' | 'needs-chatgpt' | null;
/** A picture being given depth now, on the server: it carries on when the page that began it goes. */
export interface InspirationGiving { pictureId: string; started: number; stage: string }
/** How the last run for a picture ended, when it did not end with depth (kept on the server for half an hour). */
export interface InspirationEnded { pictureId: string; at: number; stopped: boolean; outlineKept: boolean; error: string; said: string | null; by?: 'chatgpt' | 'contesora' }
export interface InspirationList {
  pictures: InspirationPicture[]; depth: InspirationDepth; depthNote: string | null; giving: InspirationGiving[];
  ended?: InspirationEnded[];
  /** Pictures whose outline is kept, so giving them depth asks ChatGPT for one picture, not two. */
  kept?: string[];
}
export interface ViewPicture { id: string; url: string; title: string; caption?: string | null; width?: number | null; height?: number | null }
/** A place marked on a map: where it sits as fractions of the picture, and whether there is more to step down into. */
export interface ViewPin {
  id: string; name: string; detail?: string | null; summary?: string; x: number; y: number;
  /** Nobody chose this spot: it was suggested, and is drawn hollow until someone does. */
  guessed: boolean;
  /** How many places are inside it, and whether it has a map of its own. */
  inside: number; hasMap: boolean;
}
/** An event on a drawn timeline: the years it runs over (an event that holds others runs over theirs), and how many it holds. */
export interface ViewMoment {
  id: string; name: string; date: string; year: number | null; from: number | null; to: number | null; inside: number; summary?: string;
}
/** The timeline at one level, in the order things happened, with the events that have no year set apart. */
export interface ViewTimeline {
  events: ViewMoment[]; undated: ViewMoment[]; total: number;
  /** How many events lie inside the ones at this level, at any depth. */
  more?: number;
  /** The years holding several events with nothing recorded of their order (those are shown by name). */
  unordered?: number[];
}
/**
 * Someone in the cast: whether they are a main character, and the years the canon gives them. `open` is a life the
 * canon says has no end, which is not an end nobody has written down. A main character carries a picture when one is recorded.
 */
export interface ViewCastMember {
  id: string; name: string; detail?: string; main: boolean; from: number | null; to: number | null; open: boolean;
  picture?: { url: string; width?: number | null; height?: number | null } | null;
}
/** The cast, for the page Characters opens on: the main characters, everyone by house, those of no house, and the years they span. */
export interface ViewCast {
  main: ViewCastMember[];
  houses: Array<{ id: string; name: string; members: ViewCastMember[] }>;
  apart: ViewCastMember[];
  total: number;
  years: { from: number; to: number } | null;
}
/**
 * Belief, for the page Religions opens on: the faiths recorded as records of their own, and what each society
 * believes (its creed), which is where belief has been written since the faiths' own screen was retired.
 */
/** Whoever stands at the first end of a tie set on a record (who follows a faith, who rules a place), with the tie to take back. */
export interface ViewHolder { tieId: string; kind: string; id: string; name: string }
export interface ViewBelief {
  faiths: Array<{ id: string; name: string; teaches: string[]; worships: string[]; held?: ViewHolder[] }>;
  societies: Array<{ id: string; name: string; believes: string }>;
}
/** One standing tie, read from its first end: "the Guild, in cold war with, the Cartel". */
export interface ViewStanding { id: string; a: ViewRef; b: ViewRef; type: string; reads: string; notes: string }
/** Politics, for the page Politics opens on, from what is recorded: how the powers stand, to each other and to people. */
export interface ViewPolitics {
  system: { type: string; description: string } | null;
  between: ViewStanding[];
  withOthers: ViewStanding[];
  /** Every place with a ruler or a contender recorded. */
  ruled?: Array<{ id: string; name: string; rules: ViewHolder[]; contests: ViewHolder[] }>;
  places: Array<{ id: string; name: string; notes: string }>;
}
/** One map of a place, or of the universe itself: its picture, what it is for, its pins, and what is inside but not drawn on it. */
export interface ViewMap {
  id: string; pictureId: string; title: string; purpose: string; opensFirst: boolean;
  url: string; width: number | null; height: number | null;
  pins: ViewPin[];
  off: Array<{ id: string; name: string; detail?: string | null }>;
}
export interface ViewItem {
  kind: string; id: string; name: string; detail?: string | null;
  /** Others with the same first name, in brief (a character's). */
  namesakes?: Array<{ kind: string; id: string; name: string; detail?: string | null; summary?: string }>;
  written?: Array<{ label: string; value: string }>;
  pictures?: ViewPicture[];
  ties?: Array<{ type: string; outward: boolean; notes: string; other: ViewRef }>;
  mentionedIn?: Array<{ id: string; title: string; chapters: number }>;
  parent?: { id: string; name: string } | null;
  inside?: Array<{ id: string; name: string; detail?: string | null }>;
  /** The timeline drawn for it: the whole of it (the Timeline part), or the events inside an event; null when there is nothing to draw. */
  timeline?: ViewTimeline | null;
  /** The cast, when Characters as a whole is in view. */
  cast?: ViewCast;
  /** Belief, when Religions as a whole is in view; politics, when Politics is. */
  belief?: ViewBelief;
  politics?: ViewPolitics;
  /** Where a creature is found: the places it is recorded at, each with what it does there when that is written. */
  found?: Array<{ rangeId: string; id: string; name: string; notes?: string }>;
  /** The creatures found at a place or anywhere inside it, each with the places it is recorded at, nearest first. */
  creatures?: Array<{ id: string; name: string; detail?: string | null; at: Array<{ rangeId: string; id: string; name: string; notes?: string }> }>;
  /** The shelf a technology sits on in the list: vehicle, medicine, weapon, or none. */
  category?: string;
  /** Who holds a faith: the societies, places and people recorded as following it. */
  held?: ViewHolder[];
  /** Who rules a place, and who contests it. */
  rule?: { rules: ViewHolder[]; contests: ViewHolder[] };
  /** Who belongs to it: the people a chapter or a story names, the people at a place, the people in an event. */
  people?: Array<{ id: string; name: string; detail?: string | null }>;
  /** A place's maps (a map in view carries itself here), the places it is inside, outermost first, and the universe's own map above them. */
  maps?: ViewMap[];
  path?: Array<{ id: string; name: string }>;
  universeMap?: { id: string } | null;
  events?: Array<{ id: string; name: string; detail?: string | null }>;
  place?: { id: string; name: string } | null;
  picture?: { url: string; width?: number | null; height?: number | null };
  caption?: string;
  subject?: ViewRef | null;
  seed?: string; premise?: string; decisions?: string[];
  openQuestions?: Array<{ text: string; raised?: string }>;
  startedFrom?: Array<{ kind: string; id: string; name: string }>;
  chapters?: Array<{ id: string; number: number | null; title: string; description: string; proseLength: number }>;
  tellings?: Array<{ id: string; title: string; type: string }>;
  summary?: string; prose?: string;
  story?: { id: string; name: string };
  /** A chapter's place in its story: which chapter it is, of how many. */
  position?: { number: number; of: number } | null;
  /** The structure a story follows (or the story a chapter in view belongs to), with where its beats land. */
  structure?: StoryStructure | null;
  /** How many chapters a story is planned to have, when the author has said. */
  planned?: number | null;
  /** A story's own plan (or the plan of the story a chapter in view belongs to); null when it follows none. */
  plan?: StoryPlan | null;
  /** The plans there are in the universe for a story to follow, each with the works told from it. */
  plans?: Array<{ id: string; title: string; followedBy?: string[] }>;
  /** A chapter of a telling: the story the telling retells, and the chapter of it this part retells. */
  tellingOf?: { id: string; name: string } | null;
  retells?: { id: string; number: number; title: string } | null;
  /** The act of the plan a chapter in view is placed in. */
  actId?: string | null;
  /** Every work in the universe, when the Stories page is in view. */
  works?: ViewWork[];
  /** A story's form by name ("Graphic novel"), its word for its parts ("chapters"), and what it is as a telling. */
  form?: string;
  partsWord?: string;
  telling?: StoryTelling | null;
  act?: string | null;
  previous?: { id: string; title: string } | null;
  next?: { id: string; title: string } | null;
}
export interface ViewAnswer {
  written: string;
  sources: ViewRef[];
  new: string;
  options: Array<{ label: string; text: string }>;
  ask: string;
  /** The message the author is most likely to send next, offered in the box for Tab to take. */
  next?: string;
  /** The one record the answer is about ("where did Mara live?"), opened beside it, with a way to go there. */
  open?: ViewRef | null;
  /** The edits the answer would make, each as it stands against the records, for the author to keep. */
  changes?: ViewChange[];
}
/** One field of one record, rewritten whole: what it would read, and what it reads now. */
export interface ViewFieldChange {
  kind: string; id: string; name: string; field: string; label: string; value: string;
  before?: string; protected?: boolean;
  /** The field changed after this answer was written (kept from another answer, or edited): ask again. */
  stale?: boolean;
  /**
   * Two changes that are not a record's field are shaped like one, so they are shown, kept and undone the same
   * way: a beat of a story's structure put on a chapter (kind 'beat', its "field" the chapter), and an act added
   * to a story's plan (kind 'newact'). Each carries what the conversation asked for, sent back as it came.
   */
  placing?: { story: string; beat: string; chapter: number; how: string };
  adding?: { story: string; title: string; summary: string; beats: string[] };
}
/** A tie to add between two characters or societies. */
export interface ViewTieChange {
  kind: 'tie'; from: ViewRef; to: ViewRef; type: string; words: string; note?: string; already?: boolean;
}
export type ViewChange = ViewFieldChange | ViewTieChange;
export const isTieChange = (c: ViewChange): c is ViewTieChange => c.kind === 'tie';
/** One change's identity: the field it rewrites, or the tie it adds, as the server names it too. */
export const changeKey = (c: ViewChange) => (isTieChange(c)
  ? `tie:${c.from.kind}:${c.from.id}:${c.type}:${c.to.kind}:${c.to.id}` : `${c.kind}:${c.id}:${c.field}`);
/** A keep the server refused, naming the changes it refused (by changeKey). */
export class KeepRefused extends Error {
  refused: string[];
  constructor(message: string, refused: string[]) { super(message); this.name = 'KeepRefused'; this.refused = refused; }
}
/** Where an answer has got to, as the server says it: reading, asking the agent, still waiting on it. */
export type ViewStage =
  | { stage: 'reading' | 'asking'; text: string }
  | { stage: 'waiting'; seconds: number }
  | { stage: 'answer'; answer: unknown }
  | { stage: 'error'; error: string; stopped?: boolean; outlineKept?: boolean; said?: string | null; by?: 'chatgpt' | 'contesora' };

/** A streamed answer that ended without one: what the server said, and for depth, whether it was stopped and what it kept. */
export class StageError extends Error {
  stopped: boolean;
  outlineKept: boolean;
  said: string | null;
  by: 'chatgpt' | 'contesora';
  constructor(message: string, { stopped = false, outlineKept = false, said = null, by = 'chatgpt' }: { stopped?: boolean; outlineKept?: boolean; said?: string | null; by?: 'chatgpt' | 'contesora' } = {}) {
    super(message);
    this.name = 'StageError';
    this.stopped = stopped;
    this.outlineKept = outlineKept;
    this.said = said;
    this.by = by;
  }
}

/**
 * A streamed answer (text/event-stream): each stage told to `onStage` as it
 * comes, the answer when it arrives; a plain JSON answer is taken as it is.
 */
async function readStages<T>(response: Response, onStage?: (stage: ViewStage) => void): Promise<T> {
  if (!response.body || !(response.headers.get('content-type') ?? '').includes('text/event-stream')) return response.json();
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    for (let at = buffer.indexOf('\n\n'); at >= 0; at = buffer.indexOf('\n\n')) {
      const data = buffer.slice(0, at).split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('');
      buffer = buffer.slice(at + 2);
      if (!data) continue;
      const stage = JSON.parse(data) as ViewStage;
      if (stage.stage === 'answer') return stage.answer as T;
      if (stage.stage === 'error') throw new StageError(stage.error, { stopped: stage.stopped, outlineKept: stage.outlineKept, said: stage.said, by: stage.by });
      onStage?.(stage);
    }
  }
  throw new Error('The answer stopped before it arrived. Ask again.');
}

/** How a story moves across its chapters (server/storyMovement.js). */
export interface Movement {
  question: string;
  threads: Array<{ name: string; character: string | null; chapters: number[] }>;
  meetings: Array<{ chapter: number; threads: string[] }>;
  turns: Array<{ chapter: number; thread: string; label: string; note: string }>;
  tension: number[];
  arcs: Array<{ thread: string; believes: string; becomes: string; breaks: { chapter: number; text: string } | null }>;
  themes: Array<{ name: string; thread: string; from: number; to: number }>;
  unshaped: Array<{ after: number; question: string }>;
  flags: Array<{ chapter: number; text: string }>;
}
/**
 * The structure a story follows (server/storyStructures.js): a common pattern such as three-act or the hero's
 * journey, with its parts and, for each beat in order, the chapter of this story that carries it now.
 */
export interface StoryStructure {
  key: string;
  name: string;
  summary: string;
  /** The story whose choice it is, when what is in view is a telling of that story; null for the story itself. */
  of: { id: string; title: string } | null;
  parts: Array<{ key: string; name: string; usually: string }>;
  beats: StoryBeat[];
  placedAt: string | null;
  /** The chapters have changed since the collaborator placed the beats it placed. */
  stale: boolean;
  /** How many chapters the story is planned to have, when the author has said; never fewer than it has. */
  planned: number | null;
}
export interface StoryBeat {
  key: string;
  part: string;
  name: string;
  what: string;
  /** Where in a story it usually falls, in words: "about a quarter of the way in". */
  usually: string;
  /** The chapter that carries it, by the number it has now; null when none does yet. */
  chapter: number | null;
  chapterTitle: string;
  /** How that chapter carries it, in the collaborator's words, when it placed it. */
  how: string;
  /** Who placed it: the author, the collaborator, or nobody yet. */
  by: 'author' | 'agent' | null;
  /** With a planned length: the chapters it usually falls in, of that length. Null when no length is planned. */
  usual: { from: number; to: number } | null;
  /** With a planned length and a chapter: whether that chapter is where it usually falls, earlier or later. */
  timing: 'early' | 'late' | 'usual' | null;
  /** With a planned length and no chapter: whether the chapters where it usually falls are written, being reached, or still to come. */
  due: 'passed' | 'now' | 'ahead' | null;
}
/**
 * A story's plan (server/storyPlan.js): the arc it follows, read as part of the story. What it is underneath,
 * what is kept out of it, and its acts, each with its beats and the chapters of this story placed in it.
 */
export interface StoryPlan {
  id: string;
  title: string;
  brief: string;
  throughline: string;
  keptOut: string[];
  acts: Array<{ id: string; number: number; title: string; span: string; summary: string; beats: string[]; chapters: number[] }>;
  /** Chapters placed in no act of it, by the number each has now. */
  loose: number[];
  /** The other works told from the same plan: a change to it is a change for them too. */
  sharedWith: Array<{ id: string; title: string; type: string }>;
}
/** A work, on the page the Stories heading opens on: its form, how far it is written, what it retells and what retells it. */
export interface ViewWork {
  id: string;
  title: string;
  type: string;
  form: string;
  audience: string;
  parts: number;
  written: number;
  partWord: string;
  partsWord: string;
  brief: string;
  retells: { id: string; title: string } | null;
  tellings: Array<{ id: string; title: string; type: string; form: string }>;
}
/** What a telling is made of, against the story it retells. */
export interface StoryTelling {
  of: { id: string; name: string };
  form: string;
  audience: string;
  /** What the author asked of the telling when it was made, which every part of it is held to. */
  asked: string;
  partWord: string;
  partsWord: string;
  parts: Array<{ id: string; number: number; title: string; written: boolean; retells: { id: string; number: number; title: string } | null }>;
  /** The story's chapters this telling has no part for. */
  leftOut: Array<{ id: string; number: number; title: string }>;
  /** The story's chapters, for saying which one each part retells. */
  chapters: Array<{ id: string; number: number; title: string }>;
}
export interface StoryMovement {
  movement: Movement | null;
  drawnAt: string | null;
  stale: boolean;
  chapters: Array<{ id: string; number: number; title: string }>;
  /** The structure it follows, or null; and the structures there are to choose between. */
  structure: StoryStructure | null;
  structures: Array<{ key: string; name: string; summary: string }>;
  /** How many chapters it is planned to have, when the author has said; never fewer than it has. */
  planned: number | null;
}
