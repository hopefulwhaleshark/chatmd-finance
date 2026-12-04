// 13-week cash forecast (direct method), built from data the dashboard already has:
//   opening = Mercury net cash today (cash − card owed)
//   inflows = open receivables (on their expected date), D2C Stripe run-rate (weekly), B2B PEPM contracts (monthly)
//   outflows = recurring vendors on their usual day (with decided cost changes applied),
//              payroll on its pay dates, variable spend spread evenly, deferred-comp repayments
// Settings live under "forecast" in config/company.json.
const DAY = 86400000;
const iso = (d) => d.toISOString().slice(0, 10);
const parse = (s) => new Date(s + 'T00:00:00Z');
const sum = (a, f = (x) => x) => a.reduce((s, x) => s + (Number(f(x)) || 0), 0);
const monthKey = (s) => s.slice(0, 7);

function dateInMonth(key, day) {
  const [y, m] = key.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${key}-${String(Math.min(Math.max(1, day), last)).padStart(2, '0')}`;
}

function build({ tre, rev, recv, cfg, today = iso(new Date()) }) {
  const fc = cfg.forecast || {};
  const weeks = fc.weeks || 13;
  // Weeks run Monday–Sunday; week 1 is the current week, counted from today.
  const t0 = parse(today);
  const monday = new Date(t0.getTime() - ((t0.getUTCDay() + 6) % 7) * DAY);
  const end = new Date(monday.getTime() + weeks * 7 * DAY - DAY);
  const endIso = iso(end);
  const months = [];
  for (let d = new Date(Date.UTC(t0.getUTCFullYear(), t0.getUTCMonth(), 1)); d <= end; d.setUTCMonth(d.getUTCMonth() + 1)) months.push(iso(d).slice(0, 7));
  const inRange = (d) => d >= today && d <= endIso;

  const flows = []; // {date, line, dir:'in'|'out', amount, label, major?}
  const add = (date, line, dir, amount, extra = {}) => { if (amount > 0.5 && inRange(date)) flows.push({ date, line, dir, amount, ...extra }); };

  // ---- Inflows
  const majorMin = fc.majorCollectionMin ?? 10000;
  const overdue = [];
  for (const r of (recv || []).filter((x) => !x.collected)) {
    let date = r.expected || today;
    if (date < today) { overdue.push(r); date = today; } // late: assume it lands this week (shown as at-risk)
    add(date, r.amount >= majorMin ? r.customer : 'Small receivables', 'in', r.amount, { major: r.amount >= majorMin, late: r.expected < today, invoice: r.invoice });
  }
  const d2cMonthly = (rev.d2cArr || 0) / 12;
  for (let w = 0; w < weeks; w++) {
    const ws = new Date(monday.getTime() + w * 7 * DAY);
    const days = [...Array(7)].map((_, i) => iso(new Date(ws.getTime() + i * DAY))).filter(inRange);
    add(days[0] || iso(ws), 'D2C sales (Stripe run-rate)', 'in', (d2cMonthly * 12 / 365) * days.length);
  }
  const b2bMonthly = rev.contracted?.b2bMonthlyMrr || 0;
  const b2bDay = fc.b2bCollectionDay ?? 15;
  // Current month's employer PEPM is already tracked as receivables, so contract cash starts next month.
  for (const m of months.slice(1)) add(dateInMonth(m, b2bDay), 'Employer PEPM (B2B contracts)', 'in', b2bMonthly);

  // ---- Outflows
  const stopped = (cfg.spendControls || []).filter((c) => c.rule === 'stopped').map((c) => c.vendor.toLowerCase());
  const lastMonthFor = (fc.useLastMonthFor || ['gusto']).map((x) => x.toLowerCase());
  const schedules = Object.fromEntries(Object.entries(fc.paySchedules || { gusto: [4, 20] }).map(([k, v]) => [k.toLowerCase(), v]));
  const ownLines = (fc.ownLines || { gusto: 'Payroll & contractors (Gusto)', smartdata: 'smartData (dev)', quarles: 'Quarles & Brady (legal)' });
  const lineFor = (name) => { const n = name.toLowerCase(); const k = Object.keys(ownLines).find((x) => n.includes(x.toLowerCase())); return k ? ownLines[k] : 'Other recurring vendors'; };
  const changeFor = (name, month) => (cfg.costChanges || []).find((c) => name.toLowerCase().includes(c.vendor.toLowerCase()) && month >= c.from);

  const recurring = (tre.recurring || []).filter((v) => !stopped.some((s) => v.name.toLowerCase().includes(s)));
  let steadyRecurring = 0;
  const lastMonth = months[months.length - 1];
  for (const v of recurring) {
    const n = v.name.toLowerCase();
    const base = lastMonthFor.some((x) => n.includes(x)) ? v.lastFullAmount || v.monthlyAvg : v.monthlyAvg;
    const sched = Object.entries(schedules).find(([k]) => n.includes(k))?.[1];
    for (const m of months) {
      const ch = changeFor(v.name, m);
      let amt = ch ? ch.newMonthly : base;
      const days = sched || [v.typicalDay];
      let dates = days.map((d) => dateInMonth(m, d));
      if (m === monthKey(today)) {
        // Current month: only what's still unpaid, spread over the pay dates still ahead
        amt = Math.max(0, amt - (v.mtdAmount || 0));
        dates = dates.filter((d) => d >= today);
        if (!dates.length && amt > 0.2 * (ch ? ch.newMonthly : base)) dates = [today]; // usual day passed but not yet paid
      }
      dates.forEach((d) => add(d, lineFor(v.name), 'out', amt / dates.length, { vendor: v.name }));
    }
    const ch = changeFor(v.name, lastMonth);
    steadyRecurring += ch ? ch.newMonthly : base;
  }
  // Cost changes for vendors not (yet) recurring, e.g. a new retainer
  for (const c of cfg.costChanges || []) {
    if (recurring.some((v) => v.name.toLowerCase().includes(c.vendor.toLowerCase()))) continue;
    for (const m of months.filter((m) => m >= c.from)) add(dateInMonth(m, 15), lineFor(c.vendor), 'out', c.newMonthly, { vendor: c.vendor });
    steadyRecurring += c.newMonthly;
  }
  // Everything else in forward gross burn that isn't a recurring vendor: spread evenly across days
  const variableMonthly = Math.max(0, (fc.variableSpendMonthly ?? (tre.forwardGross - steadyRecurring)));
  for (let w = 0; w < weeks; w++) {
    const ws = new Date(monday.getTime() + w * 7 * DAY);
    const days = [...Array(7)].map((_, i) => iso(new Date(ws.getTime() + i * DAY))).filter(inRange);
    add(days[0] || iso(ws), 'Variable & one-off spend', 'out', (variableMonthly * 12 / 365) * days.length);
  }
  // Deferred compensation repayment
  const dc = fc.deferredComp || {};
  const dcPlan = [];
  if (dc.balance && dc.startDate) {
    const n = dc.installments || 1;
    for (let i = 0; i < n; i++) {
      const d = new Date(parse(dc.startDate)); d.setUTCMonth(d.getUTCMonth() + i);
      dcPlan.push({ date: iso(d), amount: dc.balance / n });
      add(iso(d), 'Deferred-comp repayment', 'out', dc.balance / n);
    }
  }
  // Extra one-off items the CFO adds by hand: [{date, name, amount (+in / −out)}]
  for (const x of fc.manualItems || []) add(x.date, x.name, x.amount > 0 ? 'in' : 'out', Math.abs(x.amount));

  // ---- Bucket into weeks
  const lines = { in: [], out: [] };
  for (const f of flows) if (!lines[f.dir].includes(f.line)) lines[f.dir].push(f.line);
  const order = (dir, arr) => arr.sort((a, b) => sum(flows.filter((f) => f.dir === dir && f.line === b), (f) => f.amount) - sum(flows.filter((f) => f.dir === dir && f.line === a), (f) => f.amount));
  order('in', lines.in); order('out', lines.out);
  let cash = tre.netCash, cashNoMajor = tre.netCash;
  const rows = [];
  for (let w = 0; w < weeks; w++) {
    const ws = new Date(monday.getTime() + w * 7 * DAY), we = new Date(ws.getTime() + 6 * DAY);
    const s = iso(ws), e = iso(we);
    const wf = flows.filter((f) => f.date >= s && f.date <= e);
    const byLine = (dir) => Object.fromEntries(lines[dir].map((l) => [l, sum(wf.filter((f) => f.dir === dir && f.line === l), (f) => f.amount)]));
    const inflow = sum(wf.filter((f) => f.dir === 'in'), (f) => f.amount);
    const outflow = sum(wf.filter((f) => f.dir === 'out'), (f) => f.amount);
    const major = sum(wf.filter((f) => f.major), (f) => f.amount);
    const opening = cash;
    cash += inflow - outflow; cashNoMajor += inflow - major - outflow;
    const events = wf.filter((f) => f.major || (f.dir === 'out' && f.amount >= (fc.eventMin ?? 5000)) || f.line === 'Deferred-comp repayment')
      .map((f) => ({ date: f.date, name: f.vendor || f.line, amount: f.dir === 'in' ? f.amount : -f.amount, late: !!f.late }));
    rows.push({ week: w + 1, start: s, end: e, opening, in: byLine('in'), out: byLine('out'), inflow, outflow, net: inflow - outflow, closing: cash, closingNoMajor: cashNoMajor, events });
  }
  const floor = fc.cashFloor ?? 0;
  const minRow = rows.reduce((a, b) => (b.closing < a.closing ? b : a), rows[0]);
  const minRowNo = rows.reduce((a, b) => (b.closingNoMajor < a.closingNoMajor ? b : a), rows[0]);
  const majorNames = [...new Set(flows.filter((f) => f.major).map((f) => f.line))];
  const holdTriggers = (cfg.receivables || []).filter((r) => r.holdTrigger && !(recv || []).find((x) => x.invoice === r.invoice)?.collected).map((r) => ({ invoice: r.invoice, customer: r.customer, date: r.holdTrigger }));

  return {
    asOf: today, weeks, start: iso(monday), end: endIso, opening: tre.netCash, floor, lines, rows,
    totals: { inflow: sum(rows, (r) => r.inflow), outflow: sum(rows, (r) => r.outflow), major: sum(flows.filter((f) => f.major), (f) => f.amount) },
    min: { week: minRow.week, start: minRow.start, cash: minRow.closing },
    minNoMajor: { week: minRowNo.week, start: minRowNo.start, cash: minRowNo.closingNoMajor },
    belowFloor: rows.find((r) => r.closing < floor)?.start || null,
    belowFloorNoMajor: rows.find((r) => r.closingNoMajor < floor)?.start || null,
    majorNames, overdue: overdue.map((r) => ({ customer: r.customer, amount: r.amount, expected: r.expected })), holdTriggers,
    assumptions: {
      d2cMonthly, b2bMonthly, b2bDay, variableMonthly, steadyRecurring, stopped,
      payroll: recurring.filter((v) => lastMonthFor.some((x) => v.name.toLowerCase().includes(x))).map((v) => ({ name: v.name, monthly: v.lastFullAmount, days: schedules[Object.keys(schedules).find((k) => v.name.toLowerCase().includes(k))] || [v.typicalDay] })),
      deferredComp: dc.balance ? { ...dc, plan: dcPlan } : null,
      costChanges: (cfg.costChanges || []).map((c) => ({ name: c.name, from: c.from, newMonthly: c.newMonthly, status: c.status })),
    },
    notIncluded: (cfg.fundingPipeline || []).filter((p) => !/GROW license|legal-fee/i.test(p.source)).map((p) => ({ source: p.source, amount: p.amount, status: p.status })),
  };
}

module.exports = { build };
