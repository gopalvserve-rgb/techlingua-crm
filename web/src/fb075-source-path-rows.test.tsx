/**
 * FB-2026-075 (client, 15 Dec 2026, Lead Source Master):
 *   "I have created this Meta source in Vikaspuri branch … now I'll do the other one, Insta, I'll do
 *    Meta … he is OVERRIDING, this branch-wise, vertical-wise separate is not creating, taking the
 *    same name again, this is the problem."
 * and, in the same recording, about the Campaigns column:
 *   "why will InstaJD come to the campaign, because the campaign will also be filtered according to
 *    this."
 *
 * Both come from ONE place: the list folded every row that shared the canonical m_source into a
 * single line, whatever Branch › Vertical › Pipeline it was created for. The rows were always in the
 * database (the API has allowed one name per path since 12 Nov) — the screen hid them.
 */
import { describe, it, expect } from 'vitest';
import { groupLeadSources } from './dyn';

// the live Vikaspuri rows (read-only, 17 Dec): two org-wide "Meta" entries on two verticals, each
// with its own per-campaign copy
const META_BCL = { id: 79, name: 'Meta', master_source_id: 1, branch_id: 40, branch_name: 'Vikaspuri', vertical_id: 38, vertical_name: 'BCL VKP', pipeline_id: 31, campaign_id: null, lead_count: 4, leads_this_month: 1 };
const META_INSTA = { id: 94, name: 'Meta', master_source_id: 1, branch_id: 40, branch_name: 'Vikaspuri', vertical_id: 39, vertical_name: 'INSTA VKP', pipeline_id: 32, campaign_id: null, lead_count: 2, leads_this_month: 2 };
const META_BCL_CAMP = { id: 82, name: 'Meta', master_source_id: 1, branch_id: 40, vertical_id: 38, pipeline_id: 31, campaign_id: 71, campaign_name: 'BCL Meta', lead_count: 0, leads_this_month: 0 };
const META_INSTA_CAMP = { id: 83, name: 'Meta', master_source_id: 1, branch_id: 40, vertical_id: 39, pipeline_id: 32, campaign_id: 72, campaign_name: 'Insta Meta', lead_count: 0, leads_this_month: 0 };

describe('FB-2026-075 — a source name per Branch › Vertical › Pipeline', () => {
  it('keeps BOTH "Meta" entries — the second one no longer disappears behind the first', () => {
    const rows = groupLeadSources([META_INSTA, META_BCL]);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.id).sort()).toEqual([79, 94]);
    expect(rows.map((r) => r.vertical_id).sort()).toEqual([38, 39]);
  });

  it('lists only that path\'s campaigns under each entry', () => {
    const rows = groupLeadSources([META_INSTA, META_BCL, META_INSTA_CAMP, META_BCL_CAMP]);
    expect(rows).toHaveLength(2);
    const bcl = rows.find((r) => r.vertical_id === 38)!;
    const insta = rows.find((r) => r.vertical_id === 39)!;
    expect(insta.campaigns).toEqual(['Insta Meta']);
    expect(bcl.campaigns).toEqual(['BCL Meta']);
  });

  it('still folds a per-campaign copy into the master entry on its own path', () => {
    const rows = groupLeadSources([META_BCL, META_BCL_CAMP]);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(79);
    expect(rows[0].members).toHaveLength(2);
    // the master row's own counts are used, not the sum (the API already counts its copies' leads)
    expect(rows[0].lead_count).toBe(4);
  });

  it('folds a copy into an "All branches" master entry when there is none on its path', () => {
    const allBranches = { id: 10, name: 'Website', master_source_id: 5, branch_id: null, vertical_id: null, pipeline_id: null, campaign_id: null, lead_count: 7 };
    const copy = { id: 11, name: 'Website', master_source_id: 5, branch_id: 40, vertical_id: 38, pipeline_id: 31, campaign_id: 73, campaign_name: 'BCL Webform', lead_count: 0 };
    const rows = groupLeadSources([allBranches, copy]);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(10);
    expect(rows[0].campaigns).toEqual(['BCL Webform']);
  });

  it('gives a campaign-only source with no master entry on its path its own line', () => {
    const copyA = { id: 87, name: 'Website', master_source_id: 5, branch_id: 40, vertical_id: 40, pipeline_id: 33, campaign_id: 75, campaign_name: 'Techno Webform', lead_count: 1, leads_this_month: 1 };
    const copyB = { id: 88, name: 'Website', master_source_id: 5, branch_id: 40, vertical_id: 39, pipeline_id: 32, campaign_id: 76, campaign_name: 'Insta Webform', lead_count: 2, leads_this_month: 0 };
    const rows = groupLeadSources([copyA, copyB]);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.vertical_id === 40)!.campaigns).toEqual(['Techno Webform']);
    expect(rows.find((r) => r.vertical_id === 39)!.campaigns).toEqual(['Insta Webform']);
    // no master row in the group, so the counts are the copy's own
    expect(rows.find((r) => r.vertical_id === 39)!.lead_count).toBe(2);
  });

  it('groups by name when a row has no canonical master id, still per path', () => {
    const a = { id: 1, name: 'Visiting', master_source_id: null, branch_id: 40, vertical_id: 38, pipeline_id: 31, campaign_id: null };
    const b = { id: 2, name: 'visiting', master_source_id: null, branch_id: 40, vertical_id: 39, pipeline_id: 32, campaign_id: null };
    const c = { id: 3, name: ' Visiting ', master_source_id: null, branch_id: 40, vertical_id: 38, pipeline_id: 31, campaign_id: null };
    const rows = groupLeadSources([a, b, c]);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.vertical_id === 38)!.members).toHaveLength(2);
  });

  it('sorts by name, then branch, then vertical, so the two Metas sit together', () => {
    const rows = groupLeadSources([META_INSTA, META_BCL, { id: 3, name: 'JustDial', master_source_id: 3, branch_id: 40, vertical_id: 38, pipeline_id: 31, campaign_id: null }]);
    expect(rows.map((r) => r.name)).toEqual(['JustDial', 'Meta', 'Meta']);
    expect(rows.slice(1).map((r) => r.vertical_name)).toEqual(['BCL VKP', 'INSTA VKP']);
  });
});
