import { createHash, randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { Router } from 'express';
import db from '../db.js';
import { proseParagraphs, readPages } from '../workPages.js';
import { panelImageContext, resolvePanelImageSettings, validatePanelImageSettings } from '../panelImageAgent.js';
import { env } from '../env.js';
import { isDesk, isPublic } from '../profile.js';
import { agentRoute, withRunner } from '../agentRoute.js';
import { onRunnerArrives, runnerOnline } from '../runner.js';
import {
  CANON_REQUEST, agentEnabled, agentModel, buildPrompt, checkAnswer, extractJson, runAgent,
} from '../canonAgent.js';
import { IMAGE_REQUEST, buildImagePrompt, generateWithComfy } from '../imageAgent.js';
import { MAP_REQUEST, MAP_SIZE, buildMapPrompt } from '../mapAgent.js';
import { PLACE_REQUEST, buildPlacePrompt, checkPlace } from '../placeAgent.js';
import { PLACE_IMAGE_REQUEST, PLACE_IMAGE_SIZE, buildPlaceImagePrompt } from '../placeImageAgent.js';
import {
  PLACE_CANON_REQUEST, buildPlaceCanonPrompt, checkPlaceAnswer,
} from '../placeCanonAgent.js';
import {
  EVENT_CANON_REQUEST, EVENT_IMAGE_REQUEST, EVENT_IMAGE_SIZE, EVENT_PARTS_REQUEST,
  buildEventCanonPrompt, buildEventImagePrompt, buildEventPartsPrompt,
  checkEventAnswer, checkEventParts,
} from '../eventAgent.js';
import {
  SOCIETY_CANON_REQUEST, SOCIETY_IMAGE_REQUEST, SOCIETY_IMAGE_SIZE,
  buildSocietyPrompt, buildSocietyImagePrompt, checkSocietyAnswer,
} from '../societyAgent.js';
import {
  CREATURE_CANON_REQUEST, CREATURE_IMAGE_REQUEST, CREATURE_IMAGE_SIZE,
  buildCreaturePrompt, buildCreatureImagePrompt, checkCreatureAnswer,
} from '../creatureAgent.js';
import {
  ARC_CANON_REQUEST, buildArcActPrompt, buildArcPrompt, checkArcAnswer,
} from '../arcAgent.js';
import { parseList } from '../arcActs.js';
import {
  WORK_CANON_REQUEST, WORK_PARTS_REQUEST, WORK_PANELS_REQUEST, WORK_PLATES_REQUEST,
  PANEL_IMAGE_REQUEST,
  buildWorkPrompt, readWorkAnswer, buildWorkPartsPrompt, checkWorkPartsAnswer,
  buildWorkPanelsPrompt, checkWorkPanelsAnswer, buildWorkPlatesPrompt, checkWorkPlatesAnswer,
} from '../workAgent.js';
import {
  TECHNOLOGY_CANON_REQUEST, TECHNOLOGY_IMAGE_REQUEST, TECHNOLOGY_IMAGE_SIZE,
  buildTechnologyPrompt, buildTechnologyImagePrompt, checkTechnologyAnswer,
} from '../technologyAgent.js';
import {
  SURVEY_REQUEST, buildSurveyPrompt, checkSurvey, surveyEnabled,
} from '../surveyAgent.js';
import { promoteDraftToCanon } from '../story-harness/promotion.js';
import { acceptIntoCanon, autonomyOf, mayAcceptUnread, mayAnswer } from '../autonomy.js';
import {
  DIRECTION_FIELDS, DIRECTION_REQUEST, buildDirectionPrompt, checkDirection, directionEnabled,
} from '../directionAgent.js';

const router = Router();
const STATUSES = new Set(['generated', 'accepted', 'rejected']);

/**
 * An agent that could not answer says so, on the request itself.
 *
 * Every handler used to log the failure and return, which left the request
 * `generated` with no proposal: exactly what one still being written looks
 * like. The surface said "composing" for good and polled for an answer that
 * was never coming, and the reason sat in a console nobody reads. Refusing it
 * with the reason ends the wait on every surface at once and keeps the why
 * with the ask, where a surface can show it.
 */
async function giveUp(draft, who, error) {
  const reason = error instanceof Error ? error.message : String(error);
  console.warn(`${who}: ${reason}`);
  try {
    await db.run(`
      UPDATE generated_drafts SET status = 'rejected', payload = ?, updated_at = now()
      WHERE id = ? AND status = 'generated'
    `, JSON.stringify({ ...(draft.payload ?? {}), failed: { reason, at: new Date().toISOString() } }), draft.id);
  } catch (e) {
    console.warn(`${who}: could not record the failure: ${e.message}`);
  }
}

function parseJsonSafe(val, fallback) {
  if (typeof val === 'string') {
    try {
      return JSON.parse(val);
    } catch {
      return fallback;
    }
  }
  return val ?? fallback;
}

function toArtifact(row) {
  // Which server is answering is bookkeeping between servers, not part of the
  // ask: a client that reads a payload back gets the payload it wrote.
  const { answering: _answering, ...payload } = parseJsonSafe(row.payload, {}) ?? {};
  return {
    id: row.id,
    projectId: row.project_id,
    artifactType: row.artifact_type,
    payload,
    status: row.status,
    dashboardProjectId: row.dashboard_project_id,
    dashboardTaskId: row.dashboard_task_id,
    dashboardRunId: row.dashboard_run_id,
    modelProvider: row.model_provider,
    modelName: row.model_name,
    promptFingerprint: row.prompt_fingerprint,
    gateResult: parseJsonSafe(row.gate_result, { ok: true, violations: [] }),
    promotedAt: row.promoted_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Create a draft.
 *
 * The table has held drafts since migration 003 and the routes could read,
 * accept, reject and promote them -- but nothing could make one except the
 * harness, writing straight to the database. So the review queue existed and
 * could only be filled by the local model.
 *
 * This is what lets a person ask for something: a request is a draft with a
 * payload saying what is wanted and nothing yet proposed, and the answer fills
 * the same row in. One artifact, two halves, so a request and its answer
 * cannot drift apart or be reviewed separately.
 */
/**
 * Tell whoever is listening that something was asked for.
 *
 * The button in the record files a row and stops there, which is honest but
 * inert: somebody has to come and look. This is the seam where that changes.
 * Point CONTESORA_CANON_REQUEST_WEBHOOK at anything that can receive a POST --
 * a dashboard task filer, a notifier, an agent runner -- and it is handed the
 * draft as it was stored.
 *
 * A webhook rather than a client for one particular system, because the app
 * should not know which agent is answering, and the answer comes back through
 * the API like any other. Deliberately fire-and-forget: a request that failed
 * to save because a notifier was down would be the app losing the user's work
 * over somebody else's outage.
 */
/**
 * Answer the request here, so the button is the whole interaction.
 *
 * It used to file a row and wait for somebody to remember to start a second
 * process, which is a poor answer to "I clicked it and nothing happened". The
 * work is still bounded and still only produces a draft, so the thing that
 * changed is who has to be running, not what is allowed to happen.
 *
 * Detached from the response on purpose: the request is filed the moment it is
 * asked for, and a model taking a minute must not be a minute the button
 * spends spinning. Failures are logged and the request stays open, which is
 * what the app already shows as "asked for, nothing drafted yet".
 */
async function answerCanonRequest(draft) {
  if (draft.artifactType !== CANON_REQUEST || !agentEnabled()) return;
  const characterId = draft.payload?.characterId;
  const fields = draft.payload?.fields ?? [];
  if (!characterId || !fields.length) return;

  const autonomy = await autonomyOf(draft.projectId);
  if (!mayAnswer(autonomy)) {
    // Manual: the request is filed and waits. Said out loud, because a draft
    // that never gets answered otherwise looks like something broke.
    console.log(`canon agent: ${draft.id} filed and waiting (autonomy is manual)`);
    return;
  }

  try {
    // Every canon field, not only the ones that describe them: a request to
    // revise `motivation` needs the motivation that is already there, or the
    // agent writes a replacement from scratch and calls it an edit.
    const character = await db.get(`
      SELECT id, name, role, background, description, appearance, location,
             motivation, tendencies, traits, core_skills as "coreSkills",
             special_abilities as "specialAbilities", notable_moments as "notableMoments",
             active_timeframe_start as "activeTimeframeStart",
             active_timeframe_end as "activeTimeframeEnd",
             active_timeframe_open as "activeTimeframeOpen"
      FROM characters WHERE id = ?
    `, characterId);
    if (!character) return;

    const related = await db.all(`
      SELECT source_entity_id as "sourceEntityId", target_entity_id as "targetEntityId",
             relationship_type as "relationshipType"
      FROM canon_relationships
      WHERE project_id = ? AND (source_entity_id = ? OR target_entity_id = ?)
    `, draft.projectId, characterId, characterId);
    const names = new Map((await db.all(
      'SELECT id, name FROM characters WHERE project_id = ?', draft.projectId,
    )).map((c) => [c.id, c.name]));
    const ties = related.map((r) => {
      const other = r.sourceEntityId === characterId ? r.targetEntityId : r.sourceEntityId;
      return `${r.relationshipType} ${names.get(other) ?? other}`;
    });

    // The latest year anything is recorded happening, so the agent can place
    // itself in time rather than guessing how long ago something was.
    const latest = await db.get(`
      SELECT MAX(active_timeframe_start) AS year FROM characters WHERE project_id = ?
    `, draft.projectId);
    // The universe's standing direction and guardrails, which the page that
    // collects them promises are read before anything is written.
    const universe = await db.get(`
      SELECT persistent_goal AS "persistentGoal", guardrails FROM stories WHERE id = ?
    `, draft.projectId);
    const direction = {
      persistentGoal: universe?.persistentGoal ?? '',
      guardrails: (() => {
        try {
          const parsed = typeof universe?.guardrails === 'string'
            ? JSON.parse(universe.guardrails) : universe?.guardrails;
          return Array.isArray(parsed) ? parsed : [];
        } catch { return []; }
      })(),
    };

    const { asked, prompt } = buildPrompt({
      character,
      ties,
      fields,
      brief: draft.payload?.brief,
      present: latest?.year ?? null,
      previous: draft.payload?.previous,
      note: draft.payload?.note,
      direction,
    });
    if (!asked.length) return;
    console.log(`canon agent: drafting ${asked.join(', ')} for ${character.name}`);
    const proposed = checkAnswer(extractJson(await runAgent(prompt)), asked);

    await db.run(`
      UPDATE generated_drafts
      SET payload = ?, model_name = ?, updated_at = now()
      WHERE id = ? AND status = 'generated'
    `, JSON.stringify({ ...draft.payload, proposed }), agentModel(), draft.id);
    console.log(`canon agent: drafted ${Object.keys(proposed).join(', ')} for ${character.name}`);

    if (mayAcceptUnread(autonomy)) {
      const written = await acceptIntoCanon(characterId, proposed);
      if (written.accepted) {
        await db.run(
          "UPDATE generated_drafts SET status = 'accepted', updated_at = now() WHERE id = ?",
          draft.id,
        );
        console.log(`canon agent: accepted into canon for ${character.name} (autonomy is autonomous)`);
      } else {
        // Left as a draft, which is the safe outcome and the one a protected
        // record is supposed to get.
        console.log(`canon agent: left as a draft for ${character.name} -- ${written.why}`);
      }
    }
  } catch (error) {
    await giveUp(draft, 'canon agent', error);
  }
}

/**
 * Draw somebody, using the look the active work asked for.
 *
 * The same shape as answering a canon request: it fills the draft's `proposed`
 * and changes nothing about the character, so what arrives is previews to
 * choose between rather than a picture that has already been filed.
 *
 * The URLs point at the ComfyUI that made them. Temporary and known to be:
 * the files are in that server's output folder, and moving them to network
 * storage is the next piece. Nothing is written to the machine running this.
 */
async function answerImageRequest(draft) {
  if (draft.artifactType !== IMAGE_REQUEST) return;
  const characterId = draft.payload?.characterId;
  if (!characterId) return;

  try {
    const character = await db.get(`
      SELECT id, name, role, description, appearance, background FROM characters WHERE id = ?
    `, characterId);
    if (!character) return;

    const source = draft.payload.sourceId
      ? await db.get('SELECT * FROM image_sources WHERE id = ?', draft.payload.sourceId)
      : await db.get(
        'SELECT * FROM image_sources WHERE project_id = ? AND is_default ORDER BY updated_at DESC LIMIT 1',
        draft.projectId,
      );
    if (!source) throw new Error('no image source is configured for this universe');
    if (source.kind !== 'comfyui') throw new Error(`${source.kind} sources are not wired up yet`);

    // The look belongs to whatever the universe is currently being read
    // through, so a picture matches the book it is for.
    const work = await db.get(`
      SELECT d.id AS "workId", d.image_style AS style, d.image_style_negative AS negative
      FROM stories s LEFT JOIN derivative_works d ON d.id = s.active_work_id
      WHERE s.id = ?
    `, draft.projectId);

    const { positive } = buildImagePrompt({
      character,
      style: work?.style ?? '',
      note: draft.payload.note,
    });
    const options = typeof source.options === 'string' ? JSON.parse(source.options) : (source.options ?? {});

    console.log(`image agent: drawing ${character.name}`);
    const images = await generateWithComfy({
      endpoint: source.endpoint,
      model: source.model,
      positive,
      negative: work?.negative ?? '',
      options,
      // A new seed each time, so asking again is a different picture rather
      // than the same one returned twice.
      seed: Math.floor(Math.random() * 1e15),
    });

    await db.run(`
      UPDATE generated_drafts
      SET payload = ?, model_name = ?, updated_at = now()
      WHERE id = ? AND status = 'generated'
    `, JSON.stringify({ ...draft.payload, proposed: { images, prompt: positive, workId: work?.workId ?? null } }), agentModel(), draft.id);
    console.log(`image agent: ${images.length} previews for ${character.name}`);
  } catch (error) {
    await giveUp(draft, 'image agent', error);
  }
}

/**
 * What this universe has, and where it thins out.
 *
 * Counts alone say a dimension is empty; they do not say a dimension is
 * half-written, which is the more useful thing and the harder one to see from
 * a list. So each note below is a shape of incompleteness -- records that exist
 * but say almost nothing, works that were started, people nobody is connected
 * to -- gathered as a handful of numbers rather than as the canon itself.
 */
async function takeCensus(projectId, exceptDraftId = null) {
  const one = async (sql, ...args) => (await db.get(sql, ...args).catch(() => null))?.n ?? 0;

  const counts = [
    ['Characters', await one('SELECT count(*)::int AS n FROM characters WHERE project_id = ?', projectId)],
    ['Places', await one('SELECT count(*)::int AS n FROM locations WHERE project_id = ?', projectId)],
    ['Factions', await one('SELECT count(*)::int AS n FROM factions WHERE project_id = ?', projectId)],
    ['Events', await one('SELECT count(*)::int AS n FROM timeline_events WHERE project_id = ?', projectId)],
    ['Creatures', await one('SELECT count(*)::int AS n FROM bestiary WHERE project_id = ?', projectId)],
    ['Technologies', await one('SELECT count(*)::int AS n FROM technologies WHERE project_id = ?', projectId)],
    ['Works', await one('SELECT count(*)::int AS n FROM derivative_works WHERE project_id = ? AND parent_id IS NULL', projectId)],
    ['Relationships', await one('SELECT count(*)::int AS n FROM canon_relationships WHERE project_id = ?', projectId)],
    ['Reference images', await one('SELECT count(*)::int AS n FROM media_assets WHERE project_id = ?', projectId)],
  ];

  const notes = [];

  // A character with a name and nothing else is a placeholder, and there is a
  // real difference between "no characters" and "eleven names".
  const bare = await one(`
    SELECT count(*)::int AS n FROM characters
    WHERE project_id = ? AND length(trim(coalesce(background, ''))) < 40
      AND length(trim(coalesce(description, ''))) < 40
  `, projectId);
  if (bare) notes.push(`${bare} characters have almost no history or bearing written.`);

  const faceless = await one(`
    SELECT count(*)::int AS n FROM characters
    WHERE project_id = ? AND length(trim(coalesce(appearance, ''))) = 0
  `, projectId);
  if (faceless) notes.push(`${faceless} characters have no appearance recorded, so they cannot be drawn from it.`);

  const thinPlaces = await one(`
    SELECT count(*)::int AS n FROM locations
    WHERE project_id = ? AND length(trim(coalesce(description, ''))) < 40
  `, projectId);
  if (thinPlaces) notes.push(`${thinPlaces} places are named but barely described.`);

  const unplaced = await one(`
    SELECT count(*)::int AS n FROM locations
    WHERE project_id = ? AND coordinates_x IS NULL
  `, projectId);
  if (unplaced) notes.push(`${unplaced} places are not positioned on the map.`);

  const lonely = await one(`
    SELECT count(*)::int AS n FROM characters c WHERE c.project_id = ?
      AND NOT EXISTS (
        SELECT 1 FROM canon_relationships r
        WHERE r.project_id = c.project_id
          AND (r.source_entity_id = c.id OR r.target_entity_id = c.id))
  `, projectId);
  if (lonely) notes.push(`${lonely} characters are connected to nobody.`);

  const works = await db.all(`
    SELECT title, status, length(trim(coalesce(content, ''))) AS len
    FROM derivative_works WHERE project_id = ? ORDER BY updated_at DESC LIMIT 8
  `, projectId).catch(() => []);
  for (const w of works) {
    notes.push(`Work "${w.title}" is ${w.status} and holds ${w.len} characters of text.`);
  }

  // Not this survey, and not other surveys. The first run reported "one draft
  // is waiting" and pointed the reader at nothing: the only open draft was the
  // request being answered. A survey is advice, never something to review, so
  // counting one as work to do is wrong twice over.
  const openDrafts = await one(`
    SELECT count(*)::int AS n FROM generated_drafts
    WHERE project_id = ? AND status = 'generated'
      AND artifact_type <> ? AND id <> COALESCE(?, '')
  `, projectId, SURVEY_REQUEST, exceptDraftId);
  if (openDrafts) notes.push(`${openDrafts} drafts are waiting to be reviewed.`);

  return { counts, notes };
}

/**
 * Survey the universe and say what it needs next.
 *
 * Fills the draft's `proposed` like the other two, so it arrives through the
 * same queue -- but nothing it says is ever written anywhere. It is read and
 * dismissed.
 */
async function answerSurveyRequest(draft) {
  if (draft.artifactType !== SURVEY_REQUEST || !surveyEnabled()) return;

  if (!mayAnswer(await autonomyOf(draft.projectId))) {
    console.log(`survey agent: ${draft.id} filed and waiting (autonomy is manual)`);
    return;
  }

  try {
    const universe = await db.get(
      'SELECT id, title, description FROM stories WHERE id = ?', draft.projectId,
    );
    if (!universe) return;

    const row = await db.get(`
      SELECT persistent_goal AS "persistentGoal", temporary_focus AS "temporaryFocus", guardrails
      FROM stories WHERE id = ?
    `, draft.projectId);
    const direction = {
      persistentGoal: row?.persistentGoal ?? '',
      temporaryFocus: row?.temporaryFocus ?? '',
      guardrails: (() => {
        try {
          const parsed = typeof row?.guardrails === 'string' ? JSON.parse(row.guardrails) : row?.guardrails;
          return Array.isArray(parsed) ? parsed : [];
        } catch { return []; }
      })(),
    };

    const census = await takeCensus(draft.projectId, draft.id);
    console.log(`survey agent: surveying ${universe.title}`);
    const prompt = buildSurveyPrompt({ universe, direction, census, note: draft.payload?.note });
    const proposed = checkSurvey(extractJson(await runAgent(prompt)));

    await db.run(`
      UPDATE generated_drafts
      SET payload = ?, model_name = ?, updated_at = now()
      WHERE id = ? AND status = 'generated'
    `, JSON.stringify({ ...draft.payload, proposed }), agentModel(), draft.id);
    console.log(`survey agent: ${proposed.findings.length} findings for ${universe.title}`);
  } catch (error) {
    await giveUp(draft, 'survey agent', error);
  }
}

/**
 * Propose what this universe is for.
 *
 * Never applies anything: an agent proposing the instructions given to agents
 * is a loop worth keeping open at exactly one point, and that point is a person
 * reading it. Autonomous mode does not accept these, whatever it does for canon.
 */
async function answerDirectionRequest(draft) {
  if (draft.artifactType !== DIRECTION_REQUEST || !directionEnabled()) return;

  if (!mayAnswer(await autonomyOf(draft.projectId))) {
    console.log(`direction agent: ${draft.id} filed and waiting (autonomy is manual)`);
    return;
  }

  try {
    const universe = await db.get(
      'SELECT id, title, description FROM stories WHERE id = ?', draft.projectId,
    );
    if (!universe) return;

    const row = await db.get(`
      SELECT persistent_goal AS "persistentGoal", guardrails FROM stories WHERE id = ?
    `, draft.projectId);
    const current = {
      persistentGoal: row?.persistentGoal ?? '',
      guardrails: (() => {
        try {
          const parsed = typeof row?.guardrails === 'string' ? JSON.parse(row.guardrails) : row?.guardrails;
          return Array.isArray(parsed) ? parsed : [];
        } catch { return []; }
      })(),
    };

    const census = await takeCensus(draft.projectId, draft.id);
    // A few real names, so the proposal is about this universe rather than
    // about universes. Counts alone produce advice that would fit anything.
    const samples = [];
    for (const [label, table, column] of [
      ['Character', 'characters', 'name'],
      ['Place', 'locations', 'name'],
      ['Event', 'timeline_events', 'title'],
    ]) {
      const rows = await db.all(
        `SELECT ${column} AS n FROM ${table} WHERE project_id = ? LIMIT 6`, draft.projectId,
      ).catch(() => []);
      if (rows.length) samples.push(`${label}s: ${rows.map((r) => r.n).join(', ')}`);
    }

    const wanted = Array.isArray(draft.payload?.fields) && draft.payload.fields.length
      ? draft.payload.fields
      : Object.keys(DIRECTION_FIELDS);

    console.log(`direction agent: proposing ${wanted.join(', ')} for ${universe.title}`);
    const { asked, prompt } = buildDirectionPrompt({
      universe, current, census: { ...census, samples }, note: draft.payload?.note, fields: wanted,
    });
    if (!asked.length) return;
    const proposed = checkDirection(extractJson(await runAgent(prompt)), asked);

    await db.run(`
      UPDATE generated_drafts
      SET payload = ?, model_name = ?, updated_at = now()
      WHERE id = ? AND status = 'generated'
    `, JSON.stringify({ ...draft.payload, proposed }), agentModel(), draft.id);
    console.log(`direction agent: proposed ${Object.keys(proposed).join(', ')} for ${universe.title}`);
  } catch (error) {
    await giveUp(draft, 'direction agent', error);
  }
}

/**
 * Draw a map of somewhere, in the style the active work asked for.
 *
 * The same loop as a portrait, and the same guarantee: what comes back is
 * candidates, and nothing about the universe changes until somebody keeps one.
 * A generated coastline is a backdrop for pins, never a fact.
 */
async function answerMapRequest(draft) {
  if (draft.artifactType !== MAP_REQUEST) return;
  const placeId = draft.payload?.locationId;
  const forUniverse = !placeId && draft.payload?.universe === true;
  if (!placeId && !forUniverse) return;

  if (!mayAnswer(await autonomyOf(draft.projectId))) {
    console.log(`map agent: ${draft.id} filed and waiting (autonomy is manual)`);
    return;
  }

  try {
    const place = forUniverse
      ? await db.get(`
        SELECT id, title AS name, description, 'universe' AS "regionType"
        FROM stories WHERE id = ?
      `, draft.projectId)
      : await db.get(`
        SELECT id, name, description, region_type AS "regionType" FROM locations WHERE id = ?
      `, placeId);
    if (!place) throw new Error(`nothing to draw: no ${forUniverse ? 'universe' : 'place'} with that id`);

    // What is inside it, so the drawing leaves room for the places that will be
    // pinned on it rather than filling every bay with invented scenery.
    const children = forUniverse
      ? await db.all(`
        SELECT l.name FROM locations l
        WHERE l.project_id = ?
          AND (l.parent_id IS NULL
            OR NOT EXISTS (SELECT 1 FROM locations p WHERE p.id = l.parent_id))
        ORDER BY l.name
      `, draft.projectId).catch(() => [])
      : await db.all(
        'SELECT name FROM locations WHERE parent_id = ? ORDER BY name', placeId,
      ).catch(() => []);

    const source = draft.payload.sourceId
      ? await db.get('SELECT * FROM image_sources WHERE id = ?', draft.payload.sourceId)
      : await db.get(
        'SELECT * FROM image_sources WHERE project_id = ? AND is_default ORDER BY updated_at DESC LIMIT 1',
        draft.projectId,
      );
    if (!source) throw new Error('no image source is configured for this universe');
    if (source.kind !== 'comfyui') throw new Error(`${source.kind} sources are not wired up yet`);

    const work = await db.get(`
      SELECT d.id AS "workId", d.image_style AS style, d.image_style_negative AS negative
      FROM stories s LEFT JOIN derivative_works d ON d.id = s.active_work_id
      WHERE s.id = ?
    `, draft.projectId);

    // A plain map is drawn as cartography and nothing else: no work's
    // illustration style, and so no work to belong to.
    const plain = Boolean(draft.payload?.plain);
    const built = buildMapPrompt({
      place, children, style: plain ? '' : (work?.style ?? ''), note: draft.payload.note,
    });
    const positive = draft.payload.positive?.trim() || built.positive;
    const negative = draft.payload.negative?.trim() || built.negative;
    const options = typeof source.options === 'string'
      ? JSON.parse(source.options) : (source.options ?? {});

    console.log(`map agent: drawing ${place.name}`);
    const images = await generateWithComfy({
      endpoint: source.endpoint,
      model: source.model,
      positive,
      // The map's own negative first: a generated label is a claim about
      // position that nobody made, and the pins carry the names. An edited
      // negative is used as written.
      negative: draft.payload.negative?.trim()
        ? negative
        : [negative, plain ? '' : (work?.negative ?? '')].filter(Boolean).join(', '),
      options: { ...options, ...MAP_SIZE },
      seed: Math.floor(Math.random() * 1e15),
    });

    await db.run(`
      UPDATE generated_drafts
      SET payload = ?, model_name = ?, updated_at = now()
      WHERE id = ? AND status = 'generated'
    `, JSON.stringify({ ...draft.payload, proposed: { images, prompt: positive, workId: plain ? null : (work?.workId ?? null) } }), agentModel(), draft.id);
    console.log(`map agent: ${images.length} maps of ${place.name}`);
  } catch (error) {
    await giveUp(draft, 'map agent', error);
  }
}

/**
 * Propose what belongs at a point on a map.
 *
 * Nothing is created here. What comes back is a name and a description for
 * somebody to accept, and accepting is what makes the place -- at the point
 * they clicked, with its own record and its own history. A generated coastline
 * is a backdrop; a generated town in the records would be a lie.
 */
async function answerPlaceRequest(draft) {
  if (draft.artifactType !== PLACE_REQUEST || !agentEnabled()) return;
  const { parentId, at } = draft.payload ?? {};
  if (!parentId || !at || !Number.isFinite(at.x) || !Number.isFinite(at.y)) return;

  if (!mayAnswer(await autonomyOf(draft.projectId))) {
    console.log(`place agent: ${draft.id} filed and waiting (autonomy is manual)`);
    return;
  }

  try {
    const parent = await db.get(`
      SELECT id, name, description, history, folklore, biome, ecology
      FROM locations WHERE id = ?
    `, parentId);
    if (!parent) return;

    const siblings = await db.all(
      'SELECT name FROM locations WHERE parent_id = ? ORDER BY name', parentId,
    ).catch(() => []);

    const universe = await db.get(
      'SELECT persistent_goal AS "persistentGoal", guardrails FROM stories WHERE id = ?',
      draft.projectId,
    );
    const direction = {
      persistentGoal: universe?.persistentGoal ?? '',
      guardrails: (() => {
        try {
          const parsed = typeof universe?.guardrails === 'string'
            ? JSON.parse(universe.guardrails) : universe?.guardrails;
          return Array.isArray(parsed) ? parsed : [];
        } catch { return []; }
      })(),
    };

    const { prompt } = buildPlacePrompt({
      parent, siblings, at, note: draft.payload.note, direction,
    });
    const proposed = checkPlace(extractJson(await runAgent(prompt)));
    if (!proposed) throw new Error('the answer named no place');

    await db.run(`
      UPDATE generated_drafts
      SET payload = ?, model_name = ?, updated_at = now()
      WHERE id = ? AND status = 'generated'
    `, JSON.stringify({ ...draft.payload, proposed }), agentModel(), draft.id);
    console.log(`place agent: proposed ${proposed.name} inside ${parent.name}`);
  } catch (error) {
    await giveUp(draft, 'place agent', error);
  }
}

/**
 * Draw a picture of a place, in the style the active work asked for.
 *
 * Sibling of the map request and its opposite: here the illustration style
 * leads, because this is an illustration. What comes back is candidates, and
 * nothing about the universe changes until somebody keeps one.
 */
async function answerPlaceImageRequest(draft) {
  if (draft.artifactType !== PLACE_IMAGE_REQUEST) return;
  const placeId = draft.payload?.locationId;
  // A request with no place is a request about the universe itself. It reads
  // as a place for drawing purposes -- a name and a description -- which is
  // all the prompt builder ever wanted.
  const forUniverse = !placeId && draft.payload?.universe === true;
  if (!placeId && !forUniverse) return;

  if (!mayAnswer(await autonomyOf(draft.projectId))) {
    console.log(`place picture agent: ${draft.id} filed and waiting (autonomy is manual)`);
    return;
  }

  try {
    const place = forUniverse
      ? await db.get(`
        SELECT id, title AS name, description,
               '' AS biome, '' AS ecology, '' AS "regionType"
        FROM stories WHERE id = ?
      `, draft.projectId)
      : await db.get(`
        SELECT id, name, description, biome, ecology, region_type AS "regionType"
        FROM locations WHERE id = ?
      `, placeId);
    if (!place) throw new Error(`nothing to draw: no ${forUniverse ? 'universe' : 'place'} with that id`);

    const source = draft.payload.sourceId
      ? await db.get('SELECT * FROM image_sources WHERE id = ?', draft.payload.sourceId)
      : await db.get(
        'SELECT * FROM image_sources WHERE project_id = ? AND is_default ORDER BY updated_at DESC LIMIT 1',
        draft.projectId,
      );
    if (!source) throw new Error('no image source is configured for this universe');
    if (source.kind !== 'comfyui') throw new Error(`${source.kind} sources are not wired up yet`);

    const work = await db.get(`
      SELECT d.id AS "workId", d.image_style AS style, d.image_style_negative AS negative
      FROM stories s LEFT JOIN derivative_works d ON d.id = s.active_work_id
      WHERE s.id = ?
    `, draft.projectId);

    // An author who has edited the prompt has said exactly what they want
    // sent, so it is sent exactly. Rebuilding it here and appending their
    // words as a note would be the app arguing with the instruction it was
    // given, which is the whole reason the prompt was opened up.
    const built = buildPlaceImagePrompt({
      place, style: work?.style ?? '', note: draft.payload.note,
    });
    const positive = draft.payload.positive?.trim() || built.positive;
    const negative = draft.payload.negative?.trim() || built.negative;
    const options = typeof source.options === 'string'
      ? JSON.parse(source.options) : (source.options ?? {});

    console.log(`place picture agent: drawing ${place.name}`);
    const images = await generateWithComfy({
      endpoint: source.endpoint,
      model: source.model,
      positive,
      // An edited negative is used as written; a built one still gains the
      // work's own negative, which is a property of the style rather than of
      // this request.
      negative: draft.payload.negative?.trim()
        ? negative
        : [negative, work?.negative ?? ''].filter(Boolean).join(', '),
      options: { ...options, ...PLACE_IMAGE_SIZE },
      seed: Math.floor(Math.random() * 1e15),
    });

    await db.run(`
      UPDATE generated_drafts
      SET payload = ?, model_name = ?, updated_at = now()
      WHERE id = ? AND status = 'generated'
    `, JSON.stringify({ ...draft.payload, proposed: { images, prompt: positive, workId: work?.workId ?? null } }), agentModel(), draft.id);
    console.log(`place picture agent: ${images.length} pictures of ${place.name}`);
  } catch (error) {
    await giveUp(draft, 'place picture agent', error);
  }
}

/**
 * Fill in what a place has not had written about it.
 *
 * A place is understood by what contains it and what it contains, so the
 * prompt is given both: a station's history is the history of the system it
 * hangs in, and its ecology follows from a biome recorded one level up.
 */
async function answerPlaceCanonRequest(draft) {
  if (draft.artifactType !== PLACE_CANON_REQUEST || !agentEnabled()) return;
  const placeId = draft.payload?.locationId;
  // A universe whose whole setting is one house has the same record a place
  // does, and is written the same way.
  const forUniverse = !placeId && draft.payload?.universe === true;
  const fields = draft.payload?.fields ?? [];
  if ((!placeId && !forUniverse) || !fields.length) return;

  if (!mayAnswer(await autonomyOf(draft.projectId))) {
    console.log(`place canon agent: ${draft.id} filed and waiting (autonomy is manual)`);
    return;
  }

  try {
    const place = forUniverse
      ? await db.get(`
        SELECT id, title AS name, description, history, folklore, biome, ecology,
               '' AS "regionType", '' AS "politicalNotes",
               NULL AS "parentId", is_protected AS "isProtected"
        FROM stories WHERE id = ?
      `, draft.projectId)
      : await db.get(`
        SELECT id, name, description, history, folklore, biome, ecology,
               region_type AS "regionType", political_notes AS "politicalNotes",
               parent_id AS "parentId", is_protected AS "isProtected"
        FROM locations WHERE id = ?
      `, placeId);
    // Said out loud. A silent return leaves the request in the queue looking
    // like an agent that never got round to it, which is a very different
    // problem from one that was asked about a place that is not there.
    if (!place) throw new Error(`no place with id ${placeId}`);
    if (place.isProtected) {
      console.log(`place canon agent: ${place.name} is protected, nothing proposed`);
      return;
    }

    const parent = place.parentId
      ? await db.get(`
        SELECT name, description, biome FROM locations WHERE id = ?
      `, place.parentId)
      : null;
    const inside = forUniverse
      ? await db.all(`
        SELECT l.name FROM locations l
        WHERE l.project_id = ?
          AND (l.parent_id IS NULL
            OR NOT EXISTS (SELECT 1 FROM locations p WHERE p.id = l.parent_id))
        ORDER BY l.name
      `, draft.projectId).catch(() => [])
      : await db.all(
        'SELECT name FROM locations WHERE parent_id = ? ORDER BY name', place.id,
      ).catch(() => []);
    const siblings = place.parentId
      ? await db.all(
        'SELECT name FROM locations WHERE parent_id = ? AND id <> ? ORDER BY name',
        place.parentId, place.id,
      ).catch(() => [])
      : [];

    const universe = await db.get(
      'SELECT persistent_goal AS "persistentGoal", guardrails FROM stories WHERE id = ?',
      draft.projectId,
    );
    const direction = {
      persistentGoal: universe?.persistentGoal ?? '',
      guardrails: (() => {
        try {
          const parsed = typeof universe?.guardrails === 'string'
            ? JSON.parse(universe.guardrails) : universe?.guardrails;
          return Array.isArray(parsed) ? parsed : [];
        } catch { return []; }
      })(),
    };

    const { prompt, asked } = buildPlaceCanonPrompt({
      place, parent, inside, siblings, fields, direction, brief: draft.payload?.brief,
      previous: draft.payload?.previous, note: draft.payload?.note,
    });
    const proposed = checkPlaceAnswer(extractJson(await runAgent(prompt)), asked);
    if (!proposed) throw new Error('the answer held none of the fields asked for');

    await db.run(`
      UPDATE generated_drafts
      SET payload = ?, model_name = ?, updated_at = now()
      WHERE id = ? AND status = 'generated'
    `, JSON.stringify({ ...draft.payload, proposed }), agentModel(), draft.id);
    console.log(`place canon agent: proposed ${Object.keys(proposed).join(', ')} for ${place.name}`);
  } catch (error) {
    await giveUp(draft, 'place canon agent', error);
  }
}

/** Everything one event needs to be written about: its neighbours and its parts. */
async function eventContext(eventId, projectId) {
  const event = await db.get(`
    SELECT e.id, e.date, e.year, e.title, e.description, e.account, e.consequences,
           e.remembrance, e.parent_id AS "parentId", e.is_protected AS "isProtected",
           l.name AS "locationName"
    FROM timeline_events e LEFT JOIN locations l ON l.id = e.location_id
    WHERE e.id = ?
  `, eventId);
  if (!event) return null;

  // The two neighbours in time, which is what makes an event this event.
  const before = await db.all(`
    SELECT date, title FROM timeline_events
    WHERE project_id = ? AND id <> ? AND year IS NOT NULL AND year <= ?
    ORDER BY year DESC LIMIT 3
  `, projectId, event.id, event.year ?? 0).catch(() => []);
  const after = await db.all(`
    SELECT date, title FROM timeline_events
    WHERE project_id = ? AND id <> ? AND year IS NOT NULL AND year >= ?
    ORDER BY year ASC LIMIT 3
  `, projectId, event.id, event.year ?? 0).catch(() => []);
  const inside = await db.all(
    'SELECT title FROM timeline_events WHERE parent_id = ? ORDER BY year NULLS LAST, date', event.id,
  ).catch(() => []);
  const partOf = event.parentId
    ? await db.get('SELECT title, date FROM timeline_events WHERE id = ?', event.parentId)
    : null;

  return { event, before, after, inside, partOf };
}

/** Fill in what an event has not had written about it. */
async function answerEventCanonRequest(draft) {
  if (draft.artifactType !== EVENT_CANON_REQUEST || !agentEnabled()) return;
  const eventId = draft.payload?.eventId;
  const fields = draft.payload?.fields ?? [];
  if (!eventId || !fields.length) return;

  if (!mayAnswer(await autonomyOf(draft.projectId))) {
    console.log(`event agent: ${draft.id} filed and waiting (autonomy is manual)`);
    return;
  }

  try {
    const found = await eventContext(eventId, draft.projectId);
    if (!found) throw new Error(`no event with id ${eventId}`);
    if (found.event.isProtected) {
      console.log(`event agent: ${found.event.title} is protected, nothing proposed`);
      return;
    }

    const universe = await db.get(
      'SELECT persistent_goal AS "persistentGoal", guardrails FROM stories WHERE id = ?',
      draft.projectId,
    );
    const direction = {
      persistentGoal: universe?.persistentGoal ?? '',
      guardrails: (() => {
        try {
          const parsed = typeof universe?.guardrails === 'string'
            ? JSON.parse(universe.guardrails) : universe?.guardrails;
          return Array.isArray(parsed) ? parsed : [];
        } catch { return []; }
      })(),
    };

    const { prompt, asked } = buildEventCanonPrompt({
      ...found, fields, direction, brief: draft.payload?.brief,
      previous: draft.payload?.previous, note: draft.payload?.note,
    });
    const proposed = checkEventAnswer(extractJson(await runAgent(prompt)), asked);
    if (!proposed) throw new Error('the answer held none of the fields asked for');

    await db.run(`
      UPDATE generated_drafts
      SET payload = ?, model_name = ?, updated_at = now()
      WHERE id = ? AND status = 'generated'
    `, JSON.stringify({ ...draft.payload, proposed }), agentModel(), draft.id);
    console.log(`event agent: proposed ${Object.keys(proposed).join(', ')} for ${found.event.title}`);
  } catch (error) {
    await giveUp(draft, 'event agent', error);
  }
}

/** Picture one moment from an event. */
async function answerEventImageRequest(draft) {
  if (draft.artifactType !== EVENT_IMAGE_REQUEST) return;
  const eventId = draft.payload?.eventId;
  if (!eventId) return;

  if (!mayAnswer(await autonomyOf(draft.projectId))) {
    console.log(`event picture agent: ${draft.id} filed and waiting (autonomy is manual)`);
    return;
  }

  try {
    const event = await db.get(`
      SELECT e.id, e.title, e.description, e.account, l.name AS "locationName"
      FROM timeline_events e LEFT JOIN locations l ON l.id = e.location_id
      WHERE e.id = ?
    `, eventId);
    if (!event) throw new Error(`no event with id ${eventId}`);

    const source = draft.payload.sourceId
      ? await db.get('SELECT * FROM image_sources WHERE id = ?', draft.payload.sourceId)
      : await db.get(
        'SELECT * FROM image_sources WHERE project_id = ? AND is_default ORDER BY updated_at DESC LIMIT 1',
        draft.projectId,
      );
    if (!source) throw new Error('no image source is configured for this universe');
    if (source.kind !== 'comfyui') throw new Error(`${source.kind} sources are not wired up yet`);

    const work = await db.get(`
      SELECT d.id AS "workId", d.image_style AS style, d.image_style_negative AS negative
      FROM stories s LEFT JOIN derivative_works d ON d.id = s.active_work_id
      WHERE s.id = ?
    `, draft.projectId);

    const built = buildEventImagePrompt({
      event, where: event.locationName, style: work?.style ?? '', note: draft.payload.note,
    });
    const positive = draft.payload.positive?.trim() || built.positive;
    const negative = draft.payload.negative?.trim() || built.negative;
    const options = typeof source.options === 'string'
      ? JSON.parse(source.options) : (source.options ?? {});

    console.log(`event picture agent: drawing ${event.title}`);
    const images = await generateWithComfy({
      endpoint: source.endpoint,
      model: source.model,
      positive,
      negative: draft.payload.negative?.trim()
        ? negative
        : [negative, work?.negative ?? ''].filter(Boolean).join(', '),
      options: { ...options, ...EVENT_IMAGE_SIZE },
      seed: Math.floor(Math.random() * 1e15),
    });

    await db.run(`
      UPDATE generated_drafts
      SET payload = ?, model_name = ?, updated_at = now()
      WHERE id = ? AND status = 'generated'
    `, JSON.stringify({ ...draft.payload, proposed: { images, prompt: positive, workId: work?.workId ?? null } }),
    agentModel(), draft.id);
    console.log(`event picture agent: ${images.length} of ${event.title}`);
  } catch (error) {
    await giveUp(draft, 'event picture agent', error);
  }
}

/**
 * Propose the sequence an event breaks into.
 *
 * Nothing is created here. What comes back is a list of parts to accept or
 * refuse, and accepting is what puts them on the timeline -- the same rule the
 * place proposal follows, for the same reason: a generated moment inside a
 * siege is a suggestion until somebody says it happened.
 */
async function answerEventPartsRequest(draft) {
  if (draft.artifactType !== EVENT_PARTS_REQUEST || !agentEnabled()) return;
  const eventId = draft.payload?.eventId;
  if (!eventId) return;

  if (!mayAnswer(await autonomyOf(draft.projectId))) {
    console.log(`event parts agent: ${draft.id} filed and waiting (autonomy is manual)`);
    return;
  }

  try {
    const event = await db.get(`
      SELECT e.id, e.title, e.date, e.description, e.account, e.consequences,
             l.name AS "locationName"
      FROM timeline_events e LEFT JOIN locations l ON l.id = e.location_id
      WHERE e.id = ?
    `, eventId);
    if (!event) throw new Error(`no event with id ${eventId}`);

    const inside = await db.all(
      'SELECT title FROM timeline_events WHERE parent_id = ? ORDER BY year NULLS LAST, date', eventId,
    ).catch(() => []);

    const universe = await db.get('SELECT guardrails FROM stories WHERE id = ?', draft.projectId);
    const direction = {
      guardrails: (() => {
        try {
          const parsed = typeof universe?.guardrails === 'string'
            ? JSON.parse(universe.guardrails) : universe?.guardrails;
          return Array.isArray(parsed) ? parsed : [];
        } catch { return []; }
      })(),
    };

    const { prompt } = buildEventPartsPrompt({ event, inside, note: draft.payload.note, direction });
    const parts = checkEventParts(extractJson(await runAgent(prompt)));
    if (!parts) throw new Error('the answer named no parts');

    await db.run(`
      UPDATE generated_drafts
      SET payload = ?, model_name = ?, updated_at = now()
      WHERE id = ? AND status = 'generated'
    `, JSON.stringify({ ...draft.payload, proposed: { parts } }), agentModel(), draft.id);
    console.log(`event parts agent: proposed ${parts.length} parts of ${event.title}`);
  } catch (error) {
    await giveUp(draft, 'event parts agent', error);
  }
}

/** Fill in what a society has not had written about it. */
async function answerSocietyRequest(draft) {
  if (draft.artifactType !== SOCIETY_CANON_REQUEST || !agentEnabled()) return;
  const factionId = draft.payload?.factionId;
  const fields = draft.payload?.fields ?? [];
  if (!factionId || !fields.length) return;

  if (!mayAnswer(await autonomyOf(draft.projectId))) {
    console.log(`society agent: ${draft.id} filed and waiting (autonomy is manual)`);
    return;
  }

  try {
    const faction = await db.get(`
      SELECT id, name, description, history, goals, doctrine, technology,
             economic_leverage AS "economy", corporate_structure AS "structure",
             is_protected AS "isProtected"
      FROM factions WHERE id = ?
    `, factionId);
    if (!faction) throw new Error(`no faction with id ${factionId}`);
    if (faction.isProtected) {
      console.log(`society agent: ${faction.name} is protected, nothing proposed`);
      return;
    }

    // The rivalries, read from the graph rather than asked for. Given from
    // whichever end this faction sits on, so the prompt never has to know
    // which way round an edge was recorded.
    const edges = await db.all(`
      SELECT relationship_type AS "kind",
             source_entity_id AS "sourceId", target_entity_id AS "targetId"
      FROM canon_relationships
      WHERE project_id = ? AND (
        (source_entity_type = 'faction' AND source_entity_id = ?)
        OR (target_entity_type = 'faction' AND target_entity_id = ?)
      )
    `, draft.projectId, factionId, factionId).catch(() => []);

    const ties = [];
    for (const edge of edges) {
      const forward = edge.sourceId === factionId;
      const otherId = forward ? edge.targetId : edge.sourceId;
      const other = await db.get('SELECT name FROM factions WHERE id = ?', otherId)
        ?? await db.get('SELECT name FROM characters WHERE id = ?', otherId);
      if (other?.name) ties.push({ kind: edge.kind, forward, otherName: other.name });
    }

    const universe = await db.get(
      'SELECT persistent_goal AS "persistentGoal", guardrails FROM stories WHERE id = ?',
      draft.projectId,
    );
    const direction = {
      persistentGoal: universe?.persistentGoal ?? '',
      guardrails: (() => {
        try {
          const parsed = typeof universe?.guardrails === 'string'
            ? JSON.parse(universe.guardrails) : universe?.guardrails;
          return Array.isArray(parsed) ? parsed : [];
        } catch { return []; }
      })(),
    };

    const { prompt, asked } = buildSocietyPrompt({
      faction, ties, fields, direction, brief: draft.payload?.brief,
      previous: draft.payload?.previous, note: draft.payload?.note,
    });
    const proposed = checkSocietyAnswer(extractJson(await runAgent(prompt)), asked);
    if (!proposed) throw new Error('the answer held none of the fields asked for');

    await db.run(`
      UPDATE generated_drafts
      SET payload = ?, model_name = ?, updated_at = now()
      WHERE id = ? AND status = 'generated'
    `, JSON.stringify({ ...draft.payload, proposed }), agentModel(), draft.id);
    console.log(`society agent: proposed ${Object.keys(proposed).join(', ')} for ${faction.name}`);
  } catch (error) {
    await giveUp(draft, 'society agent', error);
  }
}

/** Draw the mark a group puts on things. */
async function answerSocietyImageRequest(draft) {
  if (draft.artifactType !== SOCIETY_IMAGE_REQUEST) return;
  const factionId = draft.payload?.factionId;
  if (!factionId) return;

  if (!mayAnswer(await autonomyOf(draft.projectId))) {
    console.log(`society picture agent: ${draft.id} filed and waiting (autonomy is manual)`);
    return;
  }

  try {
    const faction = await db.get(
      'SELECT id, name, doctrine, goals FROM factions WHERE id = ?', factionId,
    );
    if (!faction) throw new Error(`no faction with id ${factionId}`);
    try {
      const parsed = JSON.parse(faction.goals);
      faction.goals = Array.isArray(parsed) ? parsed : [];
    } catch { faction.goals = Array.isArray(faction.goals) ? faction.goals : []; }

    const source = draft.payload.sourceId
      ? await db.get('SELECT * FROM image_sources WHERE id = ?', draft.payload.sourceId)
      : await db.get(
        'SELECT * FROM image_sources WHERE project_id = ? AND is_default ORDER BY updated_at DESC LIMIT 1',
        draft.projectId,
      );
    if (!source) throw new Error('no image source is configured for this universe');
    if (source.kind !== 'comfyui') throw new Error(`${source.kind} sources are not wired up yet`);

    const work = await db.get(`
      SELECT d.id AS "workId", d.image_style AS style, d.image_style_negative AS negative
      FROM stories s LEFT JOIN derivative_works d ON d.id = s.active_work_id
      WHERE s.id = ?
    `, draft.projectId);

    const built = buildSocietyImagePrompt({
      faction, style: work?.style ?? '', note: draft.payload.note,
    });
    const positive = draft.payload.positive?.trim() || built.positive;
    const negative = draft.payload.negative?.trim() || built.negative;
    const options = typeof source.options === 'string'
      ? JSON.parse(source.options) : (source.options ?? {});

    console.log(`society picture agent: drawing the mark of ${faction.name}`);
    const images = await generateWithComfy({
      endpoint: source.endpoint,
      model: source.model,
      positive,
      negative: draft.payload.negative?.trim()
        ? negative
        : [negative, work?.negative ?? ''].filter(Boolean).join(', '),
      options: { ...options, ...SOCIETY_IMAGE_SIZE },
      seed: Math.floor(Math.random() * 1e15),
    });

    await db.run(`
      UPDATE generated_drafts
      SET payload = ?, model_name = ?, updated_at = now()
      WHERE id = ? AND status = 'generated'
    `, JSON.stringify({ ...draft.payload, proposed: { images, prompt: positive, workId: work?.workId ?? null } }),
    agentModel(), draft.id);
    console.log(`society picture agent: ${images.length} for ${faction.name}`);
  } catch (error) {
    await giveUp(draft, 'society picture agent', error);
  }
}

/** Everything a creature needs written about it, and where it is found. */
async function creatureContext(draft, creatureId) {
  const creature = await db.get(`
    SELECT id, name, category, status, description, tactics,
           ecological_niche AS "ecologicalNiche", motivation, notes,
           in_universe_backstory AS "inUniverseBackstory",
           is_protected AS "isProtected"
    FROM bestiary WHERE id = ?
  `, creatureId);
  if (!creature) throw new Error(`no creature with id ${creatureId}`);
  try {
    const parsed = JSON.parse(creature.tactics);
    creature.tactics = Array.isArray(parsed) ? parsed : [];
  } catch { creature.tactics = Array.isArray(creature.tactics) ? creature.tactics : []; }

  const range = await db.all(`
    SELECT r.notes, l.name AS "locationName", l.region_type AS "regionType"
    FROM bestiary_ranges r LEFT JOIN locations l ON l.id = r.location_id
    WHERE r.bestiary_id = ? ORDER BY l.name
  `, creatureId).catch(() => []);

  const universe = await db.get(
    'SELECT persistent_goal AS "persistentGoal", guardrails FROM stories WHERE id = ?',
    draft.projectId,
  );
  const direction = {
    persistentGoal: universe?.persistentGoal ?? '',
    guardrails: (() => {
      try {
        const parsed = typeof universe?.guardrails === 'string'
          ? JSON.parse(universe.guardrails) : universe?.guardrails;
        return Array.isArray(parsed) ? parsed : [];
      } catch { return []; }
    })(),
  };

  return { creature, range, direction };
}

/** Fill in what a creature has not had written about it. */
async function answerCreatureRequest(draft) {
  if (draft.artifactType !== CREATURE_CANON_REQUEST || !agentEnabled()) return;
  const creatureId = draft.payload?.creatureId;
  const fields = draft.payload?.fields ?? [];
  if (!creatureId || !fields.length) return;

  if (!mayAnswer(await autonomyOf(draft.projectId))) {
    console.log(`creature agent: ${draft.id} filed and waiting (autonomy is manual)`);
    return;
  }

  try {
    const { creature, range, direction } = await creatureContext(draft, creatureId);
    if (creature.isProtected) {
      console.log(`creature agent: ${creature.name} is protected, nothing proposed`);
      return;
    }

    const { prompt, asked } = buildCreaturePrompt({
      creature, range, ties: [], fields, direction, brief: draft.payload?.brief,
      previous: draft.payload?.previous, note: draft.payload?.note,
    });
    const proposed = checkCreatureAnswer(extractJson(await runAgent(prompt)), asked);
    if (!proposed) throw new Error('the answer held none of the fields asked for');

    await db.run(`
      UPDATE generated_drafts
      SET payload = ?, model_name = ?, updated_at = now()
      WHERE id = ? AND status = 'generated'
    `, JSON.stringify({ ...draft.payload, proposed }), agentModel(), draft.id);
    console.log(`creature agent: proposed ${Object.keys(proposed).join(', ')} for ${creature.name}`);
  } catch (error) {
    await giveUp(draft, 'creature agent', error);
  }
}

/** Draw one creature, where it lives. */
async function answerCreatureImageRequest(draft) {
  if (draft.artifactType !== CREATURE_IMAGE_REQUEST) return;
  const creatureId = draft.payload?.creatureId;
  if (!creatureId) return;

  if (!mayAnswer(await autonomyOf(draft.projectId))) {
    console.log(`creature picture agent: ${draft.id} filed and waiting (autonomy is manual)`);
    return;
  }

  try {
    const { creature, range } = await creatureContext(draft, creatureId);

    const source = draft.payload.sourceId
      ? await db.get('SELECT * FROM image_sources WHERE id = ?', draft.payload.sourceId)
      : await db.get(
        'SELECT * FROM image_sources WHERE project_id = ? AND is_default ORDER BY updated_at DESC LIMIT 1',
        draft.projectId,
      );
    if (!source) throw new Error('no image source is configured for this universe');
    if (source.kind !== 'comfyui') throw new Error(`${source.kind} sources are not wired up yet`);

    const work = await db.get(`
      SELECT d.id AS "workId", d.image_style AS style, d.image_style_negative AS negative
      FROM stories s LEFT JOIN derivative_works d ON d.id = s.active_work_id
      WHERE s.id = ?
    `, draft.projectId);

    const built = buildCreatureImagePrompt({
      creature, range, style: work?.style ?? '', note: draft.payload.note,
    });
    const positive = draft.payload.positive?.trim() || built.positive;
    const negative = draft.payload.negative?.trim() || built.negative;
    const options = typeof source.options === 'string'
      ? JSON.parse(source.options) : (source.options ?? {});

    console.log(`creature picture agent: drawing ${creature.name}`);
    const images = await generateWithComfy({
      endpoint: source.endpoint,
      model: source.model,
      positive,
      negative: draft.payload.negative?.trim()
        ? negative
        : [negative, work?.negative ?? ''].filter(Boolean).join(', '),
      options: { ...options, ...CREATURE_IMAGE_SIZE },
      seed: Math.floor(Math.random() * 1e15),
    });

    await db.run(`
      UPDATE generated_drafts
      SET payload = ?, model_name = ?, updated_at = now()
      WHERE id = ? AND status = 'generated'
    `, JSON.stringify({ ...draft.payload, proposed: { images, prompt: positive, workId: work?.workId ?? null } }),
    agentModel(), draft.id);
    console.log(`creature picture agent: ${images.length} of ${creature.name}`);
  } catch (error) {
    await giveUp(draft, 'creature picture agent', error);
  }
}

/** The technology, with the two edges that keep it in this universe. */
async function technologyContext(draft, technologyId) {
  const technology = await db.get(`
    SELECT t.id, t.name, t.description, t.principles, t.history, t.limitations,
           t.patents_or_taboos AS "patentsOrTaboos", t.proliferation, t.classification,
           t.origin_date AS "originDate", l.name AS "originLocationName",
           f.name AS "holderFactionName", t.is_protected AS "isProtected"
    FROM technologies t
    LEFT JOIN locations l ON l.id = t.origin_location_id
    LEFT JOIN factions  f ON f.id = t.holder_faction_id
    WHERE t.id = ?
  `, technologyId);
  if (!technology) throw new Error(`no technology with id ${technologyId}`);

  const universe = await db.get(
    'SELECT persistent_goal AS "persistentGoal", guardrails FROM stories WHERE id = ?',
    draft.projectId,
  );
  const direction = {
    persistentGoal: universe?.persistentGoal ?? '',
    guardrails: (() => {
      try {
        const parsed = typeof universe?.guardrails === 'string'
          ? JSON.parse(universe.guardrails) : universe?.guardrails;
        return Array.isArray(parsed) ? parsed : [];
      } catch { return []; }
    })(),
  };

  return { technology, direction };
}

/** Fill in what a technology has not had written about it. */
async function answerTechnologyRequest(draft) {
  if (draft.artifactType !== TECHNOLOGY_CANON_REQUEST || !agentEnabled()) return;
  const technologyId = draft.payload?.technologyId;
  const fields = draft.payload?.fields ?? [];
  if (!technologyId || !fields.length) return;

  if (!mayAnswer(await autonomyOf(draft.projectId))) {
    console.log(`technology agent: ${draft.id} filed and waiting (autonomy is manual)`);
    return;
  }

  try {
    const { technology, direction } = await technologyContext(draft, technologyId);
    if (technology.isProtected) {
      console.log(`technology agent: ${technology.name} is protected, nothing proposed`);
      return;
    }

    const { prompt, asked } = buildTechnologyPrompt({
      technology, fields, direction, brief: draft.payload?.brief,
      previous: draft.payload?.previous, note: draft.payload?.note,
    });
    const proposed = checkTechnologyAnswer(extractJson(await runAgent(prompt)), asked);
    if (!proposed) throw new Error('the answer held none of the fields asked for');

    await db.run(`
      UPDATE generated_drafts
      SET payload = ?, model_name = ?, updated_at = now()
      WHERE id = ? AND status = 'generated'
    `, JSON.stringify({ ...draft.payload, proposed }), agentModel(), draft.id);
    console.log(`technology agent: proposed ${Object.keys(proposed).join(', ')} for ${technology.name}`);
  } catch (error) {
    await giveUp(draft, 'technology agent', error);
  }
}

/** Draw the device itself. */
async function answerTechnologyImageRequest(draft) {
  if (draft.artifactType !== TECHNOLOGY_IMAGE_REQUEST) return;
  const technologyId = draft.payload?.technologyId;
  if (!technologyId) return;

  if (!mayAnswer(await autonomyOf(draft.projectId))) {
    console.log(`technology picture agent: ${draft.id} filed and waiting (autonomy is manual)`);
    return;
  }

  try {
    const { technology } = await technologyContext(draft, technologyId);

    const source = draft.payload.sourceId
      ? await db.get('SELECT * FROM image_sources WHERE id = ?', draft.payload.sourceId)
      : await db.get(
        'SELECT * FROM image_sources WHERE project_id = ? AND is_default ORDER BY updated_at DESC LIMIT 1',
        draft.projectId,
      );
    if (!source) throw new Error('no image source is configured for this universe');
    if (source.kind !== 'comfyui') throw new Error(`${source.kind} sources are not wired up yet`);

    const work = await db.get(`
      SELECT d.id AS "workId", d.image_style AS style, d.image_style_negative AS negative
      FROM stories s LEFT JOIN derivative_works d ON d.id = s.active_work_id
      WHERE s.id = ?
    `, draft.projectId);

    const built = buildTechnologyImagePrompt({
      technology, style: work?.style ?? '', note: draft.payload.note,
    });
    const positive = draft.payload.positive?.trim() || built.positive;
    const negative = draft.payload.negative?.trim() || built.negative;
    const options = typeof source.options === 'string'
      ? JSON.parse(source.options) : (source.options ?? {});

    console.log(`technology picture agent: drawing ${technology.name}`);
    const images = await generateWithComfy({
      endpoint: source.endpoint,
      model: source.model,
      positive,
      negative: draft.payload.negative?.trim()
        ? negative
        : [negative, work?.negative ?? ''].filter(Boolean).join(', '),
      options: { ...options, ...TECHNOLOGY_IMAGE_SIZE },
      seed: Math.floor(Math.random() * 1e15),
    });

    await db.run(`
      UPDATE generated_drafts
      SET payload = ?, model_name = ?, updated_at = now()
      WHERE id = ? AND status = 'generated'
    `, JSON.stringify({ ...draft.payload, proposed: { images, prompt: positive, workId: work?.workId ?? null } }),
    agentModel(), draft.id);
    console.log(`technology picture agent: ${images.length} of ${technology.name}`);
  } catch (error) {
    await giveUp(draft, 'technology picture agent', error);
  }
}

/** Write an arc, from the cast, the chronicle and the arcs beside it. */
async function answerArcRequest(draft) {
  if (draft.artifactType !== ARC_CANON_REQUEST || !agentEnabled()) return;
  const arcId = draft.payload?.arcId;
  const fields = draft.payload?.fields ?? [];
  if (!arcId || !fields.length) return;

  if (!mayAnswer(await autonomyOf(draft.projectId))) {
    console.log(`arc agent: ${draft.id} filed and waiting (autonomy is manual)`);
    return;
  }

  try {
    const arc = await db.get(`
      SELECT id, arc_number AS "arcNumber", title, description, details,
             throughline, out_of_scope AS "outOfScope", is_protected AS "isProtected"
      FROM story_arcs WHERE id = ?
    `, arcId);
    if (!arc) throw new Error(`no arc with id ${arcId}`);
    if (arc.isProtected) {
      console.log(`arc agent: ${arc.title} is protected, nothing proposed`);
      return;
    }
    arc.details = parseList(arc.details);
    arc.outOfScope = parseList(arc.outOfScope);
    const acts = (await db.all(`
      SELECT id, act_number AS "actNumber", title, span, summary, beats
      FROM arc_acts WHERE arc_id = ? ORDER BY act_number, created_at
    `, arcId)).map((a) => ({ ...a, beats: parseList(a.beats) }));
    const actId = draft.payload?.actId;
    const act = actId ? acts.find((a) => a.id === actId) : null;
    if (actId && !act) throw new Error(`no act with id ${actId} in ${arc.title}`);

    const cast = await db.all(`
      SELECT name, role, motivation FROM characters
      WHERE project_id = ? AND importance = 'principal' ORDER BY name LIMIT 10
    `, draft.projectId).catch(() => []);
    const events = await db.all(`
      SELECT title, date FROM timeline_events
      WHERE project_id = ? AND parent_id IS NULL
      ORDER BY year NULLS LAST, title LIMIT 24
    `, draft.projectId).catch(() => []);
    const siblings = await db.all(`
      SELECT title, description FROM story_arcs WHERE project_id = ? AND id <> ?
      ORDER BY arc_number
    `, draft.projectId, arcId).catch(() => []);
    const works = await db.all(`
      SELECT title FROM derivative_works WHERE project_id = ? ORDER BY created_at LIMIT 20
    `, draft.projectId).catch(() => []);

    const universe = await db.get(
      'SELECT persistent_goal AS "persistentGoal", guardrails FROM stories WHERE id = ?',
      draft.projectId,
    );
    const direction = {
      persistentGoal: universe?.persistentGoal ?? '',
      guardrails: (() => {
        try {
          const parsed = typeof universe?.guardrails === 'string'
            ? JSON.parse(universe.guardrails) : universe?.guardrails;
          return Array.isArray(parsed) ? parsed : [];
        } catch { return []; }
      })(),
    };

    const asking = {
      arc, acts, cast, works, fields, direction,
      brief: draft.payload?.brief, previous: draft.payload?.previous, note: draft.payload?.note,
    };
    // An act is written inside its arc, with the acts around it in view.
    const { prompt, asked } = act
      ? buildArcActPrompt({ ...asking, act })
      : buildArcPrompt({ ...asking, events, siblings });
    const answer = extractJson(await runAgent(prompt));
    const proposed = checkArcAnswer(answer, asked);
    if (!proposed) {
      // Asked only for the acts an arc is missing, an empty list is an answer:
      // the acts it has already carry it. Said as that, not as a failure to write.
      if (asked.length === 1 && asked[0] === 'acts' && acts.length && Array.isArray(answer?.acts)) {
        throw new Error(`it proposed no new acts; the ${acts.length} ${acts.length === 1 ? 'act' : 'acts'} it has may already carry the arc`);
      }
      throw new Error('the answer held none of the fields asked for');
    }

    await db.run(`
      UPDATE generated_drafts
      SET payload = ?, model_name = ?, updated_at = now()
      WHERE id = ? AND status = 'generated'
    `, JSON.stringify({ ...draft.payload, proposed }), agentModel(), draft.id);
    console.log(`arc agent: proposed ${Object.keys(proposed).join(', ')} for ${act ? `act ${act.actNumber} of ` : ''}${arc.title}`);
  } catch (error) {
    await giveUp(draft, 'arc agent', error);
  }
}

/**
 * Everything a work needs to be written in place: the works it is a part of,
 * the parts on either side of it (the one before by its last lines), what it
 * is already made of, its cast, what it draws on, and the arcs of the universe.
 */
async function workContext(draft, workId) {
  const work = await db.get(`
    SELECT id, title, type, description, content, parent_id AS "parentId",
           part_number AS "partNumber", source_canon_references AS refs,
           arc_id AS "arcId", act_id AS "actId",
           audience, adapted_from_id AS "adaptedFromId", metadata,
           image_style AS "imageStyle", image_style_negative AS "imageStyleNegative"
    FROM derivative_works WHERE id = ?
  `, workId);
  if (!work) throw new Error(`no work with id ${workId}`);

  const chain = [];
  let up = work.parentId;
  for (let i = 0; up && i < 4; i += 1) {
    const p = await db.get(`
      SELECT id, title, description, parent_id AS "parentId", arc_id AS "arcId",
             type, audience, adapted_from_id AS "adaptedFromId", metadata
      FROM derivative_works WHERE id = ?
    `, up);
    if (!p) break;
    chain.unshift(p);
    up = p.parentId;
  }

  let before = null;
  let after = null;
  if (work.parentId) {
    const siblings = await db.all(`
      SELECT id, title, description, content, part_number AS "partNumber"
      FROM derivative_works WHERE parent_id = ? ORDER BY part_number NULLS LAST, created_at
    `, work.parentId);
    const at = siblings.findIndex((s) => s.id === work.id);
    if (at > 0) {
      const b = siblings[at - 1];
      before = { title: b.title, tail: String(b.content ?? '').trim().slice(-1500) };
    }
    if (at >= 0 && at < siblings.length - 1) after = siblings[at + 1];
  }

  const children = await db.all(`
    SELECT title, description, part_number AS "partNumber" FROM derivative_works
    WHERE parent_id = ? ORDER BY part_number NULLS LAST, created_at
  `, work.id);

  let cast = await db.all(`
    SELECT c.name, c.role, c.motivation FROM work_characters wc
    JOIN characters c ON c.id = wc.character_id WHERE wc.work_id = ?
    ORDER BY wc.billing NULLS LAST, c.name LIMIT 12
  `, work.id).catch(() => []);
  if (!cast.length && work.parentId) {
    cast = await db.all(`
      SELECT c.name, c.role, c.motivation FROM work_characters wc
      JOIN characters c ON c.id = wc.character_id WHERE wc.work_id = ?
      ORDER BY wc.billing NULLS LAST, c.name LIMIT 12
    `, chain[0]?.id ?? work.parentId).catch(() => []);
  }
  if (!cast.length) {
    cast = await db.all(`
      SELECT name, role, motivation FROM characters
      WHERE project_id = ? AND importance = 'principal' ORDER BY name LIMIT 10
    `, draft.projectId).catch(() => []);
  }

  let refs = [];
  try { refs = typeof work.refs === 'string' ? JSON.parse(work.refs) : (work.refs ?? []); } catch { refs = []; }
  const arcs = await db.all(
    'SELECT title, description FROM story_arcs WHERE project_id = ? ORDER BY arc_number', draft.projectId,
  ).catch(() => []);

  const universe = await db.get(
    'SELECT persistent_goal AS "persistentGoal", guardrails FROM stories WHERE id = ?', draft.projectId,
  );
  const direction = {
    persistentGoal: universe?.persistentGoal ?? '',
    guardrails: (() => {
      try {
        const parsed = typeof universe?.guardrails === 'string' ? JSON.parse(universe.guardrails) : universe?.guardrails;
        return Array.isArray(parsed) ? parsed : [];
      } catch { return []; }
    })(),
  };

  // The arc it tells -- its own, or the nearest work above it -- in full, and
  // the act a part tells.
  const arcId = work.arcId ?? [...chain].reverse().find((c) => c.arcId)?.arcId ?? null;
  let arc = null;
  let act = null;
  if (arcId) {
    const row = await db.get(
      'SELECT id, title, description, throughline, out_of_scope AS "outOfScope" FROM story_arcs WHERE id = ?', arcId,
    );
    if (row) {
      const acts = (await db.all(`
        SELECT id, act_number AS "actNumber", title, summary, beats FROM arc_acts WHERE arc_id = ? ORDER BY act_number
      `, arcId)).map((x) => ({ ...x, beats: parseList(x.beats) }));
      arc = { ...row, outOfScope: parseList(row.outOfScope), acts };
      act = work.actId ? acts.find((x) => x.id === work.actId) ?? null : null;
    }
  }

  // The form and the audience are the whole work's, and so is what the author
  // asked of an adaptation. What it adapts: a part is handed the whole of the
  // part it was made from; a work, what the original is and is made of.
  const top = chain[0] ?? work;
  let topMeta = {};
  try { topMeta = typeof top.metadata === 'string' ? JSON.parse(top.metadata) : (top.metadata ?? {}); } catch { topMeta = {}; }
  const sourceId = work.adaptedFromId ?? top.adaptedFromId ?? null;
  let source = null;
  if (sourceId) {
    const row = await db.get('SELECT id, title, type, description, content FROM derivative_works WHERE id = ?', sourceId);
    if (row) {
      const own = sourceId === work.adaptedFromId;
      const sourceParts = own && !chain.length
        ? await db.all(`
            SELECT title, description, part_number AS "partNumber" FROM derivative_works
            WHERE parent_id = ? ORDER BY part_number NULLS LAST, created_at
          `, row.id)
        : [];
      source = { ...row, content: own ? row.content : '', parts: sourceParts };
    }
  }

  return {
    work, chain, before, after, children, cast, refs: Array.isArray(refs) ? refs : [], arcs, direction, arc, act,
    form: top.type ?? work.type, audience: top.audience ?? '', source, adaptationNote: topMeta?.adaptation ?? '',
  };
}

/** Past this, a part's prose is written, and the agent does not rewrite it. */
const WRITTEN_WORDS = 300;

/** Write a work's description, or compose a part's prose. */
async function answerWorkRequest(draft) {
  if (draft.artifactType !== WORK_CANON_REQUEST || !agentEnabled()) return;
  const workId = draft.payload?.workId;
  const fields = draft.payload?.fields ?? [];
  if (!workId || !fields.length) return;
  if (!mayAnswer(await autonomyOf(draft.projectId))) {
    console.log(`work agent: ${draft.id} filed and waiting (autonomy is manual)`);
    return;
  }
  try {
    const ctx = await workContext(draft, workId);
    // Written prose is the author's to revise, a passage at a time. A request
    // to recompose a written part would replace all of it with a proposal to
    // accept whole, so it is refused here rather than only hidden in the page.
    const words = String(ctx.work.content ?? '').trim().split(/\s+/).filter(Boolean).length;
    // A revision -- sent back with a note, or asked for with an instruction --
    // is the author's own ask to change written prose, and is allowed.
    if (fields.includes('content') && words > WRITTEN_WORDS && !draft.payload?.note && !draft.payload?.revise) {
      throw new Error(`${ctx.work.title} is already written (${words} words); `
        + 'it is revised by editing it, not by composing it again');
    }
    const { prompt, asked } = buildWorkPrompt({
      ...ctx, fields, brief: draft.payload?.brief,
      previous: draft.payload?.previous, note: draft.payload?.note, revise: draft.payload?.revise,
    });
    const raw = await runAgent(prompt);
    const proposed = readWorkAnswer(raw, asked);
    if (!proposed) throw new Error('the answer held none of the fields asked for');
    // The prose it revised, kept with the proposal, so what the revision
    // changed can be shown against exactly what it was given.
    const was = String(ctx.work.content ?? '').trim();
    const before = proposed.content !== undefined && was ? { content: was } : undefined;
    await db.run(`
      UPDATE generated_drafts SET payload = ?, model_name = ?, updated_at = now()
      WHERE id = ? AND status = 'generated'
    `, JSON.stringify({ ...draft.payload, proposed, ...(before ? { before } : {}) }), agentModel(), draft.id);
    console.log(`work agent: proposed ${Object.keys(proposed).join(', ')} for ${ctx.work.title}`);
  } catch (error) {
    await giveUp(draft, 'work agent', error);
  }
}

/** Propose the parts a work is made of. Nothing is created by asking. */
async function answerWorkPartsRequest(draft) {
  if (draft.artifactType !== WORK_PARTS_REQUEST || !agentEnabled()) return;
  const workId = draft.payload?.workId;
  if (!workId) return;
  if (!mayAnswer(await autonomyOf(draft.projectId))) {
    console.log(`work parts agent: ${draft.id} filed and waiting (autonomy is manual)`);
    return;
  }
  try {
    const ctx = await workContext(draft, workId);
    const { prompt } = buildWorkPartsPrompt({
      ...ctx, brief: draft.payload?.brief, previous: draft.payload?.previous, note: draft.payload?.note,
    });
    const proposed = checkWorkPartsAnswer(extractJson(await runAgent(prompt)));
    if (!proposed) throw new Error('the answer proposed no parts');
    await db.run(`
      UPDATE generated_drafts SET payload = ?, model_name = ?, updated_at = now()
      WHERE id = ? AND status = 'generated'
    `, JSON.stringify({ ...draft.payload, proposed }), agentModel(), draft.id);
    console.log(`work parts agent: ${proposed.parts.length} parts for ${ctx.work.title}`);
  } catch (error) {
    await giveUp(draft, 'work parts agent', error);
  }
}

/** Propose the panels of one page. Nothing is drawn or created by asking. */
async function answerWorkPanelsRequest(draft) {
  if (draft.artifactType !== WORK_PANELS_REQUEST || !agentEnabled()) return;
  const workId = draft.payload?.workId;
  const pageId = draft.payload?.pageId;
  if (!workId || !pageId) return;
  if (!mayAnswer(await autonomyOf(draft.projectId))) {
    console.log(`panel agent: ${draft.id} filed and waiting (autonomy is manual)`);
    return;
  }
  try {
    const ctx = await workContext(draft, workId);
    const pages = await readPages(db, workId);
    const page = pages.find((p) => p.id === pageId);
    if (!page) throw new Error('that page is not one of this part\'s');
    const { prompt } = buildWorkPanelsPrompt({
      ...ctx,
      page,
      panels: page.panels,
      // One frame, when one was asked for: the rest of the page is context.
      panel: draft.payload?.panelId
        ? page.panels.find((p) => p.id === draft.payload.panelId) ?? null
        : null,
      brief: draft.payload?.brief,
      previous: draft.payload?.previous,
      note: draft.payload?.note,
    });
    const proposed = checkWorkPanelsAnswer(extractJson(await runAgent(prompt)));
    if (!proposed) throw new Error('the answer proposed no panels');
    await db.run(`
      UPDATE generated_drafts SET payload = ?, model_name = ?, updated_at = now()
      WHERE id = ? AND status = 'generated'
    `, JSON.stringify({ ...draft.payload, proposed }), agentModel(), draft.id);
    console.log(`panel agent: ${proposed.panels.length} panels for page ${page.pageNumber} of ${ctx.work.title}`);
  } catch (error) {
    await giveUp(draft, 'panel agent', error);
  }
}

/**
 * Where the pictures fall in a chapter of prose.
 *
 * Asked once for the whole part rather than a page at a time, because that is
 * the question: an illustrated novel is prose that stops for a plate, and
 * deciding where it stops needs the whole chapter in view.
 */
async function answerWorkPlatesRequest(draft) {
  if (draft.artifactType !== WORK_PLATES_REQUEST || !agentEnabled()) return;
  const workId = draft.payload?.workId;
  if (!workId) return;
  if (!mayAnswer(await autonomyOf(draft.projectId))) {
    console.log(`plate agent: ${draft.id} filed and waiting (autonomy is manual)`);
    return;
  }
  try {
    const ctx = await workContext(draft, workId);
    const paragraphs = proseParagraphs(ctx.work?.content);
    if (!paragraphs.length) throw new Error('this part has no prose to place pictures in yet');
    const { prompt } = buildWorkPlatesPrompt({
      ...ctx,
      paragraphs,
      plates: await readPages(db, workId),
      brief: draft.payload?.brief,
      previous: draft.payload?.previous,
      note: draft.payload?.note,
    });
    const proposed = checkWorkPlatesAnswer(extractJson(await runAgent(prompt)), paragraphs.length);
    if (!proposed) throw new Error('the answer placed no plates');
    await db.run(`
      UPDATE generated_drafts SET payload = ?, model_name = ?, updated_at = now()
      WHERE id = ? AND status = 'generated'
    `, JSON.stringify({ ...draft.payload, proposed }), agentModel(), draft.id);
    console.log(`plate agent: ${proposed.plates.length} plates for ${ctx.work.title}`);
  } catch (error) {
    await giveUp(draft, 'plate agent', error);
  }
}

/**
 * Draw one panel.
 *
 * The panel is the brief: what is in the frame, how it is framed, what is
 * happening. Drawn in the style of the work the panel belongs to rather than
 * whatever the universe is being read through -- a page of the graphic novel
 * is drawn as the graphic novel even while somebody is reading the story.
 */
async function answerPanelImageRequest(draft) {
  if (draft.artifactType !== PANEL_IMAGE_REQUEST || !agentEnabled()) return;
  const panelId = draft.payload?.panelId;
  if (!panelId) return;
  if (!mayAnswer(await autonomyOf(draft.projectId))) {
    console.log(`panel image agent: ${draft.id} filed and waiting (autonomy is manual)`);
    return;
  }
  try {
    const context = await panelImageContext(db, draft.projectId, panelId, draft.payload.sourceId);
    const { panel, source, options } = context;
    const settings = resolvePanelImageSettings(context, draft.payload);
    const submitted = { settings, sourceId: source.id, sourceLabel: source.label, model: source.model,
      sampler: options.sampler ?? 'dpmpp_2m', scheduler: options.scheduler ?? 'karras', batch: options.batch ?? 2 };
    // Record before queueing: failed generations retain the prompt and actual seed too.
    draft.payload = { ...draft.payload, submitted };
    await db.run('UPDATE generated_drafts SET payload = ?, updated_at = now() WHERE id = ? AND status = ?',
      JSON.stringify(draft.payload), draft.id, 'generated');
    const images = await generateWithComfy({
      endpoint: source.endpoint, model: source.model,
      positive: settings.positive, negative: settings.negative,
      options: { ...options, width: settings.width, height: settings.height, steps: settings.steps, cfg: settings.cfg },
      seed: settings.seed,
    });

    await db.run(`
      UPDATE generated_drafts SET payload = ?, model_name = ?, updated_at = now()
      WHERE id = ? AND status = 'generated'
    `, JSON.stringify({
      ...draft.payload,
      proposed: { images, prompt: settings.positive, negative: settings.negative, ...submitted, workId: panel.workId },
    }), source.model, draft.id);
    console.log(`panel image agent: ${images.length} drawings for panel ${panel.panel_number}`);
  } catch (error) {
    await giveUp(draft, 'panel image agent', error);
  }
}

/**
 * Who is answering a request, so two servers never answer one twice.
 *
 * Two Contesoras share one database: the one deployed on the gateway, which
 * the Custom GPT reaches, and the one on the workstation, which is the only
 * one that can run the agent (it needs the signed-in `claude` command). A
 * request used to be answered only in the process that received it -- so one
 * filed through the gateway was attempted where the agent cannot run, and
 * failed. Now the deployed server leaves requests alone (CONTESORA_CANON_AGENT
 * =off) and an agent-capable server claims them, whether it received them or
 * swept them up.
 *
 * A claim is one conditional write, so of two servers racing for a request
 * exactly one wins. It is keyed to the ask's round -- what was asked, and any
 * note it was sent back with -- so a request sent back for revision can be
 * claimed again, and it goes stale after fifteen minutes so a server that died
 * mid-answer does not hold a request forever.
 */
// Desk and the workstation's server can run on the same computer at once, and
// neither may drop what the other holds: each is its own "server here".
const SERVER_HOST = isDesk() ? `${hostname()}/desk` : hostname();
const SERVER_ID = `${SERVER_HOST}:${process.pid}`;
const CLAIM_STALE_MINUTES = 15;
const VOLATILE = new Set(['proposed', 'failed', 'answering', 'submitted']);

const roundOf = (payload) => createHash('sha256').update(JSON.stringify(
  Object.fromEntries(Object.entries(payload ?? {}).filter(([k]) => !VOLATILE.has(k))),
)).digest('hex').slice(0, 16);

export async function claimAnswer(draft) {
  const answering = { by: SERVER_ID, at: new Date().toISOString(), round: roundOf(draft.payload) };
  const { changes } = await db.run(`
    UPDATE generated_drafts
    SET payload = jsonb_set(payload, '{answering}', ?::jsonb)
    WHERE id = ? AND status = 'generated'
      AND payload->'proposed' IS NULL
      AND (payload->'answering' IS NULL
        OR payload->'answering'->>'round' IS DISTINCT FROM ?
        OR (payload->'answering'->>'at')::timestamptz < now() - make_interval(mins => ?))
  `, JSON.stringify(answering), draft.id, answering.round, CLAIM_STALE_MINUTES);
  if (changes !== 1) return false;
  // Kept on the copy the handlers write back from, or the first write they
  // make drops the claim and a sweep takes the request mid-answer.
  draft.payload = { ...(draft.payload ?? {}), answering };
  return true;
}

async function answerIfClaimed(draft) {
  if (!agentEnabled() || !String(draft.artifactType ?? '').endsWith('_request')) return;
  if (draft.status !== 'generated' || draft.payload?.proposed) return;
  try {
    if (!(await claimAnswer(draft))) return;
  } catch (error) {
    console.warn(`request ${draft.id}: could not claim it to answer: ${error.message}`);
    return;
  }
  void answerCanonRequest(draft);
  void answerImageRequest(draft);
  void answerSurveyRequest(draft);
  void answerDirectionRequest(draft);
  void answerMapRequest(draft);
  void answerPlaceRequest(draft);
  void answerPlaceImageRequest(draft);
  void answerPlaceCanonRequest(draft);
  void answerEventCanonRequest(draft);
  void answerEventImageRequest(draft);
  void answerEventPartsRequest(draft);
  void answerSocietyRequest(draft);
  void answerSocietyImageRequest(draft);
  void answerCreatureRequest(draft);
  void answerCreatureImageRequest(draft);
  void answerTechnologyRequest(draft);
  void answerTechnologyImageRequest(draft);
  void answerArcRequest(draft);
  void answerWorkRequest(draft);
  void answerWorkPartsRequest(draft);
  void answerWorkPanelsRequest(draft);
  void answerWorkPlatesRequest(draft);
  void answerPanelImageRequest(draft);
}

function announce(draft) {
  // Filed from inside a relayed conversation, a request is its own job, with
  // its own route: it does not answer under the conversation's.
  agentRoute.exit(() => {
    void answerIfClaimed(draft);
    if (isPublic()) void relayRequest(draft.id);
  });
  const url = env('CANON_REQUEST_WEBHOOK');
  if (!url) return;
  const body = JSON.stringify({ event: 'draft.created', draft });
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
    .then((res) => {
      if (!res.ok) console.warn(`canon request webhook ${url} answered ${res.status}`);
    })
    .catch((error) => console.warn(`canon request webhook ${url} failed: ${error.message}`));
}

/** What makes two requests the same request: what was asked, of what. */
const fingerprintOf = (artifactType, payload) => createHash('sha256')
  .update(`${artifactType}:${JSON.stringify(payload ?? {})}`).digest('hex').slice(0, 32);

/**
 * File a request from the server itself, the way the route does: stored once
 * per fingerprint, and announced so its agent answers it. Deleting a record
 * uses this to ask for the records that mention it to be tidied. Returns the
 * request, or null when the same request is already open.
 */
export async function fileRequest({ projectId, artifactType, payload, filedBy = null }) {
  const fingerprint = fingerprintOf(artifactType, payload);
  const duplicate = await db.get(
    `SELECT id FROM generated_drafts
     WHERE project_id = ? AND prompt_fingerprint = ? AND status <> 'rejected'`,
    projectId, fingerprint,
  );
  if (duplicate) return null;
  const id = `draft-${randomUUID().slice(0, 8)}`;
  await db.run(`
    INSERT INTO generated_drafts
      (id, project_id, artifact_type, payload, status, model_provider, model_name,
       dashboard_task_id, prompt_fingerprint, filed_by)
    VALUES (?, ?, ?, ?, 'generated', '', '', '', ?, ?)
  `, id, projectId, artifactType, JSON.stringify(payload ?? {}), fingerprint, filedBy);
  const created = toArtifact(await db.get('SELECT * FROM generated_drafts WHERE id = ?', id));
  announce(created);
  return created;
}

router.post('/', async (req, res) => {
  const {
    projectId, artifactType, payload, status = 'generated',
    modelProvider = '', modelName = '', dashboardTaskId = '',
  } = req.body;

  if (!projectId || !artifactType) {
    return res.status(400).json({ error: 'projectId and artifactType are required' });
  }
  if (!STATUSES.has(status)) {
    return res.status(400).json({ error: `status must be one of: ${[...STATUSES].join(', ')}` });
  }

  const project = await db.get('SELECT id FROM stories WHERE id = ?', projectId);
  if (!project) return res.status(404).json({ error: 'Project not found' });

  if (artifactType === PANEL_IMAGE_REQUEST) {
    if (payload?.imagePrompt !== undefined) {
      const error = validatePanelImageSettings(payload.imagePrompt);
      if (error) return res.status(400).json({ error });
    }
    if (payload?.sourceId || payload?.imagePrompt !== undefined) {
      try { await panelImageContext(db, projectId, payload?.panelId, payload?.sourceId); }
      catch (e) { return res.status(400).json({ error: e.message }); }
    }
  }

  const id = req.body.id || `draft-${randomUUID().slice(0, 8)}`;
  const existing = await db.get('SELECT id FROM generated_drafts WHERE id = ?', id);
  if (existing) return res.status(409).json({ error: `Draft ${id} already exists` });

  /**
   * A project may hold one draft per fingerprint (migration 008), which is
   * what stops the same generation being stored twice. Leaving it at its empty
   * default means the second draft in a project collides with the first, and
   * because an async throw in an express route answers nothing at all, that
   * collision presented as a request that hung until the test timed out rather
   * than as an error.
   *
   * So the fingerprint is derived from what was asked. Two identical requests
   * for the same character's same gaps are the same request, and the second one
   * is told so instead of being filed again.
   */
  const fingerprint = req.body.promptFingerprint || fingerprintOf(artifactType, payload);
  // Rejected rows are excluded, matching the unique index in migration 008.
  // Without that, turning something down would make it impossible to ask for
  // again -- and the refusal is a 409 the button has no way to show.
  const duplicate = await db.get(
    `SELECT id FROM generated_drafts
     WHERE project_id = ? AND prompt_fingerprint = ? AND status <> 'rejected'`,
    projectId, fingerprint,
  );
  if (duplicate) {
    return res.status(409).json({ error: 'That has already been asked for', existingId: duplicate.id });
  }

  await db.run(`
    INSERT INTO generated_drafts
      (id, project_id, artifact_type, payload, status, model_provider, model_name,
       dashboard_task_id, prompt_fingerprint, filed_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `, id, projectId, artifactType, JSON.stringify(payload ?? {}), status,
  modelProvider, modelName, dashboardTaskId, fingerprint, req.account?.id ?? null);

  const row = await db.get('SELECT * FROM generated_drafts WHERE id = ?', id);
  const created = toArtifact(row);
  announce(created);
  return res.status(201).json(created);
});

router.get('/', async (req, res) => {
  const { projectId, status } = req.query;
  if (status && !STATUSES.has(String(status))) {
    return res.status(400).json({ error: 'Invalid draft status' });
  }

  const clauses = [];
  const params = [];
  if (projectId) {
    clauses.push('project_id = ?');
    params.push(String(projectId));
  }
  if (status) {
    clauses.push('status = ?');
    params.push(String(status));
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = await db.all(`
    SELECT *
    FROM generated_drafts
    ${where}
    ORDER BY created_at DESC
  `, ...params);

  return res.json(rows.map(toArtifact));
});

router.get('/:id', async (req, res) => {
  const row = await db.get('SELECT * FROM generated_drafts WHERE id = ?', req.params.id);
  if (!row) return res.status(404).json({ error: 'Generated draft not found' });
  return res.json(toArtifact(row));
});

router.patch('/:id', async (req, res) => {
  const { status, payload } = req.body ?? {};
  if (status !== undefined && !STATUSES.has(String(status))) {
    return res.status(400).json({ error: 'Invalid draft status' });
  }
  // A request and its answer are one row, so answering is a payload write and
  // must not need a status change to carry it: the draft stays 'generated'
  // until a person accepts or rejects what is in it.
  if (status === undefined && payload === undefined) {
    return res.status(400).json({ error: 'nothing to change: send status, payload, or both' });
  }

  const result = await db.run(`
    UPDATE generated_drafts
    SET status = COALESCE(?, status),
        payload = COALESCE(?, payload),
        updated_at = now()
    WHERE id = ?
  `, status === undefined ? null : String(status),
  payload === undefined ? null : JSON.stringify(payload),
  req.params.id);

  if (result.changes === 0) return res.status(404).json({ error: 'Generated draft not found' });

  const row = await db.get('SELECT * FROM generated_drafts WHERE id = ?', req.params.id);
  const artifact = toArtifact(row);
  // A draft sent back for revision has its answer cleared and a note added, so
  // it is an open request again and wants answering the same way a new one
  // does. Without this, "ask for a revision" would file the direction and wait
  // for somebody to notice it.
  if (artifact.status === 'generated' && !artifact.payload?.proposed && artifact.payload?.note) {
    announce(artifact);
  }
  return res.json(artifact);
});

router.post('/:id/promote', async (req, res) => {
  try {
    const result = await promoteDraftToCanon(req.params.id, {
      db,
      force: req.body?.force === true,
    });
    return res.json(result);
  } catch (error) {
    const status = error.status || 500;
    return res.status(status).json({
      error: error.message,
      promotedAt: error.promotedAt,
    });
  }
});

/**
 * Forget a request outright.
 *
 * Turning a drawing down leaves its row in place on purpose: what was asked
 * and what came back is worth reading again, and every panel keeps the whole
 * run of prompts tried on it. That history is only useful while it is short,
 * and nothing could throw one away. Deleting forgets the prompt alone -- a
 * picture kept from it is a media asset of its own, and is untouched.
 */
router.delete('/:id', async (req, res) => {
  const result = await db.run('DELETE FROM generated_drafts WHERE id = ?', req.params.id);
  if (result.changes === 0) return res.status(404).json({ error: 'Generated draft not found' });
  return res.status(204).end();
});

/**
 * Requests filed on another server and never claimed -- the GPT's, filed
 * through the gateway -- picked up by one that can answer them. Only the last
 * day's, so a server started after a long gap does not wake a week of stale
 * asks (and their image renders); only ones untouched for twenty seconds, so a
 * request is not swept in the moment before the server that received it
 * claims it.
 */
export const SWEEP_EVERY_MS = 30_000;

/**
 * The requests this server's agent may take up: unanswered, recent, and in a
 * universe the operator owns, or that nobody owns yet (made on this instance). The agent here is the operator's own, running
 * with the operator's tools on the operator's machine, so it must never read
 * someone else's universe: once other people have accounts, what they write
 * would be instructions to it. Their requests wait for their own runner.
 */
export async function sweepCandidates({ limit = 10 } = {}) {
  return db.all(`
    SELECT * FROM generated_drafts
    WHERE status = 'generated'
      AND artifact_type LIKE '%_request'
      AND payload->'proposed' IS NULL
      AND payload->'failed' IS NULL
      AND created_at > now() - interval '24 hours'
      AND updated_at < now() - interval '20 seconds'
      AND (
        project_id IN (
          SELECT m.universe_id FROM universe_members m JOIN accounts a ON a.id = m.account_id
          WHERE a.is_operator AND m.role = 'owner'
        )
        -- A universe with no owner yet was made on the operator's own instance
        -- (the public site always records one); it becomes the operator's on
        -- the next start (adoptUnownedUniverses), and is theirs until then.
        OR NOT EXISTS (SELECT 1 FROM universe_members o WHERE o.universe_id = project_id AND o.role = 'owner')
      )
    ORDER BY created_at
    LIMIT ?
  `, limit);
}

export async function sweepRequests({ limit = 10 } = {}) {
  if (!agentEnabled()) return 0;
  const rows = await sweepCandidates({ limit });
  let picked = 0;
  for (const row of rows) {
    const draft = toArtifact(row);
    const { answering } = parseJsonSafe(row.payload, {}) ?? {};
    if (answering?.round === roundOf(draft.payload)
      && Date.parse(answering.at) > Date.now() - CLAIM_STALE_MINUTES * 60_000) continue;
    picked += 1;
    void answerIfClaimed(draft);
  }
  return picked;
}

/**
 * The claims a server that died on this machine still holds.
 *
 * A claim is keyed to a host and a process. A server starting on a host
 * knows every other process of its own that held one is gone -- it is the
 * server on this host now -- so those claims are dropped at once, rather
 * than after the fifteen minutes a claim takes to go stale. Restarted under
 * --watch mid-answer, the old process's agent run died with it and its
 * request sat "being written" for a quarter of an hour. Claims held on
 * other hosts are left alone: those servers may well be alive. So are
 * Desk's on the workstation, and the workstation's in Desk (SERVER_HOST).
 */
export async function releaseDeadClaims() {
  const { changes } = await db.run(`
    UPDATE generated_drafts
    SET payload = payload - 'answering'
    WHERE status = 'generated'
      AND payload->'proposed' IS NULL
      AND payload->'answering'->>'by' LIKE ?
      AND payload->'answering'->>'by' <> ?
  `, `${SERVER_HOST}:%`, SERVER_ID);
  return changes;
}

export function startRequestSweep() {
  if (!agentEnabled()) {
    console.log(isDesk()
      ? 'request sweep: off until an agent is chosen in Contesora Desk'
      : 'request sweep: off (CONTESORA_CANON_AGENT=off); another server answers requests');
    return null;
  }
  // What the last server here left half-answered is answered now, not in
  // fifteen minutes.
  releaseDeadClaims().then(async (released) => {
    if (released) console.log(`request sweep: released ${released} claim${released === 1 ? '' : 's'} held by an earlier server here`);
    const picked = await sweepRequests();
    if (picked) console.log(`request sweep: picked up ${picked} request${picked === 1 ? '' : 's'} on starting`);
  }).catch((error) => console.warn(`request sweep on starting failed: ${error.message}`));
  const timer = setInterval(() => {
    sweepRequests().then((n) => {
      if (n) console.log(`request sweep: picked up ${n} request${n === 1 ? '' : 's'} filed elsewhere`);
    }).catch((error) => console.warn(`request sweep failed: ${error.message}`));
  }, SWEEP_EVERY_MS);
  timer.unref();
  return timer;
}

export default router;

/**
 * The relay: on the public site, requests in other people's universes are
 * answered by the runner of whoever filed them (docs/agent-runner.md). The
 * operator's own universes stay with the operator's workstation sweep. Picture
 * and map requests use the operator's image generators, so they are never
 * relayed. A request waits, untouched, until its author's runner is connected.
 */
const NOT_RELAYED = /(_image_request|_map_request)$/;

export async function relayCandidates({ limit = 20, accountId = null } = {}) {
  return db.all(`
    SELECT g.*, COALESCE(g.filed_by, owner.account_id) AS "relayTo"
    FROM generated_drafts g
    JOIN universe_members owner ON owner.universe_id = g.project_id AND owner.role = 'owner'
    JOIN accounts oa ON oa.id = owner.account_id
    WHERE g.status = 'generated'
      AND g.artifact_type LIKE '%_request'
      AND g.payload->'proposed' IS NULL
      AND g.payload->'failed' IS NULL
      AND g.created_at > now() - interval '24 hours'
      AND NOT oa.is_operator
      AND (?::text IS NULL OR COALESCE(g.filed_by, owner.account_id) = ?)
    ORDER BY g.created_at
    LIMIT ?
  `, accountId, accountId, limit);
}

async function relayRow(row) {
  if (NOT_RELAYED.test(row.artifact_type) || !row.relayTo || !runnerOnline(row.relayTo)) return false;
  const draft = toArtifact(row);
  const { answering } = parseJsonSafe(row.payload, {}) ?? {};
  if (answering?.round === roundOf(draft.payload)
    && Date.parse(answering.at) > Date.now() - CLAIM_STALE_MINUTES * 60_000) return false;
  const route = {
    accountId: row.relayTo,
    universeId: row.project_id,
    requestId: row.id,
    kind: row.artifact_type,
    label: String(row.artifact_type).replace(/_request$/, '').replace(/_/g, ' '),
  };
  void withRunner(route, () => answerIfClaimed(draft));
  return true;
}

/** How many requests an account made wait for its own runner, with nothing else to answer them. */
export async function waitingForRunner(accountId) {
  const rows = await relayCandidates({ accountId, limit: 100 });
  return rows.filter((row) => !NOT_RELAYED.test(row.artifact_type)).length;
}

export async function relayRequest(id) {
  const [row] = (await relayCandidates({ limit: 200 })).filter((r) => r.id === id);
  return row ? relayRow(row) : false;
}

export async function relaySweep({ accountId = null } = {}) {
  let relayed = 0;
  for (const row of await relayCandidates({ accountId })) if (await relayRow(row)) relayed += 1;
  return relayed;
}

export function startRelaySweep() {
  // When a runner starts waiting, what its author asked for while it was away goes to it.
  onRunnerArrives((accountId) => relaySweep({ accountId }).catch((e) => console.warn(`relay: ${e.message}`)));
  const timer = setInterval(() => {
    relaySweep().catch((error) => console.warn(`relay sweep failed: ${error.message}`));
  }, 30_000);
  timer.unref();
  return timer;
}

