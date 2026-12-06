import { BadRequestException, Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { CreateLeadDto, LeadsService } from './leads.service';
import { CreateFollowUpDto, FollowUpsService } from './followups.service';
import { LeadMergeService } from '../ingestion/merge.service';
import { ScopeEnforcerService } from '../rbac/scope-enforcer.service';
import { CurrentScope, CurrentUser, RequirePermission, ScopedEntity } from '../rbac/rbac.decorators';
import { ResolvedScope } from '../rbac/rbac.types';

type U = { id: number };
const num = (v?: string) => (v != null && v !== '' ? Number(v) : undefined);
const first = (v?: string | string[]) => (Array.isArray(v) ? v[0] : v);
const flag = (v?: string | string[]) => { const x = first(v); return x === '1' || x === 'true'; };
// Multi-select query params (client, Aug 2026): accept CSV ("1,2,3") OR repeated keys, keep
// only positive ints, dedupe. Whitelisted band variant for the score-band filter.
const nums = (v?: string | string[]): number[] | undefined => {
  if (v == null) return undefined;
  const parts = (Array.isArray(v) ? v : [v]).flatMap((x) => String(x).split(','));
  const out = [...new Set(parts.map((x) => Number(String(x).trim())).filter((n) => Number.isInteger(n) && n > 0))];
  return out.length ? out : undefined;
};
const bandsOf = (v?: string | string[]): string[] | undefined => {
  if (v == null) return undefined;
  const parts = (Array.isArray(v) ? v : [v]).flatMap((x) => String(x).split(','));
  const out = [...new Set(parts.map((x) => String(x).trim().toLowerCase()).filter((b) => b === 'hot' || b === 'warm' || b === 'cold'))];
  return out.length ? out : undefined;
};
// Shared parse of the Leads list/select filters so list() and selectIds() can never drift on
// which params they honour (multi-select ids, band, hierarchy, date range, follow-up, flags).
function parseLeadFilters(q: Record<string, string | string[]>) {
  return {
    branch_id: num(first(q.branch_id)), vertical_id: num(first(q.vertical_id)), pipeline_id: num(first(q.pipeline_id)),
    campaign_id: num(first(q.campaign_id)), stage_id: num(first(q.stage_id)), status_id: num(first(q.status_id)),
    owner_id: num(first(q.owner_id)), source_id: num(first(q.source_id)), temperature: first(q.temperature) || undefined,
    // Multi-select arrays (OR within, AND across) — singular params above still work.
    branch_ids: nums(q.branch_ids), vertical_ids: nums(q.vertical_ids), pipeline_ids: nums(q.pipeline_ids),
    campaign_ids: nums(q.campaign_ids), status_ids: nums(q.status_ids), owner_ids: nums(q.owner_ids),
    source_ids: nums(q.source_ids), stage_ids: nums(q.stage_ids), bands: bandsOf(q.bands),
    call_disposition_ids: nums(q.call_disposition_ids), call_disposition_id: num(first(q.call_disposition_id)),
    created_from: first(q.created_from) || undefined, created_to: first(q.created_to) || undefined,
    sla_breached: flag(q.sla_breached), flagged: flag(q.flagged), red_flagged: flag(q.red_flagged), duplicate: flag(q.duplicate),
    paused: flag(q.paused), won: flag(q.won), lost: flag(q.lost), unassigned: flag(q.unassigned),
    followup: (first(q.followup) as any) || undefined, fu_from: first(q.fu_from) || undefined, fu_to: first(q.fu_to) || undefined,
    q: first(q.q) || undefined,
  };
}

@Controller('leads')
export class LeadsController {
  constructor(
    private readonly leads: LeadsService,
    private readonly merge: LeadMergeService,
    private readonly enforcer: ScopeEnforcerService,
  ) {}

  @Get() @RequirePermission('lead.read')
  list(@CurrentScope() s: ResolvedScope, @Query() q: Record<string, string | string[]>) {
    return this.leads.list(s, {
      ...parseLeadFilters(q),
      sort: first(q.sort) || undefined,
      limit: num(first(q.limit)), offset: num(first(q.offset)),
    });
  }

  /** Scoped dashboard numbers: KPIs, per-stage counts, 14-day series, follow-up counters. */
  @Get('summary') @RequirePermission('lead.read')
  summary(@CurrentScope() s: ResolvedScope, @CurrentUser() u: U, @Query() q: Record<string, string | string[]>) {
    // Campaign module (dev/131, task #213 item 2): an optional Lead Counsellor (owner) filter
    // narrows the rolled-up KPI cards (Won / Lost / Revenue / Active / Closed) the same way the
    // clickable lead-count link narrows the leads list. No owner_ids => unchanged scope-only cards.
    return this.leads.summary(s, u.id, nums(q.owner_ids));
  }

  // Bulk actions — "select all matching filter": just the in-scope ids for the current
  // filters (capped), so the UI can bulk-act over the whole filtered set, not one page.
  // Declared BEFORE @Get(':id') so 'select-ids' is not swallowed by the id route.
  /** EXPORT (client request, Aug 2026) — the CURRENT filtered + scoped Leads set (up to the bulk
   *  cap) so the UI can download a CSV of the whole filtered result, not just the visible page. */
  @Get('export') @RequirePermission('lead.read')
  exportRows(@CurrentScope() s: ResolvedScope, @Query() q: Record<string, string | string[]>) {
    return this.leads.exportRows(s, parseLeadFilters(q));
  }

  /** client 11 Nov 2026 — SEARCH ANY LEAD (lead.search, separate from lead.read): find a lead by
   *  name / phone / email across the lead.search scope even if it belongs to someone else. Each
   *  hit says whether it is inside the caller's own lead.read scope (open it) or not (peek only). */
  @Get('search-all') @RequirePermission('lead.search')
  searchAll(@CurrentScope() s: ResolvedScope, @Query('q') q: string, @Req() req: any) {
    return this.leads.searchAll(s, String(q ?? ''), req.userGrants);
  }

  @Get('select-ids') @RequirePermission('lead.read')
  selectIds(@CurrentScope() s: ResolvedScope, @Query() q: Record<string, string | string[]>) {
    return this.leads.selectIds(s, parseLeadFilters(q));
  }

  // ---- BULK actions over a selected/filtered set (client request, Jul 2026) --------------
  // Declared BEFORE the `:id/...` routes so `/leads/bulk/...` is not matched as `:id='bulk'`.
  // Each is RBAC-gated by permission AND per-lead record scope (skipped leads are reported).

  /** Transfer ALL selected leads to a Branch/Vertical/Campaign (owner_mode keep|distribute). */
  @Post('bulk/transfer') @RequirePermission('lead.transfer')
  bulkTransfer(@Body() dto: { lead_ids?: number[] } & Record<string, unknown>, @CurrentUser() u: U, @CurrentScope() s: ResolvedScope) {
    return this.leads.bulkTransfer(dto?.lead_ids, dto ?? {}, u.id, s);
  }

  /** Reassign ALL selected leads to one active, in-scope user. */
  @Post('bulk/reassign') @RequirePermission('lead.assign')
  bulkReassign(@Body() dto: { lead_ids?: number[]; to_user_id?: number; note?: string }, @CurrentUser() u: U, @CurrentScope() s: ResolvedScope) {
    // FB-2026-027 — optional remark, kept on each lead's 'assign' timeline row.
    return this.leads.bulkReassign(dto?.lead_ids, Number(dto?.to_user_id), u.id, s, dto?.note);
  }

  /** Pause ALL selected leads (park out of distribution + SLA/escalation sweeps). */
  @Post('bulk/pause') @RequirePermission('lead.update')
  bulkPause(@Body() dto: { lead_ids?: number[] }, @CurrentUser() u: U, @CurrentScope() s: ResolvedScope) {
    return this.leads.bulkSetPaused(dto?.lead_ids, true, u.id, s);
  }

  /** Resume ALL selected leads. */
  @Post('bulk/resume') @RequirePermission('lead.update')
  bulkResume(@Body() dto: { lead_ids?: number[] }, @CurrentUser() u: U, @CurrentScope() s: ResolvedScope) {
    return this.leads.bulkSetPaused(dto?.lead_ids, false, u.id, s);
  }

  /** Impact preview for a BULK delete — aggregate child-record counts for the in-scope selection
   *  ("Delete N leads? (X child records affected)"). Mirrors the single-lead /impact. */
  @Post('bulk/delete-impact') @RequirePermission('lead.delete')
  bulkDeleteImpact(@Body() dto: { lead_ids?: number[] }, @CurrentUser() u: U, @CurrentScope() s: ResolvedScope) {
    return this.leads.bulkDeleteImpact(dto?.lead_ids, u.id, s);
  }

  /** Soft-delete ALL selected in-scope leads (registry soft delete -> Deleted Items, restorable).
   *  Out-of-scope ids skipped; per-record audit; idempotent; a paused/flagged lead can be deleted. */
  @Post('bulk/delete') @RequirePermission('lead.delete')
  bulkDelete(@Body() dto: { lead_ids?: number[] }, @CurrentUser() u: U, @CurrentScope() s: ResolvedScope) {
    return this.leads.bulkDelete(dto?.lead_ids, u.id, s);
  }

  /** client 11 Nov 2026 — read-only summary of a lead found by "search any lead". */
  @Get(':id/peek') @RequirePermission('lead.search') @ScopedEntity('lead')
  peek(@Param('id', ParseIntPipe) id: number) { return this.leads.peek(id); }

  @Get(':id') @RequirePermission('lead.read') @ScopedEntity('lead')
  get(@Param('id', ParseIntPipe) id: number) { return this.leads.get(id); }

  @Get(':id/activities') @RequirePermission('lead.read') @ScopedEntity('lead')
  activities(@Param('id', ParseIntPipe) id: number) { return this.leads.activities(id); }

  /** Calling CRM (dev/139) — log a call disposition on a lead (the lightweight "Log disposition"
   *  control on the leads list / detail). Sets last_call_disposition_id + timestamp + a timeline row. */
  @Post(':id/call-disposition') @RequirePermission('lead.update') @ScopedEntity('lead')
  logCallDisposition(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: { call_disposition_id?: number | null; note?: string | null },
    @CurrentUser() u: U,
  ) {
    return this.leads.logCallDisposition(id, dto ?? {}, u.id);
  }

  @Post() @RequirePermission('lead.create')
  create(@Body() dto: CreateLeadDto, @CurrentUser() u: U, @CurrentScope() s: ResolvedScope) {
    return this.leads.create(dto, u.id, s);
  }

  @Patch(':id') @RequirePermission('lead.update') @ScopedEntity('lead')
  update(
    @Param('id', ParseIntPipe) id: number, @Body() dto: Record<string, unknown>,
    @CurrentUser() u: U, @CurrentScope() s: ResolvedScope,
  ) {
    return this.leads.update(id, dto, u.id, s);
  }

  // FB-2026-024 (client, 30 Nov 2026) — the lead's WORKING fields (temperature, priority,
  // status, next follow-up, tags and the call disposition) are open to EVERY user who can see
  // the lead, so a counsellor works the lead without being handed `lead.update`; name / phone /
  // source / the Branch › Vertical path stay behind lead.update. Same rule as History/notes.
  // The service whitelists the keys, so nothing else in the body can be saved from here.
  @Patch(':id/work-fields') @RequirePermission('lead.read') @ScopedEntity('lead')
  updateWorkFields(
    @Param('id', ParseIntPipe) id: number, @Body() dto: Record<string, unknown>,
    @CurrentUser() u: U, @CurrentScope() s: ResolvedScope,
  ) {
    return this.leads.updateWorkFields(id, dto ?? {}, u.id, s);
  }

  // UAT-R3 #23 — reassign a lead's owner. Gated on `lead.assign` (a manager giving a lead
  // to someone), distinct from `lead.update`. Writes the 'assign' activity + audit entry.
  @Post(':id/reassign') @RequirePermission('lead.assign') @ScopedEntity('lead')
  reassign(
    // FB-2026-027 — `note` is the remark typed at re-assign; it rides on the 'assign' row.
    @Param('id', ParseIntPipe) id: number, @Body() dto: { owner_id?: number; note?: string },
    @CurrentUser() u: U, @CurrentScope() s: ResolvedScope,
  ) {
    return this.leads.reassign(id, Number(dto?.owner_id), u.id, s, dto?.note);
  }

  // Users row action #7 — BULK reassign: move EVERY lead owned by from_user_id to
  // to_user_id (active, in-scope). Gated on `lead.assign` like the single reassign.
  @Post('reassign-all') @RequirePermission('lead.assign')
  reassignAll(
    @Body() dto: { from_user_id?: number; to_user_id?: number },
    @CurrentUser() u: U, @CurrentScope() s: ResolvedScope,
  ) {
    return this.leads.reassignAllOwned(Number(dto?.from_user_id), Number(dto?.to_user_id), u.id, s);
  }

  // Single-lead TRANSFER — move THIS lead to another Branch/Vertical/(Pipeline)/Campaign.
  // Gated on `lead.transfer`; :id checked by @ScopedEntity, the TARGET campaign by the
  // service (assertRefInScope). Declared AFTER the `bulk/*` routes above.
  @Post(':id/transfer') @RequirePermission('lead.transfer') @ScopedEntity('lead')
  transfer(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: { campaign_id?: number; source_id?: number; owner_mode?: 'keep' | 'distribute' | 'manual'; owner_id?: number } & Record<string, unknown>,
    @CurrentUser() u: U, @CurrentScope() s: ResolvedScope,
  ) {
    return this.leads.transfer(id, dto ?? {}, u.id, s);
  }

  // Client 10 Nov 2026 — History (notes) is open to EVERY user who can see the lead; editing the
  // lead's details stays behind lead.update. The lead itself is still record-scoped.
  @Post(':id/notes') @RequirePermission('lead.read') @ScopedEntity('lead')
  addNote(@Param('id', ParseIntPipe) id: number, @Body() body: { note: string }, @CurrentUser() u: U) {
    return this.leads.addNote(id, body?.note, u.id);
  }

  // ---- RED FLAG (client request, Aug 2026) --------------------------------
  // Gated on `lead.flag` (a dedicated permission granted to every role that can update a
  // lead — migration 043); the lead itself is record-scoped by @ScopedEntity.

  /** The red-flag conversation for a lead — read needs only lead.read. */
  @Get(':id/red-flags') @RequirePermission('lead.read') @ScopedEntity('lead')
  redFlags(@Param('id', ParseIntPipe) id: number) { return this.leads.redFlags(id); }

  /** Raise a red flag with a remark (sets the flagged state, logs the timeline). */
  @Post(':id/red-flag') @RequirePermission('lead.flag') @ScopedEntity('lead')
  addRedFlag(@Param('id', ParseIntPipe) id: number, @Body() body: { remark?: string }, @CurrentUser() u: U) {
    return this.leads.addRedFlag(id, String(body?.remark ?? ''), u.id);
  }

  /** Clear the red-flagged STATE (keeps the remark thread as history). */
  @Post(':id/red-flag/clear') @RequirePermission('lead.flag') @ScopedEntity('lead')
  clearRedFlag(@Param('id', ParseIntPipe) id: number, @CurrentUser() u: U) {
    return this.leads.clearRedFlag(id, u.id);
  }

  // ---- duplicates & merge (NeoDove §4) ------------------------------------
  // RBAC: reading the panel needs lead.read; merging needs lead.merge, and BOTH
  // leads must be inside the caller's record scope — :id via @ScopedEntity and
  // the other one via the STRICT enforcer (out of scope -> 404, no oracle).

  /** "This lead is a duplicate of X" · "N duplicates of this lead" · merge history + diffs. */
  @Get(':id/duplicates') @RequirePermission('lead.read') @ScopedEntity('lead')
  duplicates(@Param('id', ParseIntPipe) id: number, @CurrentScope() s: ResolvedScope) {
    return this.merge.duplicatesFor(id, s);
  }

  /** What a merge WOULD change — the diff the modal renders before the user commits. */
  @Get(':id/merge-preview') @RequirePermission('lead.merge') @ScopedEntity('lead')
  async mergePreview(
    @Param('id', ParseIntPipe) id: number, @Query('from') from: string,
    @CurrentScope() s: ResolvedScope, @CurrentUser() u: U,
  ) {
    const sourceId = Number(from);
    if (!Number.isFinite(sourceId) || sourceId <= 0) throw new BadRequestException('from (source lead id) is required');
    await this.enforcer.assertInScope(s, 'lead', sourceId, u.id);
    return this.merge.preview(id, sourceId);
  }

  /** Merge `from_lead_id` INTO :id — the target survives, the source becomes a tombstone. */
  @Post(':id/merge') @RequirePermission('lead.merge') @ScopedEntity('lead')
  async mergeLeads(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { from_lead_id: number; reopen?: boolean },
    @CurrentScope() s: ResolvedScope, @CurrentUser() u: U,
  ) {
    const sourceId = Number(body?.from_lead_id);
    if (!Number.isFinite(sourceId) || sourceId <= 0) throw new BadRequestException('from_lead_id is required');
    await this.enforcer.assertInScope(s, 'lead', sourceId, u.id);
    return this.merge.mergeLeads(id, sourceId, u.id, body?.reopen === true);
  }
}

@Controller('follow-ups')
export class FollowUpsController {
  constructor(private readonly fu: FollowUpsService) {}

  @Get() @RequirePermission('followup.read')
  list(@CurrentScope() s: ResolvedScope, @CurrentUser() u: U, @Query() q: Record<string, string | string[]>) {
    const strs = (v?: string | string[]): string[] | undefined => {
      if (v == null) return undefined;
      const parts = (Array.isArray(v) ? v : [v]).flatMap((x) => String(x).split(','));
      const out = [...new Set(parts.map((x) => String(x).trim()).filter(Boolean))];
      return out.length ? out : undefined;
    };
    return this.fu.list(s, {
      lead_id: num(first(q.lead_id)), owner_id: num(first(q.owner_id)), status: first(q.status) || undefined,
      due: (first(q.due) as 'today' | 'overdue' | 'upcoming') || undefined,
      mine: flag(q.mine), limit: num(first(q.limit)),
      view: (first(q.view) as 'assigned' | 'reported') || undefined,
      priority: (first(q.priority) as 'low' | 'medium' | 'high') || undefined,
      branch_id: num(first(q.branch_id)), vertical_id: num(first(q.vertical_id)),
      pipeline_id: num(first(q.pipeline_id)), campaign_id: num(first(q.campaign_id)),
      // Multi-select arrays (client UAT, Aug 2026) — same treatment as the Leads list.
      branch_ids: nums(q.branch_ids), vertical_ids: nums(q.vertical_ids),
      pipeline_ids: nums(q.pipeline_ids), campaign_ids: nums(q.campaign_ids),
      owner_ids: nums(q.owner_ids), type_ids: nums(q.type_ids), disposition_ids: nums(q.disposition_ids),
      priorities: strs(q.priorities), statuses: strs(q.statuses),
      from: first(q.from) || undefined, to: first(q.to) || undefined,
      done_from: first(q.done_from) || undefined, done_to: first(q.done_to) || undefined,   // FB-2026-016
      // Follow-up date filter (client #3) — preset window on the DUE date + optional custom range.
      followup: (first(q.followup) as any) || undefined, fu_from: first(q.fu_from) || undefined, fu_to: first(q.fu_to) || undefined,
      // Today's Follow-ups KPI card → its filtered list (client Aug 2026).
      bucket: first(q.bucket) || undefined,
      // MY TASK overhaul (dev/133) — task-specific filters + card→list.
      task_status: first(q.task_status) || undefined, task_statuses: strs(q.task_statuses),
      entity_type: first(q.entity_type) || undefined, card: first(q.card) || undefined,
    }, u.id);
  }

  @Get('summary') @RequirePermission('followup.read')
  summary(@CurrentScope() s: ResolvedScope, @CurrentUser() u: U) { return this.fu.summary(s, u.id); }

  // 8-bucket KPI strip for the Today's Follow-ups screen (client Aug 2026). Scope-enforced, IST.
  @Get('stats') @RequirePermission('followup.read')
  stats(@CurrentScope() s: ResolvedScope, @CurrentUser() u: U) { return this.fu.stats(s, u.id); }

  // MY TASK overhaul (dev/133) — Related-To record picker: GET /follow-ups/entity-search?type=&q=
  @Get('entity-search') @RequirePermission('followup.read')
  entitySearch(@Query('type') type: string, @Query('q') q: string, @Query('limit') limit?: string) {
    return this.fu.entitySearch(type, q, num(limit ?? undefined));
  }

  @Post() @RequirePermission('followup.create')
  create(@Body() dto: CreateFollowUpDto, @CurrentUser() u: U, @CurrentScope() s: ResolvedScope) {
    return this.fu.create(dto, u.id, s);
  }

  @Patch(':id') @RequirePermission('followup.update') @ScopedEntity('follow_up')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: Partial<CreateFollowUpDto> & { status?: string; complete?: boolean },
    @CurrentUser() u: U, @CurrentScope() s: ResolvedScope,
  ) {
    return this.fu.update(id, dto, u.id, s);
  }

  // DELETE /follow-ups/:id now lives in SoftDeleteController (central registry:
  // impact preview + deleted_at/deleted_by + restore).
}
