/**
 * ADMINISTRATION › SETTINGS › FINANCE — retired 16 Dec 2026.
 *
 * Gopal: "remove this — only Discount Master would apply everywhere … put approval in Discount
 * Master, everything should be linked with Discount Master". The discount / scholarship /
 * capping-limit form that lived here is gone: every discount (enrolment, convert, Add level,
 * quotation, invoice) is now limited by the Discount Master rule for its branch / vertical /
 * course / level, and each rule names who may approve going above it. Migration 148 moved the
 * old org-wide 20% into the Discount Master as an "All branches" rule.
 *
 * The menu entry is removed; this component stays only so an old bookmark lands on a pointer
 * instead of an empty page.
 */
import { useContext } from 'react';
import { Ic } from './icons';
import { ScreenCtx } from './dyn';

export function FinanceSettings() {
  // read at render time (never at module level — dyn.tsx imports this file back)
  const screen = useContext(ScreenCtx);
  return (
    <div className="card" data-testid="finance-settings-moved">
      <div className="card-head"><h3><Ic k="rupee" />Discount limits have moved</h3></div>
      <div className="card-pad">
        <p style={{ marginTop: 0 }}>
          Discount limits and who approves going above them are now set in one place:
          <b> Finance › Discount Master</b>. Each rule sets a maximum % and/or ₹ for all branches or one
          branch, vertical, course or level, and names the roles that can approve more.
        </p>
        <button className="btn primary" onClick={() => screen?.go('finance', 'discounts')} data-testid="finance-settings-open-dm">
          <Ic k="rupee" />Open Discount Master
        </button>
      </div>
    </div>
  );
}

export default FinanceSettings;
