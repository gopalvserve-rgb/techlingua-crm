import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { rematchLeadCourses } from '../courses/course-match';

/**
 * Generic masters module: one API shape for every master table
 * (m_<name>(id, org_id, name, code, sort_order, is_active, meta, parent_id)).
 * The whitelist below is the only place a new master needs registering.
 */
export const MASTER_TYPES: Record<string, { table: string; label: string; singular: string; parent?: string }> = {
  state: { table: 'state', label: 'States', singular: 'State' },
  city: { table: 'city', label: 'Cities', singular: 'City', parent: 'state' },
  source: { table: 'm_source', label: 'Sources', singular: 'Source' },
  course: { table: 'm_course', label: 'Courses', singular: 'Course' },
  qualification: { table: 'm_qualification', label: 'Qualifications', singular: 'Qualification' },
  budget: { table: 'm_budget', label: 'Budgets', singular: 'Budget' },
  status: { table: 'm_status', label: 'Lead Statuses', singular: 'Lead Status' },
  tag: { table: 'm_tag', label: 'Tags', singular: 'Tag' },
  followup_type: { table: 'm_followup_type', label: 'Follow-up Types', singular: 'Follow-up Type' },
  disposition: { table: 'm_disposition', label: 'Dispositions', singular: 'Disposition' },
  // UAT-R2 Batch A — masters that used to be hard-coded inline selects.
  training: { table: 'm_training', label: 'Training Modes', singular: 'Training Mode' },                   // #5
  visit_purpose: { table: 'm_visit_purpose', label: 'Purposes of Visit', singular: 'Purpose of Visit' },  // #18
  walkin_status: { table: 'm_walkin_status', label: 'Walk-in Statuses', singular: 'Walk-in Status' },      // #19
  // Support & Tickets (migration 037) — Ticket Category is admin-managed here.
  ticket_category: { table: 'm_ticket_category', label: 'Ticket Categories', singular: 'Ticket Category' },
  // Course Type master (dev/106, migration 095) — was a fixed course_type_def catalog; now a
  // self-manageable master. The course form's Course Type dropdown reads it (via /courses/type-catalog
  // back-compat alias) and the inline + Master adds new values; managed in Administration > Masters.
  course_type: { table: 'm_course_type', label: 'Course Types', singular: 'Course Type' },
  // Level master (dev/114, migration 097) — was a fixed course_level_def catalog; now a
  // self-manageable master. The course form's Level picker reads it (via /courses/level-catalog
  // back-compat alias) and the inline + Master adds new level codes; managed in Administration > Masters.
  level: { table: 'm_level', label: 'Levels', singular: 'Level' },
  // Campaign Type master (dev/131, task #213 item 4) — was a hard-coded inline select on the
  // Create/Edit Campaign form; now a self-manageable master. campaign.campaign_type stores the
  // picked LABEL text and the master NAME == that label, so existing campaigns keep rendering.
  campaign_type: { table: 'm_campaign_type', label: 'Campaign Types', singular: 'Campaign Type' },
  // Call Disposition master (dev/139, migration 108) — the outcome of a call. A NEW dedicated,
  // self-manageable master (distinct from the older generic `disposition`), read by the Start
  // Calling disposition form + the lead "Log disposition" control; sets lead.last_call_disposition_id.
  call_disposition: { table: 'm_call_disposition', label: 'Call Dispositions', singular: 'Call Disposition' },
  // Stage Type master (migration 123, client Oct 2026) — named pipeline-stage types, each one
  // BEHAVING AS open / won / lost (meta.behaviour). Picked in the pipeline stage editor.
  stage_type: { table: 'm_stage_type', label: 'Stage Types', singular: 'Stage Type' },
};

export interface MasterDto {
  name: string;
  code?: string;
  sort_order?: number;
  meta?: Record<string, unknown>;
  parent_id?: number | null;
  /** QA-10 sweep: the Add form has a Status select — Add "Inactive" must stick. */
  is_active?: boolean;
}

@Injectable()
export class MastersService {
  private readonly log = new Logger('Masters');
  constructor(private readonly db: DatabaseService) {}

  types() {
    return Object.entries(MASTER_TYPES).map(([type, def]) => ({ type, label: def.label, parent: def.parent ?? null }));
  }

  private table(type: string): string {
    const def = MASTER_TYPES[type];
    if (!def) throw new BadRequestException(`Unknown master type: ${type}`);
    return def.table; // whitelisted — safe to interpolate
  }

  list(type: string, includeInactive = false, filter?: { branchIds?: string[]; verticalIds?: string[]; courseIds?: string[]; statuses?: string[]; courseTypes?: string[]; deliveryModes?: string[]; q?: string }) {
    const t = this.table(type);
    const parent = MASTER_TYPES[type].parent ? this.table(MASTER_TYPES[type].parent!) : t;
    const params: unknown[] = [];
    const where: string[] = ['m.deleted_at IS NULL'];
    // STATUS filter (client, Aug 2026): active/inactive multi-select on the Course list. Default
    // (no status picked, all!=1) stays "only active" for back-compat with every other master.
    const statuses = [...new Set((filter?.statuses ?? []).map((x) => String(x).trim().toLowerCase()).filter(Boolean))];
    const wantActive = statuses.includes('active');
    const wantInactive = statuses.includes('inactive');
    if (statuses.length && !(wantActive && wantInactive)) where.push(wantInactive ? 'm.is_active = FALSE' : 'm.is_active');
    else if (!includeInactive && !wantInactive) where.push('m.is_active');
    // name / code search + Branch/Vertical/Type/Delivery (stored in meta on the Course master; multi-select IN).
    if (filter?.q && String(filter.q).trim()) { params.push(`%${String(filter.q).trim()}%`); where.push(`(m.name ILIKE $${params.length} OR m.code ILIKE $${params.length})`); }
    const metaIn = (key: string, arr?: string[]) => {
      const vals = [...new Set((arr ?? []).map((x) => String(x).trim()).filter(Boolean))];
      if (!vals.length) return;
      const ph = vals.map((v) => { params.push(v); return `$${params.length}`; });
      // Level master (Oct 2026): Branch / Vertical are MULTI-select there, stored as meta.<key>s
      // (branch_ids / vertical_ids). Match either the single value or any element of the array.
      const multi = key === 'branch_id' || key === 'vertical_id';
      where.push(multi
        ? `(m.meta->>'${key}' IN (${ph.join(',')}) OR EXISTS (
             SELECT 1 FROM jsonb_array_elements_text(
               CASE WHEN jsonb_typeof(m.meta->'${key}s') = 'array' THEN m.meta->'${key}s' ELSE '[]'::jsonb END) x
              WHERE x IN (${ph.join(',')})))`
        : `m.meta->>'${key}' IN (${ph.join(',')})`);
    };
    metaIn('branch_id', filter?.branchIds);
    metaIn('vertical_id', filter?.verticalIds);
    metaIn('course_type', filter?.courseTypes);
    metaIn('delivery_mode', filter?.deliveryModes);
    // COURSE filter — the master's own id (multi-select), used by the Course list "Course" filter.
    const courseIds = [...new Set((filter?.courseIds ?? []).map((x) => Number(String(x).trim())).filter((n) => Number.isFinite(n) && n > 0))];
    if (courseIds.length) { const ph = courseIds.map((v) => { params.push(v); return `$${params.length}`; }); where.push(`m.id IN (${ph.join(',')})`); }
    // FB-2026-030 (client, 30 Nov 2026) — "the level created in the French Language should be
    // shown here ... the level should be printed here, and duration and fees, so you will know
    // how many levels there are". The Course master list only ever carried the LEGACY single
    // descriptor `meta.level`; a course's real levels live in `course_level` (migration 091) and
    // were only reachable by opening the course. Carry them on the COURSE list so the screen can
    // print them. Course-only — every other master keeps exactly the shape it had.
    const levels = type === 'course'
      ? `, COALESCE((SELECT jsonb_agg(jsonb_build_object(
             'id', cl.id, 'code', cl.code, 'label', cl.label,
             'fee_minor', cl.fee_minor, 'exam_fee_minor', cl.exam_fee_minor, 'duration', cl.duration)
             ORDER BY cl.ordering, cl.id)
           FROM course_level cl WHERE cl.course_id = m.id AND cl.is_active), '[]'::jsonb) AS levels`
      : '';
    return this.db.query(
      `SELECT m.*, p.name AS parent_name${levels} FROM ${t} m LEFT JOIN ${parent} p ON p.id = m.parent_id
        WHERE ${where.join(' AND ')}
        ORDER BY m.sort_order, m.name`, params,
    );
  }

  async create(type: string, dto: MasterDto, actorId: number) {
    if (!dto?.name) throw new BadRequestException('name is required');
    const t = this.table(type);
    const org = await this.db.one<{ id: string }>(`SELECT id FROM organisation ORDER BY id LIMIT 1`);
    const rows = await this.db.query(
      `INSERT INTO ${t} (org_id, name, code, sort_order, meta, parent_id, is_active, created_by)
       VALUES ($1,$2,$3,COALESCE($4,(SELECT COALESCE(MAX(sort_order),-1)+1 FROM ${t})),$5,$6,COALESCE($7, TRUE),$8) RETURNING *`,
      [Number(org!.id), dto.name.trim(), dto.code ?? null, dto.sort_order ?? null,
        JSON.stringify(dto.meta ?? {}), dto.parent_id ?? null, dto.is_active ?? null, actorId],
    );
    if (type === 'course') await this.relinkLeadCourses();
    if (type === 'level') await this.addLevelToCoursesSafely(rows[0]);
    return rows[0];
  }

  /**
   * FB-2026-014 (client's 15 Nov document, point 4) — "if we create any level from master by selecting
   * course then level should be shown in course management in same course." A Level saved here with
   * course(s) picked (meta.course_ids, or the older single meta.course_id) is ADDED to each of those
   * courses' Levels (course_level), with the master's fee and duration. Additive only: a course that
   * already has that level keeps its own row and fee (it may have been priced per course), and taking
   * a course off the master never removes a level an enrolment may use. Inactive levels add nothing.
   */
  /** The level itself is already saved — a failure adding it to a course must not turn the save into an error. */
  private async addLevelToCoursesSafely(row: any) {
    try { await this.addLevelToCourses(row); } catch (e) { this.log.warn(`level ${row?.id} not added to its courses: ${(e as Error).message}`); }
  }

  async addLevelToCourses(row: any): Promise<number> {
    if (!row || row.is_active === false) return 0;
    const meta = (typeof row.meta === 'string' ? JSON.parse(row.meta) : row.meta) ?? {};
    const ids = [...new Set([...(Array.isArray(meta.course_ids) ? meta.course_ids : []), meta.course_id]
      .map(Number).filter((n) => Number.isInteger(n) && n > 0))];
    const name = String(row.name ?? '').trim();
    if (!ids.length || !name) return 0;
    const fee = Number(meta.fee);
    const feeMinor = Number.isFinite(fee) && fee > 0 ? Math.round(fee * 100) : 0;
    const added = await this.db.query(
      `INSERT INTO course_level (org_id, course_id, code, fee_minor, duration, ordering)
       SELECT c.org_id, c.id, $2::varchar, $3::bigint, $4::text,
              COALESCE((SELECT MAX(cl.ordering) + 1 FROM course_level cl WHERE cl.course_id = c.id), 0)
         FROM m_course c
        WHERE c.id = ANY($1::bigint[]) AND c.deleted_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM course_level cl WHERE cl.course_id = c.id AND lower(cl.code) = lower($2::varchar))
       RETURNING id`,
      [ids, name.slice(0, 64), feeMinor, meta.duration ? String(meta.duration) : null]);
    return added.length;
  }

  /**
   * Client 10 Nov 2026 (point 2) — a new course, or a new Custom name on one, links every lead whose
   * Facebook / import course text now matches it. Best-effort: never fails the course save.
   */
  private async relinkLeadCourses() {
    try { await rematchLeadCourses(this.db); } catch { /* the save already succeeded */ }
  }

  async update(type: string, id: number, dto: Partial<MasterDto> & { is_active?: boolean }) {
    const t = this.table(type);
    const sets: string[] = [];
    const params: unknown[] = [];
    const set = (col: string, val: unknown) => { params.push(val); sets.push(`${col} = $${params.length}`); };
    if (dto.name !== undefined) set('name', dto.name);
    if (dto.code !== undefined) set('code', dto.code);
    if (dto.sort_order !== undefined) set('sort_order', dto.sort_order);
    if (dto.meta !== undefined) set('meta', JSON.stringify(dto.meta));
    if (dto.parent_id !== undefined) set('parent_id', dto.parent_id);
    if (dto.is_active !== undefined) set('is_active', dto.is_active);
    if (!sets.length) throw new BadRequestException('nothing to update');
    params.push(id);
    const rows = await this.db.query(
      `UPDATE ${t} SET ${sets.join(', ')}, updated_at = now() WHERE id = $${params.length} AND deleted_at IS NULL RETURNING *`, params,
    );
    if (!rows.length) throw new NotFoundException(`${type} #${id} not found`);
    if (type === 'course') await this.relinkLeadCourses();
    if (type === 'level') await this.addLevelToCoursesSafely(rows[0]);
    return rows[0];
  }

  /** Deactivate (soft delete) — masters are never hard-deleted (leads may reference them). */
  deactivate(type: string, id: number) {
    return this.update(type, id, { is_active: false });
  }
}
