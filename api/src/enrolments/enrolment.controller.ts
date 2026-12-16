import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { CurrentScope, CurrentUser, RequirePermission } from '../rbac/rbac.decorators';
import { ResolvedScope } from '../rbac/rbac.types';
import { EnrolmentService, PAYMENT_PLANS, PLAN_LABELS } from './enrolment.service';
import { ApprovalService } from './approval.service';

interface Me { id: number; name: string }

/** Performance & Conversion › Sale Closure. Every route carries @RequirePermission. */
@Controller('enrolments')
export class EnrolmentController {
  constructor(
    private readonly svc: EnrolmentService,
    private readonly approvals: ApprovalService,
  ) {}

  @Get()
  @RequirePermission('enrolment.read')
  list(@CurrentScope() scope: ResolvedScope, @Query() q: any) {
    return this.svc.list(scope, {
      status: q?.status, q: q?.q, from: q?.from, to: q?.to,
      lead_id: q?.lead_id ? Number(q.lead_id) : undefined,
      origin: q?.origin,
      trainer_ids: q?.trainer_id ? String(q.trainer_id).split(',').map(Number).filter(Boolean) : undefined,
      limit: q?.limit ? Number(q.limit) : undefined,
    });
  }

  @Get('summary')
  @RequirePermission('enrolment.read')
  summary(@CurrentScope() scope: ResolvedScope) {
    return this.svc.summary(scope);
  }

  /** The form's option lists + whether approvals are on, in one call. */
  /** Fee cards for the selected date range (client 4 Sep) — Collected, Outstanding, Overdue,
   *  Due Today, Collection Rate, average discount. ?from&to (default this month), ?origin. */
  @Get('fee-cards')
  @RequirePermission('enrolment.read')
  feeCards(@CurrentScope() scope: ResolvedScope, @Query() q: any) {
    return this.svc.feeCards(scope, { from: q?.from, to: q?.to, origin: q?.origin });
  }

  @Get('meta')
  @RequirePermission('enrolment.read')
  async meta() {
    const policy = await this.approvals.policy();
    return {
      payment_plans: PAYMENT_PLANS.map((k) => ({ key: k, label: PLAN_LABELS[k] })),
      approvals: {
        enabled: policy.enabled,
        steps: (policy.steps ?? []).filter((s) => s.enabled).map((s) => ({ key: s.key, label: s.label })),
      },
    };
  }

  /** THE APPROVAL QUEUE — scoped. `enrolment.approve` is Branch/Vertical Manager + admins. */
  @Get('approvals')
  @RequirePermission('enrolment.approve')
  queue(@CurrentScope() scope: ResolvedScope, @Query('status') status?: string,
    @Query('from') from?: string, @Query('to') to?: string) {
    // FB-2026-061 — the client's date-wise filter on when approval was requested.
    return this.approvals.queue(scope, { status, from, to });
  }

  /** The approval POLICY. Read is wide (a counsellor should know his sale needs a nod). */
  @Get('approval-policy')
  @RequirePermission('enrolment.read')
  policy() {
    return this.approvals.policy();
  }

  /** …but only an admin flips it. `settings.update` = Super/Org Admin (migration 026). */
  @Post('approval-policy')
  @RequirePermission('settings.update')
  setPolicy(@Body() dto: any, @CurrentUser() me: Me) {
    return this.approvals.setPolicy(dto, Number(me.id));
  }

  @Post('approvals/:id/approve')
  @RequirePermission('enrolment.approve')
  async approve(@Param('id', ParseIntPipe) id: number, @Body() dto: any, @CurrentUser() me: Me, @CurrentScope() scope: ResolvedScope) {
    const d = await this.approvals.decide(id, true, dto?.note ?? null, me, scope);
    return this.svc.settleApproval(d.entity_id, true, Number(me.id));
  }

  @Post('approvals/:id/reject')
  @RequirePermission('enrolment.approve')
  async rejectApproval(@Param('id', ParseIntPipe) id: number, @Body() dto: any, @CurrentUser() me: Me, @CurrentScope() scope: ResolvedScope) {
    const d = await this.approvals.decide(id, false, dto?.note ?? null, me, scope);
    return this.svc.settleApproval(d.entity_id, false, Number(me.id));
  }

  /* -------- OVER-CAP DISCOUNT APPROVAL (dev/103) — Discount Master enforcement -------- */

  /** The pending over-limit discount queue — scoped, and only the rows whose Discount Master
   *  rule names one of the caller's roles under "Approved by" (16 Dec 2026). */
  @Get('discount-approvals')
  @RequirePermission('discount.read')
  discountQueue(@CurrentScope() scope: ResolvedScope, @CurrentUser() me: Me) {
    return this.svc.pendingDiscountApprovals(scope, Number(me.id));
  }

  /** APPROVE the over-cap discount → the full requested discount applies + Net/Due recompute. */
  @Post(':id/discount/approve')
  @RequirePermission('discount.read')
  approveDiscount(@Param('id', ParseIntPipe) id: number, @Body() dto: any, @CurrentUser() me: Me, @CurrentScope() scope: ResolvedScope) {
    return this.svc.approveDiscount(id, dto, me, scope);
  }

  /** REJECT the over-cap discount → the discount stays at the cap (remarks required). */
  @Post(':id/discount/reject')
  @RequirePermission('discount.read')
  rejectDiscount(@Param('id', ParseIntPipe) id: number, @Body() dto: any, @CurrentUser() me: Me, @CurrentScope() scope: ResolvedScope) {
    return this.svc.rejectDiscount(id, dto, me, scope);
  }

  /* -------- ADMISSION JOURNEY (migration 075) — the intake funnel + gates -------- */

  /** APPROVE — authorized person only (admission.approve → 403 without). Validates payment +
   *  invoice exist (400 otherwise) then moves the stage to `approved`. */
  @Post(':id/admission/approve')
  @RequirePermission('admission.approve')
  approveAdmission(@Param('id', ParseIntPipe) id: number, @Body() dto: any, @CurrentUser() me: Me, @CurrentScope() scope: ResolvedScope) {
    return this.svc.approveAdmission(id, dto, me, scope);
  }

  /** CONFIRM — record the student's confirmation (student_confirmed_via required). From `approved`. */
  @Post(':id/admission/confirm')
  @RequirePermission('student.update')
  confirmAdmission(@Param('id', ParseIntPipe) id: number, @Body() dto: any, @CurrentUser() me: Me, @CurrentScope() scope: ResolvedScope) {
    return this.svc.confirmAdmission(id, dto, me, scope);
  }

  /** ADMIT — convert to admission. From `student_confirmed`. */
  @Post(':id/admission/admit')
  @RequirePermission('student.update')
  admitAdmission(@Param('id', ParseIntPipe) id: number, @Body() dto: any, @CurrentUser() me: Me, @CurrentScope() scope: ResolvedScope) {
    return this.svc.admitAdmission(id, dto, me, scope);
  }

  /** REJECT — authorized person only (admission.approve). Remarks required. */
  @Post(':id/admission/reject')
  @RequirePermission('admission.approve')
  rejectAdmission(@Param('id', ParseIntPipe) id: number, @Body() dto: any, @CurrentUser() me: Me, @CurrentScope() scope: ResolvedScope) {
    return this.svc.rejectAdmission(id, dto, me, scope);
  }

  @Get(':id')
  @RequirePermission('enrolment.read')
  get(@Param('id', ParseIntPipe) id: number, @CurrentScope() scope: ResolvedScope) {
    return this.svc.get(id, scope);
  }

  @Post()
  @RequirePermission('enrolment.create')
  create(@Body() dto: any, @CurrentUser() me: Me, @CurrentScope() scope: ResolvedScope) {
    return this.svc.create(dto, me, scope);
  }

  @Patch(':id')
  @RequirePermission('enrolment.update')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: any, @CurrentUser() me: Me, @CurrentScope() scope: ResolvedScope) {
    return this.svc.update(id, dto, me, scope);
  }

  @Post(':id/cancel')
  @RequirePermission('enrolment.update')
  cancel(@Param('id', ParseIntPipe) id: number, @Body() dto: any, @CurrentUser() me: Me, @CurrentScope() scope: ResolvedScope) {
    return this.svc.cancel(id, dto, me, scope);
  }

  @Delete(':id')
  @RequirePermission('enrolment.delete')
  remove(@Param('id', ParseIntPipe) id: number, @CurrentUser() me: Me, @CurrentScope() scope: ResolvedScope) {
    return this.svc.remove(id, me, scope);
  }

  /** client 5 Nov (4): what deleting this enrolment will do (receipts reversed, invoice blocks). */
  @Get(':id/delete-impact')
  @RequirePermission('enrolment.delete')
  deleteImpact(@Param('id', ParseIntPipe) id: number, @CurrentScope() scope: ResolvedScope) {
    return this.svc.impactOfRemove(id, scope);
  }

  /** client 5 Nov (4): delete any enrolment, with a reason (required when money was received). */
  @Post(':id/delete')
  @RequirePermission('enrolment.delete')
  removeWithReason(@Param('id', ParseIntPipe) id: number, @Body() dto: any, @CurrentUser() me: Me, @CurrentScope() scope: ResolvedScope) {
    return this.svc.remove(id, me, scope, dto);
  }
}
