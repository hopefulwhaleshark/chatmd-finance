/* ChatMD Finance — single-page CFO dashboard */
let D = null;
let actionFilter = 'All';
let privacy = false;
try { privacy = localStorage.getItem('privacy') === '1'; } catch {}

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n, compact = false) => {
  if (n == null || !isFinite(n)) return '—';
  const a = Math.abs(n), s = n < 0 ? '-' : '';
  if (compact || a >= 1e6) {
    if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(a >= 1e7 ? 1 : 2)}M`;
    if (a >= 1e3) return `${s}$${(a / 1e3).toFixed(a >= 1e5 ? 0 : 1)}k`;
  }
  return `${s}$${Math.round(a).toLocaleString()}`;
};
const axisMoney = (v, axis) => money(v, true);
const pct = (n, d = 1) => (n == null || !isFinite(n) ? '—' : `${(n * 100).toFixed(d)}%`);
const sens = (html) => `<span class="${privacy ? 'blur' : ''}">${html}</span>`;
const monthLabel = (k) => { const [y, m] = k.split('-'); return new Date(+y, +m - 1, 1).toLocaleString('en-US', { month: 'short' }) + (m === '01' ? ` ’${y.slice(2)}` : ''); };
const fmtDate = (s) => (s ? new Date(s + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—');
const runwayTxt = (r) => (r == null || !isFinite(r) ? 'Cash-flow +' : `${r.toFixed(1)} mo`);
const isSub = () => D.revenue.mode === 'subscription';
const L = { mrr: () => (isSub() ? 'MRR' : 'Monthly revenue (run-rate)'), arr: () => (isSub() ? 'ARR (run-rate)' : 'Annualized revenue run-rate'), mrrShort: () => (isSub() ? 'MRR' : 'Monthly rev.') };
const sevPill = (s) => `<span class="pill ${s}">${{ critical: '⛔ Critical', high: '▲ High', medium: '● Medium', info: 'ℹ Info' }[s] || s}</span>`;

const ROUTES = [
  { id: 'home', name: 'Command Center', grp: null },
  { id: 'treasury', name: 'Treasury', grp: 'Functions', fn: ['Treasury'] },
  { id: 'cashflow', name: '13-Week Cash', grp: 'Functions' },
  { id: 'fpa', name: 'FP&A', grp: 'Functions', fn: ['FP&A'] },
  { id: 'revenue', name: 'Revenue (Stripe)', grp: 'Functions', fn: ['Revenue'] },
  { id: 'accounting', name: 'Accounting', grp: 'Functions', fn: ['Accounting · AR', 'Accounting · AP', 'Accounting · Close'] },
  { id: 'tax', name: 'Tax', grp: 'Functions', fn: ['Tax'] },
  { id: 'payroll', name: 'Payroll & People', grp: 'Functions', fn: ['Payroll'] },
  { id: 'ir', name: 'Investor Relations', grp: 'Functions', fn: ['Investor Relations'] },
  { id: 'captable', name: 'Cap Table', grp: 'Functions' },
  { id: 'tasks', name: 'Tasks', grp: 'Workspace' },
  { id: 'settings', name: 'Integrations', grp: 'Workspace', fn: ['Setup'] },
];

function renderNav() {
  const cur = location.hash.slice(1) || 'home';
  let html = '', grp;
  for (const r of ROUTES) {
    if (r.grp && r.grp !== grp) { grp = r.grp; html += `<div class="grp">${grp}</div>`; }
    let badge = '';
    if (D && r.fn) {
      const items = D.actions.filter((a) => r.fn.includes(a.function));
      const hi = items.filter((a) => ['critical', 'high'].includes(a.severity)).length;
      if (hi) badge = `<span class="badge">${hi}</span>`;
      else if (items.length && r.id !== 'settings') badge = `<span class="badge med">${items.length}</span>`;
    }
    if (D && r.id === 'tasks') { const n = D.tasks.filter((t) => t.status !== 'done').length; if (n) badge = `<span class="badge med">${n}</span>`; }
    html += `<a href="#${r.id}" class="${cur === r.id ? 'active' : ''}"><span>${r.name}</span>${badge}</a>`;
  }
  $('#nav').innerHTML = html;
}

function kpi(label, value, detail = '', hero = false) {
  return `<div class="card kpi ${hero ? 'hero' : ''}"><div class="l">${label}</div><div class="v">${value}</div><div class="d">${detail}</div></div>`;
}
const card = (title, body, sub = '') => `<div class="card"><h3>${title}${sub ? `<small>${sub}</small>` : ''}</h3>${body}</div>`;
const table = (cols, rows) => `<div class="tbl-wrap"><table><thead><tr>${cols.map((c) => `<th class="${c.r ? 'r' : ''}">${c.h}</th>`).join('')}</tr></thead><tbody>${rows.length ? rows.map((r) => `<tr>${cols.map((c, i) => `<td class="${c.r ? 'r' : ''}">${r[i]}</td>`).join('')}</tr>`).join('') : `<tr><td colspan="${cols.length}" class="muted">Nothing here.</td></tr>`}</tbody></table></div>`;

function actionsList(items, withFilter = true) {
  const fns = ['All', ...new Set(D.actions.map((a) => a.function.split(' · ')[0]))];
  const shown = items.filter((a) => actionFilter === 'All' || a.function.startsWith(actionFilter));
  return (withFilter ? `<div class="filters">${fns.map((f) => `<button class="chip ${f === actionFilter ? 'on' : ''}" data-filter="${esc(f)}">${esc(f)}</button>`).join('')}</div>` : '') +
    `<div class="actions">${shown.map((a) => `<div class="action">${sevPill(a.severity)}<div><div class="t">${esc(a.title)}</div><div class="x">${esc(a.detail)}</div></div><div style="text-align:right"><div class="fn">${esc(a.function)}</div>${a.link ? `<a class="small" href="${a.link}">Open →</a>` : ''}</div></div>`).join('') || '<div class="muted" style="padding:10px 0">No action items 🎉</div>'}</div>`;
}

// Build combined MRR series (actual history + projection)
function mrrSeries(months = 12) {
  const r0 = D.revenue;
  // A partial current month would look like a collapse — plot it as the first projected point instead
  const h = r0.history.at(-1)?.partial ? r0.history.slice(0, -1) : r0.history;
  const cur = r0.history.at(-1)?.partial ? [{ month: r0.history.at(-1).month, mrr_base: r0.mrr * (1 + D.projections.scenarios.base), mrr_plan: r0.mrr * (1 + D.projections.scenarios.plan), mrr_downside: r0.mrr * (1 + D.projections.scenarios.downside), mrr_upside: r0.mrr * (1 + D.projections.scenarios.upside) }] : [];
  const rows = [...cur, ...D.projections.rows].slice(0, months);
  const labels = [...h.map((x) => monthLabel(x.month)), ...rows.map((r) => monthLabel(r.month))];
  const n = h.length;
  const actual = [...h.map((x) => x.mrr || null), ...rows.map(() => null)];
  const base = [...h.map((x, i) => (i === n - 1 ? x.mrr : null)), ...rows.map((r) => r.mrr_base)];
  const plan = [...h.map((x, i) => (i === n - 1 ? x.mrr : null)), ...rows.map((r) => r.mrr_plan)];
  const lo = [...h.map((x, i) => (i === n - 1 ? x.mrr : null)), ...rows.map((r) => r.mrr_downside)];
  const hi = [...h.map((x, i) => (i === n - 1 ? x.mrr : null)), ...rows.map((r) => r.mrr_upside)];
  return { labels, markIndex: n - 1, series: [
    { name: isSub() ? 'Actual MRR' : 'Actual monthly revenue', color: '--s1', values: actual },
    { name: 'Projected (base, downside–upside band)', color: '--s1', values: base, dash: true, band: { lo, hi } },
    { name: 'Board plan', color: '--s2', values: plan, dash: true },
  ] };
}
function cashSeries(months = 18) {
  const t = D.treasury, rows = D.projections.rows.slice(0, months);
  const labels = ['Now', ...rows.map((r) => monthLabel(r.month))];
  return { labels, series: [
    { name: 'With open receivables (base)', color: '--s1', values: [t.netCash, ...rows.map((r) => r.cash_base)] },
    { name: 'No collections', color: '--s2', values: [t.netCash, ...rows.map((r) => r.cash_noRecv)], dash: true },
  ] };
}

// ------------------------------------------------------------------ Views
const VIEWS = {
  home() {
    const t = D.treasury, r = D.revenue, p = D.projections, a = D.accounting, pay = D.payroll, tx = D.tax, ir = D.ir;
    const lastFull = t.monthly[t.monthly.length - 2];
    const openTasks = D.tasks.filter((x) => x.status !== 'done').sort((x, y) => (x.due || '9') < (y.due || '9') ? -1 : 1);
    const tile = (id, title, rows) => `<a class="card tile" href="#${id}"><h3>${title}<small>Open →</small></h3>${rows.map(([k, v]) => `<div class="row"><span>${k}</span><span class="num">${v}</span></div>`).join('')}</a>`;
    return `
    <div class="grid g6">
      ${r.contracted.arr ? kpi('Contracted ARR', money(r.contracted.arr), `MRR ${money(r.contracted.mrr)} · ${r.contracted.contracts.length} contracts`, true) : kpi(L.arr(), money(r.arr), `${pct(r.cmgr3)} MoM`, true)}
      ${kpi('Total annualized revenue', money(r.totalArr), `${money(r.totalMrr)}/mo incl. D2C run-rate ${money(r.mrr)}`, true)}
      ${kpi('Projected ARR · 12 mo', money(p.projectedArr12), `contracted + D2C @ ${pct(r.cmgr3)} MoM`, true)}
      ${kpi('Net burn / mo (forward)', sens(money(t.forwardNet)), `${money(t.avgNet)} run-rate ${t.forwardDelta ? (t.forwardDelta < 0 ? '−' : '+') + money(Math.abs(t.forwardDelta)) + ' cost changes' : ''}${p.netBurnTarget ? ' · target ' + money(p.netBurnTarget, true) : ''}`, true)}
      ${kpi('Runway', runwayTxt(t.runwayMonths), t.runwayScenarios.length > 1 ? `Cash in hand · <b>${runwayTxt(t.runwayScenarios[t.runwayScenarios.length - (t.forwardDelta ? 2 : 1)].months)}</b> with receivables` : (t.zeroCashDate ? `Zero cash ≈ ${fmtDate(t.zeroCashDate)}` : ''), true)}
      ${kpi('Net cash', sens(money(t.netCash)), `${money(t.cash, true)} Mercury${t.cardOwed ? ' − ' + money(-t.cardOwed, true) + ' card' : ''}${t.otherCash.length ? ' + other' : ''}`, true)}
    </div>
    <div class="grid g21 section">
      ${card('Action items', actionsList(D.actions), `${D.actions.length} open · auto-generated from live data`)}
      <div class="grid" style="align-content:start">
        ${card('My tasks', `<div class="actions">${openTasks.slice(0, 6).map((x) => `<div class="action" style="grid-template-columns:1fr auto"><div><div class="t">${esc(x.title)}</div><div class="x">${esc(x.function)}${x.owner ? ' · ' + esc(x.owner) : ''}</div></div><div class="fn">${x.due ? fmtDate(x.due) : ''}</div></div>`).join('') || '<div class="muted">No open tasks</div>'}</div><a href="#tasks" class="small">All tasks →</a>`, `${openTasks.length} open`)}
        ${card('Upcoming deadlines', table([{ h: 'Item' }, { h: 'Due', r: 1 }], [
          ...tx.filings.filter((f) => !f.conditional).slice(0, 4).map((f) => ({ d: f.date, t: f.name, fn: f.auto ? 'Tax · auto' : 'Tax', n: f.daysLeft })),
          ...ir.upcoming.slice(0, 2).map((e) => ({ d: e.date, t: e.title, fn: 'IR', n: e.daysLeft })),
          ...(pay.nextPayDate ? [{ d: pay.nextPayDate, t: 'Payroll run', fn: 'Payroll', n: null }] : []),
        ].sort((x, y) => (x.d < y.d ? -1 : 1)).map((x) => [`${esc(x.t)} <span class="muted small">· ${x.fn}</span>`, `${fmtDate(x.d)}${x.n != null ? `<div class="small muted">${x.n}d</div>` : ''}`])))}
      </div>
    </div>
    <div class="grid g2 section">
      ${card(`${L.mrrShort()} — actual & projected`, '<div id="c-mrr"></div>', 'hover for values')}
      ${card('Cash runway projection', '<div id="c-cash"></div>', `Zero cash — with receivables: ${p.zeroCash.base || '> 18 mo'} · without: ${p.zeroCash.noRecv || '> 18 mo'}`)}
    </div>
    <div class="grid g4 section">
      ${tile('treasury', 'Treasury', [['Net cash', sens(money(t.netCash))], ['Open receivables', money(a.receivables.filter((x) => !x.collected).reduce((s, x) => s + x.amount, 0))], ['Card balance owed', money(-t.cardOwed)], ['Stripe pending', money(t.stripeBalance.pending)]])}
      ${tile('fpa', 'FP&A', [['Last month gross burn', sens(money(lastFull.grossBurn))], ['vs. budget', p.budgetActual.length ? money(p.budgetActual.at(-1).variance) : 'no budget set'], ['Burn multiple (÷ revenue)', p.burnMultiple ? p.burnMultiple.toFixed(1) + 'x' : '—'], ['Break-even (base)', p.breakEven || '> 18 mo']])}
      ${r.contracted.arr ? tile('revenue', 'Revenue', [['Contracted ARR', money(r.contracted.arr)], ['Commercial B2B ARR', money(r.contracted.segments.find((x) => x.segment === 'Commercial B2B')?.arr || 0)], ['D2C run-rate / mo', money(r.mrr)], ['Memberships sold', `${r.memberships.count} · ${money(r.memberships.cash)}`]]) : ''}
      ${r.contracted.arr ? '' : tile('revenue', 'Revenue', isSub() ? [['Paying customers', r.customers], ['ARPA / mo', money(r.arpa)], ['Gross MRR churn (30d)', pct(r.grossMrrChurnRate)], ['Trials in flight', `${r.trials} · ${money(r.trialMrr)}`]]
        : [['Paying customers (last mo.)', r.customers], ['Avg spend / customer', money(r.arpa)], ['Repeat-purchase rate', pct(r.repeatRate, 0)], ['Failed charges (30d)', r.failedCharges30d]])}
      ${tile('accounting', 'Accounting', [['AR open', money(a.arTotal)], ['AR overdue', money(a.arOverdue)], ['AP + recurring next 30d', money(a.next30Payables)], [`${a.closeMonth} close`, pct(a.closePct, 0)]])}
      ${tile('tax', 'Tax', [['Next filing', tx.filings.find((f) => !f.conditional)?.name.split(' (')[0] || '—'], ['Days left', tx.filings.find((f) => !f.conditional)?.daysLeft ?? '—'], ['Est. R&D credit', money(tx.rdCredit)], ['Opportunities', tx.opportunities.length]])}
      ${tile('payroll', 'Payroll & People', pay.contractorStats.length ? [['People', `${pay.headcount} W-2 · ${pay.activeContractors} active contractors`], ['Contractor pay YTD', sens(money(pay.contractorYtd))], ['Monthly people cost', sens(money(pay.monthlyCost))], ['1099s needed', pay.needs1099.length]]
        : [['Headcount', `${pay.headcount} FTE + ${pay.contractors.length} contractors`], ['Annual salaries', sens(money(pay.annualSalaries))], ['Monthly payroll cost', sens(money(pay.monthlyCost))], ['Next pay date', fmtDate(pay.nextPayDate)]])}
      ${tile('ir', 'Funding & IR', [['Raised (WeFunder etc.)', money(ir.raised)], ['Pipeline sources', ir.pipeline.length], ['Fundraise signal', ir.fundraiseSignal.split(' (')[0]], ['Next', ir.upcoming[0] ? `${ir.upcoming[0].title.slice(0, 22)} · ${ir.upcoming[0].daysLeft}d` : '—']])}
      ${tile('tasks', 'Workspace', [['Open tasks', openTasks.length], ['Overdue tasks', openTasks.filter((x) => x.due && x.due < new Date().toISOString().slice(0, 10)).length], ['Data sources', Object.entries(D.sources).map(([k, v]) => `${k} ${v}`).join(' · ')], ['Last refresh', new Date(D.generatedAt).toLocaleTimeString()]])}
    </div>`;
  },
  homeAfter() {
    const m = mrrSeries(12); Charts.line($('#c-mrr'), { ...m, format: axisMoney });
    const c = cashSeries(18); Charts.line($('#c-cash'), { ...c, format: axisMoney });
  },

  treasury() {
    const t = D.treasury;
    return `
    <div class="grid g4">
      ${kpi('Net cash', sens(money(t.netCash)), `${money(t.cash)} in Mercury${t.cardOwed ? ' − ' + money(-t.cardOwed) + ' card balance' : ''}`, true)}
      ${kpi('Runway', runwayTxt(t.runwayMonths), `cash in hand → ${fmtDate(t.zeroCashDate)}${t.runwayScenarios.length > 1 ? ` · ${runwayTxt(t.runwayScenarios[t.runwayScenarios.length - (t.forwardDelta ? 2 : 1)].months)} with receivables` : ''}`)}
      ${kpi('Stripe balance', money(t.stripeBalance.available), `${money(t.stripeBalance.pending)} pending payout`)}
      ${kpi('Idle cash opportunity', money(t.idleCash), `≈ ${money(t.idleCashYield)}/yr at Treasury yield`)}
    </div>
    <div class="grid g2 section">
      ${card('Accounts', table([{ h: 'Account' }, { h: 'Type' }, { h: 'Balance', r: 1 }, { h: '% of cash', r: 1 }], [
        ...t.accounts.map((a) => [`${esc(a.name)}${a.last4 && !String(a.name).includes(a.last4) ? ` <span class="muted">••${esc(a.last4)}</span>` : ''}`, `<span class="pill neutral">${esc(a.type)}</span>`, sens(money(a.currentBalance)), pct(a.currentBalance / t.cash, 0)]),
        ...t.otherCash.map((a) => [`${esc(a.name)} <span class="muted small">manual${a.asOf ? ' · ' + esc(a.asOf) : ''}</span>`, '<span class="pill neutral">external</span>', sens(money(a.balance)), pct(a.balance / t.cash, 0)]),
        ...t.credit.map((a) => [`${esc(a.name)} <span class="muted small">owed incl. pending</span>`, '<span class="pill neutral">credit</span>', `<span class="down">${sens(money(Math.min(0, a.availableBalance)))}</span>`, '']),
        ['<b>Net cash</b>', '', `<b>${sens(money(t.netCash))}</b>`, ''],
      ]) + (t.otherCash.length ? '' : '<p class="small muted">Only Mercury balances are counted. Add cash held elsewhere (Fidelity, Capital One…) under <code>otherCash</code> in <code>config/company.json</code> to correct runway.</p>') +
        `<p class="small muted">Policy: keep ${D.plan.operatingCashMonths} months of gross burn (${money(t.targetOperating)}) in operating checking; sweep the rest to Treasury. Mercury's sweep network extends FDIC coverage beyond $250k — confirm it is enabled.</p>`)}
      ${card('Monthly cash flow (operating)', '<div id="c-flow"></div>', 'excludes internal transfers & financing')}
    </div>
    <div class="grid g2 section">
      ${card('Runway scenarios', table([{ h: 'Scenario' }, { h: 'Starting cash', r: 1 }, { h: 'Net burn / mo', r: 1 }, { h: 'Runway', r: 1 }, { h: 'Cash runs out', r: 1 }], t.runwayScenarios.map((x, i) => [i ? esc(x.name) : `<b>${esc(x.name)}</b>`, sens(money(x.cash)), money(x.burn), `<span class="${x.months < 3 ? 'down' : ''}">${runwayTxt(x.months)}</span>`, fmtDate(x.date)])) +
        `<p class="small muted">Forward burn = ${money(t.avgNet)} run-rate (avg of last 3 full months of net burn, excluding one-time items like the FDA fee) ${t.forwardDelta < 0 ? '−' : '+'} ${money(Math.abs(t.forwardDelta))} from decided cost changes. Card spend is counted when charged; the card autopay is treated as an internal transfer.</p>`, 'from today')}
      ${card('Receivables & expected inflows', table([{ h: 'Item' }, { h: 'Invoiced' }, { h: 'Expected' }, { h: 'Status' }, { h: 'Amount', r: 1 }], D.accounting.receivables.map((x) => [`${esc(x.customer)}${x.note ? `<div class="small muted">${esc(x.note)}</div>` : ''}`, fmtDate(x.invoiced), fmtDate(x.expected), x.collected ? `<span class="pill good">✓ received ${fmtDate(x.collectedOn)}</span>` : x.daysLate ? `<span class="pill high">${x.daysLate}d late</span>` : '<span class="pill medium">open</span>', money(x.amount)])) +
        '<p class="small muted">Marked received automatically when a matching deposit lands in Mercury. Edit under <code>receivables</code> in config.</p>')}
    </div>
    <div class="grid g2 section">
      ${card('Decided cost changes', table([{ h: 'Change' }, { h: 'From' }, { h: `${monthLabel(t.lastFull.month)} actual`, r: 1 }, { h: 'New / mo', r: 1 }, { h: 'Δ / mo', r: 1 }], t.costChanges.map((c) => [`${esc(c.name)}<div class="small muted">${esc(c.status || '')}</div>`, esc(c.from), money(c.base), money(c.newMonthly), `<span class="${c.delta < 0 ? 'up' : 'down'}">${c.delta < 0 ? '−' : '+'}${money(Math.abs(c.delta))}</span>`])))}
      ${card('Spend controls (leakage)', table([{ h: 'Vendor' }, { h: 'Rule' }, { h: 'Status', r: 1 }], t.spendControls.map((c) => [esc(c.vendor), `<span class="small">${esc(c.note || c.rule)}</span>`,
        c.rule === 'stopped' ? (c.breached ? `<span class="pill high">▲ ${money(c.amount)} since ${fmtDate(c.since)}</span>` : '<span class="pill good">✓ no charges</span>')
        : c.rule === 'monthlyCap' ? (c.cap == null ? `<span class="pill neutral">${money(c.amount)} MTD · set cap</span>` : `<span class="pill ${c.breached ? 'high' : 'good'}">${money(c.amount)} / ${money(c.cap)}</span>`)
        : c.active ? `<span class="pill high">HOLD${c.breached ? ' · ' + money(c.amount) + ' charged' : ''}</span>` : c.receivableOpen ? `<span class="pill medium">decide ${fmtDate(c.after)}</span>` : '<span class="pill good">✓ released</span>'])))}
    </div>
    <div class="section">${card('Financing inflows — excluded from burn', table([{ h: 'Date' }, { h: 'From' }, { h: 'How classified' }, { h: 'Amount', r: 1 }], t.financingInflows.map((f) => [fmtDate(f.date), esc(f.counterparty), f.autoFinancing ? `<span class="pill medium">auto · ≥${money(t.financingThreshold, true)} non-revenue — confirm</span>` : `<span class="pill good">${esc(f.label || 'tagged financing')}</span>`, sens(money(f.amount))])) + '<p class="small muted">Investment, loan and founder money is not revenue, so it is excluded from burn. If an item is really customer revenue, add its name to <code>financing.treatAsOperating</code> in config.</p>', 'review')}</div>
    <div class="grid g2 section">
      ${card('Stripe payouts', table([{ h: 'Arrival' }, { h: 'Status' }, { h: 'Amount', r: 1 }], t.payouts.slice(0, 8).map((p) => [fmtDate(p.arrival), `<span class="pill ${p.status === 'paid' ? 'good' : 'medium'}">${esc(p.status)}</span>`, money(p.amount)])))}
      ${card('Recent transactions', table([{ h: 'Date' }, { h: 'Counterparty' }, { h: 'Category' }, { h: 'Amount', r: 1 }], t.recentTransactions.slice(0, 15).map((x) => [fmtDate(x.date), esc(x.counterparty), `<span class="pill neutral">${esc(x.category)}</span>`, `<span class="${x.amount > 0 ? 'up' : ''}">${sens(money(x.amount))}</span>`])))}
    </div>`;
  },
  treasuryAfter() {
    const m = D.treasury.monthly;
    Charts.bars($('#c-flow'), { labels: m.map((x) => monthLabel(x.month)), series: [{ name: 'Cash in', color: '--s3', values: m.map((x) => x.inflow) }, { name: 'Cash out', color: '--s2', values: m.map((x) => x.outflow) }], format: axisMoney });
  },

  cashflow() {
    const f = D.forecast, a = f.assumptions;
    const wk = (r) => fmtDate(r.start).replace(/, \d{4}$/, '');
    const k = (n) => (Math.abs(n) < 0.5 ? '<span class="muted">–</span>' : money(n, true));
    const noName = f.majorNames.length ? `without ${f.majorNames.length > 1 ? 'GROW' : esc(f.majorNames[0])}` : 'without major collections';
    const hdr = `<tr><th>Week of</th>${f.rows.map((r) => `<th class="r">${r.week === 1 ? 'This wk' : wk(r)}</th>`).join('')}<th class="r">13-wk total</th></tr>`;
    const row = (label, vals, cls = '', total = null) => `<tr class="${cls}"><td>${label}</td>${vals.map((v) => `<td class="r num">${v}</td>`).join('')}<td class="r num">${total ?? ''}</td></tr>`;
    const lineRows = (dir) => f.lines[dir].map((l) => row(esc(l), f.rows.map((r) => k(r[dir][l])), '', k(f.rows.reduce((s, r) => s + r[dir][l], 0))));
    const closeCell = (v) => `<span class="${v < 0 ? 'down' : v < f.floor ? 'warn' : ''}"><b>${money(v, true)}</b></span>`;
    const grid = `<div class="tbl-wrap"><table class="fc-grid"><thead>${hdr}</thead><tbody>
      ${row('<b>Opening cash</b>', f.rows.map((r) => money(r.opening, true)))}
      <tr class="sec"><td colspan="${f.rows.length + 2}">Cash in</td></tr>
      ${lineRows('in').join('')}
      ${row('Total in', f.rows.map((r) => `<span class="up">${k(r.inflow)}</span>`), 'tot', `<span class="up">${k(f.totals.inflow)}</span>`)}
      <tr class="sec"><td colspan="${f.rows.length + 2}">Cash out</td></tr>
      ${lineRows('out').join('')}
      ${row('Total out', f.rows.map((r) => k(r.outflow)), 'tot', k(f.totals.outflow))}
      ${row('Net cash flow', f.rows.map((r) => `<span class="${r.net < 0 ? 'down' : 'up'}">${money(r.net, true)}</span>`), 'tot', money(f.totals.inflow - f.totals.outflow, true))}
      ${row('<b>Closing cash</b>', f.rows.map((r) => closeCell(r.closing)), 'close')}
      ${row(`Closing ${noName}`, f.rows.map((r) => closeCell(r.closingNoMajor)), 'close alt')}
    </tbody></table></div>`;
    const events = f.rows.filter((r) => r.events.length).map((r) => [r.week === 1 ? 'This week' : wk(r), r.events.map((e) => `${fmtDate(e.date).replace(/, \d{4}$/, '')} · ${esc(e.name)}${e.late ? ' <span class="pill high">late — assumed this week</span>' : ''}`).join('<br>'), r.events.map((e) => `<span class="${e.amount > 0 ? 'up' : ''}">${money(e.amount)}</span>`).join('<br>')]);
    const holds = f.holdTriggers.map((h) => `<li><b>${fmtDate(h.date)}</b>: decision point if ${esc(h.customer)} hasn't landed (hold Crowdigy, defer discretionary spend, extend deferrals).</li>`).join('');
    return `
    <div class="grid g4">
      ${kpi('Net cash today', sens(money(f.opening)), 'Mercury cash − card owed', true)}
      ${kpi('13-week low · with collections', sens(money(f.min.cash)), `week of ${fmtDate(f.min.start)}${f.belowFloor ? ` · <span class="down">below floor ${fmtDate(f.belowFloor)}</span>` : ''}`, true)}
      ${kpi(`13-week low · ${noName}`, `<span class="${f.minNoMajor.cash < 0 ? 'down' : ''}">${sens(money(f.minNoMajor.cash))}</span>`, f.belowFloorNoMajor ? `<span class="down">below ${money(f.floor, true)} floor week of ${fmtDate(f.belowFloorNoMajor)}</span>` : `stays above ${money(f.floor, true)} floor`, true)}
      ${kpi('Expected collections (13 wk)', sens(money(f.totals.major)), f.overdue.length ? `<span class="down">${money(f.overdue.reduce((s, r) => s + r.amount, 0), true)} already past expected date</span>` : 'large receivables on their expected dates')}
    </div>
    <div class="section">${card('Weekly closing cash', '<div id="c-13w"></div>', `${fmtDate(f.start)} – ${fmtDate(f.end)} · floor ${money(f.floor)}`)}</div>
    <div class="section">${card('13-week cash forecast', grid + `<p class="small muted" style="margin-top:10px">Weeks run Monday–Sunday; this week counts only from today. <button class="btn" id="fc-csv">Download CSV</button></p>`, 'direct method')}</div>
    <div class="grid g2 section">
      ${card('Key cash events', table([{ h: 'Week' }, { h: 'Item' }, { h: 'Amount', r: 1 }], events) + (holds ? `<ul class="small" style="margin:12px 0 0;padding-left:18px;line-height:1.7">${holds}</ul>` : ''), `large items ≥ ${money(5000, true)}`)}
      ${card('Assumptions', `<ul class="small" style="margin:0;padding-left:18px;line-height:1.8">
        <li><b>Opening cash</b> ${money(f.opening)}: Mercury balances net of the IO card balance owed.</li>
        <li><b>Receivables</b> land on their expected date from <code>receivables</code> in config; anything already late is assumed to land this week, and the "${noName}" line removes every receivable ≥ ${money(10000, true)}.</li>
        <li><b>D2C sales</b> ${money(a.d2cMonthly)}/mo Stripe run-rate, spread daily. <b>Employer PEPM</b> ${money(a.b2bMonthly)}/mo from signed contracts, collected on the ${a.b2bDay}th from next month.</li>
        ${a.payroll.map((p) => `<li><b>${esc(p.name)}</b> ${money(p.monthly)}/mo (last full month, with deferrals), paid on the ${p.days.join(' & ')}${p.days.length > 1 ? '' : 'th'}. Amounts already paid this month are netted out.</li>`).join('')}
        <li><b>Recurring vendors</b> (seen 3 of the last 4 months) on their usual day of month${a.stopped.length ? `; stopped vendors excluded (${a.stopped.join(', ')})` : ''}.</li>
        ${a.costChanges.map((c) => `<li><b>${esc(c.name)}</b> from ${esc(c.from)}${c.status ? ` <span class="muted">(${esc(c.status)})</span>` : ''}.</li>`).join('')}
        <li><b>Variable & one-off spend</b> ${money(a.variableMonthly)}/mo: forward gross burn (${money(D.treasury.forwardGross)}) less recurring vendors, spread daily.</li>
        <li><b>Deferred comp</b>: ${a.deferredComp ? `${money(a.deferredComp.balance)} in ${a.deferredComp.installments} monthly payments from ${fmtDate(a.deferredComp.startDate)}.` : '<span class="pill medium">not scheduled — add balance</span> under <code>forecast.deferredComp</code> in config.'}</li>
      </ul><p class="small muted">Change the floor, pay dates, extra one-off items (<code>manualItems</code>) and deferred comp under <code>forecast</code> in <code>config/company.json</code>.</p>`)}
    </div>
    <div class="section">${card('Upside not in the forecast', table([{ h: 'Source' }, { h: 'Status' }, { h: 'Amount', r: 1 }], f.notIncluded.map((p) => [esc(p.source), `<span class="small">${esc(p.status)}</span>`, p.amount ? money(p.amount) : 'TBD'])), 'pipeline & grants — add to manualItems once committed')}</div>`;
  },
  cashflowAfter() {
    const f = D.forecast;
    const labels = ['Now', ...f.rows.map((r) => fmtDate(r.end).replace(/, \d{4}$/, ''))];
    Charts.line($('#c-13w'), { labels, series: [
      { name: 'With expected collections', color: '--s1', values: [f.opening, ...f.rows.map((r) => r.closing)] },
      { name: f.majorNames.length ? 'Without GROW' : 'Without major collections', color: '--s2', values: [f.opening, ...f.rows.map((r) => r.closingNoMajor)], dash: true },
      { name: `Floor ${money(f.floor, true)}`, color: '--ink-3', values: labels.map(() => f.floor), dash: true },
    ], format: axisMoney, zeroLine: true });
    $('#fc-csv').onclick = () => {
      const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
      const r2 = (n) => Math.round(n * 100) / 100;
      const lines = [['Line', ...f.rows.map((r) => `Week of ${r.start}`), 'Total']];
      lines.push(['Opening cash', ...f.rows.map((r) => r2(r.opening)), '']);
      for (const dir of ['in', 'out']) {
        for (const l of f.lines[dir]) lines.push([`${dir === 'in' ? 'In' : 'Out'}: ${l}`, ...f.rows.map((r) => r2(dir === 'in' ? r.in[l] : -r.out[l])), r2(f.rows.reduce((s, r) => s + (dir === 'in' ? r.in[l] : -r.out[l]), 0))]);
      }
      lines.push(['Net cash flow', ...f.rows.map((r) => r2(r.net)), r2(f.totals.inflow - f.totals.outflow)]);
      lines.push(['Closing cash', ...f.rows.map((r) => r2(r.closing)), '']);
      lines.push(['Closing cash without major collections', ...f.rows.map((r) => r2(r.closingNoMajor)), '']);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([lines.map((l) => l.map(q).join(',')).join('\n')], { type: 'text/csv' }));
      a.download = `ChatMD-13-week-cash-${f.asOf}.csv`; a.click();
    };
  },

  fpa() {
    const t = D.treasury, p = D.projections, r = D.revenue;
    const cats = {};
    const last6 = t.monthly.slice(-7, -1);
    for (const m of last6) for (const [c, v] of Object.entries(m.byCategory)) cats[c] = (cats[c] || 0) + v;
    const catRows = Object.entries(cats).sort((a, b) => b[1] - a[1]);
    const maxCat = catRows[0]?.[1] || 1;
    const sc = p.scenarios;
    return `
    <div class="grid g6">
      ${kpi('Projected ARR · 12 mo', money(p.projectedArr12), `Base case @ ${pct(sc.base)} MoM (${r.growthLookback}-mo CMGR)`, true)}
      ${kpi(`Projected ARR · ${p.yearEndMonth || 'YE'}`, money(p.projectedArrYearEnd), p.arrTarget ? `Target ${money(p.arrTarget)}` : 'no ARR target set', true)}
      ${kpi(`Net burn · ${monthLabel(t.lastFull.month)}`, sens(money(t.lastFull.netBurn)), t.lastFull.oneTimeOut ? `${money(t.lastFull.netBurnRun)} excl. one-time ${money(t.lastFull.oneTimeOut)}` : 'last full month')}
      ${kpi('Forward net burn', sens(money(t.forwardNet)), `run-rate ${money(t.avgNet)} ${t.forwardDelta < 0 ? '−' : '+'} ${money(Math.abs(t.forwardDelta))} cost changes`)}
      ${kpi('Burn multiple', p.burnMultiple ? p.burnMultiple.toFixed(1) + 'x' : '—', `net burn ÷ collected revenue${p.burnMultipleRun ? ` · ${p.burnMultipleRun.toFixed(1)}x ex one-time` : ''}`)}
      ${kpi('Zero cash', p.zeroCash.base || '> 18 mo', `with receivables · without: ${p.zeroCash.noRecv || '> 18 mo'}`)}
    </div>
    <div class="grid g2 section">
      ${card(`${L.mrrShort()} projection — scenarios`, '<div id="c-mrr2"></div>', `down ${pct(sc.downside)} · base ${pct(sc.base)} · up ${pct(sc.upside)} · plan ${pct(sc.plan)} MoM`)}
      ${card('Cash balance projection', '<div id="c-cash2"></div>', 'includes planned hires & opex growth')}
    </div>
    <div class="grid g2 section">
      ${card('Spend by category', catRows.map(([c, v]) => `<div class="hbar"><span>${esc(c)}</span><div class="track"><div class="fill" style="width:${(v / maxCat) * 100}%"></div></div><span class="num" style="text-align:right">${sens(money(v / last6.length))}</span></div>`).join(''), 'avg / month, last 6 months')}
      ${card('Budget vs. actual (opex)', (p.budgetActual.length ? '' : '<p class="muted">No opex budget set — add <code>plan.monthlyOpexBudget</code> in config.</p>') + table([{ h: 'Month' }, { h: 'Actual', r: 1 }, { h: 'Budget', r: 1 }, { h: 'Variance', r: 1 }], p.budgetActual.map((b) => [b.month, sens(money(b.actual)), money(b.budget), `<span class="${b.variance > 0 ? 'down' : 'up'}">${b.variance > 0 ? '▲ ' : '▼ '}${money(Math.abs(b.variance))}</span>`])) +
        (t.spikes.length ? `<h3 style="margin-top:16px">Spend spikes</h3>` + table([{ h: 'Category' }, { h: 'Last month', r: 1 }, { h: '3-mo avg', r: 1 }, { h: 'Change', r: 1 }], t.spikes.map((s) => [esc(s.category), money(s.current), money(s.baseline), `<span class="down">+${pct(s.pct, 0)}</span>`])) : '<p class="small muted">No category spend spikes &gt;25% vs. trailing average.</p>'))}
    </div>
    <div class="grid g2 section">
      ${card('18-month model (base case)', table([{ h: 'Month' }, { h: 'Revenue', r: 1 }, { h: 'Gross burn', r: 1 }, { h: 'Net burn', r: 1 }, { h: 'Collections', r: 1 }, { h: 'Cash', r: 1 }], p.rows.map((x) => [x.month, money(x.mrr_base), money(x.grossBurn), `<span class="${x.net_base > 0 ? '' : 'up'}">${money(x.net_base)}</span>`, x.receivables ? `<span class="up">+${money(x.receivables)}</span>` : '', `<span class="${x.cash_base < 0 ? 'down' : ''}">${money(x.cash_base)}</span>`])), 'revenue = D2C (growing) + monthly B2B PEPM')}
      ${card('Planned hires (from config)', (D.payroll.plannedHires.length ? '' : '<p class="muted">None planned — add to <code>plannedHires</code> in config to include them in the projection.</p>') + table([{ h: 'Role' }, { h: 'Dept' }, { h: 'Start' }, { h: 'Loaded / mo', r: 1 }], D.payroll.plannedHires.map((h) => [esc(h.role), esc(h.department), h.startMonth, sens(money((h.salary * 1.22) / 12))])) +
        `<p class="small muted">Edit growth assumptions, budget, hires and ARR target in <code>config/company.json</code>. Base growth = trailing ${r.growthLookback}-month compounded revenue growth (Stripe${(D.revenue.history.at(-2)?.other ? ' + PayPal' : '')}); downside = ½×, upside = 1.5×.</p>`)}
    </div>`;
  },
  fpaAfter() {
    const m = mrrSeries(18); Charts.line($('#c-mrr2'), { ...m, format: axisMoney });
    const p = D.projections, t = D.treasury;
    Charts.line($('#c-cash2'), { labels: ['Now', ...p.rows.map((r) => monthLabel(r.month))], series: [
      { name: 'Upside (with receivables)', color: '--s3', values: [t.netCash, ...p.rows.map((r) => r.cash_upside)] },
      { name: 'Base (with receivables)', color: '--s1', values: [t.netCash, ...p.rows.map((r) => r.cash_base)] },
      { name: 'No collections', color: '--s2', values: [t.netCash, ...p.rows.map((r) => r.cash_noRecv)], dash: true },
    ], format: axisMoney });
  },

  revenue() {
    const r = D.revenue;
    const tiers = Object.entries(r.tiers).sort((a, b) => b[1].mrr - a[1].mrr);
    const sub = isSub();
    return `
    ${r.contracted.arr ? `
    <div class="grid g4">
      ${kpi('Contracted ARR', money(r.contracted.arr), `MRR ${money(r.contracted.mrr)}`, true)}
      ${r.contracted.segments.map((sg) => kpi(esc(sg.segment), money(sg.arr), `${sg.accounts} account${sg.accounts > 1 ? 's' : ''}${sg.lives ? ' · ' + sg.lives + '+ lives' : ''}`)).join('')}
      ${kpi('Total annualized revenue', money(r.totalArr), `contracted + D2C ${money(r.mrr)}/mo × 12`)}
    </div>
    <div class="section">${card('Signed contracts & collections check', table([{ h: 'Account' }, { h: 'Segment' }, { h: 'Lives', r: 1 }, { h: 'ARR', r: 1 }, { h: 'Status' }, { h: 'Billing' }, { h: 'Expected to date', r: 1 }, { h: 'Collected', r: 1 }],
      r.contracted.contracts.map((c) => [`<b>${esc(c.account)}</b><div class="small muted">${esc(c.closedBy || '')}</div>`, `<span class="pill neutral">${esc(c.segment)}</span>`, c.lives ? `${c.lives}${c.livesFloor ? ' <span class="muted small">floor</span>' : ''}` : '—', money(c.arr), esc(c.status), esc(c.billing), c.expectedToDate ? money(c.expectedToDate) : '—', (c.gap > 0 ? `<span class="pill high">${money(c.collected)}</span>` : c.collected ? `<span class="pill good">✓ ${money(c.collected)}</span>` : '<span class="muted">—</span>') + (c.invoicedOpen ? `<div class="small muted">${money(c.invoicedOpen)} open in Stripe</div>` : '')])) +
      `<p class="small muted">Weighted open pipeline: <b>${money(r.contracted.pipelineWeighted)}</b> — ${esc(r.contracted.pipelineNotes)}. Collections are matched to Mercury deposits by payer name (<code>payerMatch</code>) — set it to how each employer's payment appears.</p>`, 'Contracted ARR = signed recurring agreements · D2C shown as run-rate')}</div>
    <div class="grid g2 section">
      ${card('Memberships', `<div class="grid g3">${kpi('Sold', r.memberships.count, `since ${esc(r.memberships.launch || '—')}`)}${kpi('Up-front cash', money(r.memberships.cash), '$99 individual / $189 family')}${kpi('Membership ARR', money(r.memberships.arr), 'annual plans')}</div><p class="small muted">Detected from Stripe charges at membership prices. Targets: 10% of 684 repeat customers ≈ $6.7K; 25% ≈ $16.9K; 2027 plan 1,500 members ≈ $195K ARR.</p>`)}
      ${card('Unit economics', table([{ h: 'Metric' }, { h: 'Value', r: 1 }, { h: 'Read' }], (D.unitEconomics || []).map((u) => [esc(u.metric), esc(u.value), `<span class="small muted">${esc(u.read)}</span>`])))}
    </div>
    <h3 style="margin:22px 0 10px">D2C (pay-per-visit) — Stripe + PayPal</h3>` : ''}
    ${sub ? '' : `<div class="notice" style="background:var(--info-bg)">ℹ No Stripe subscriptions found — revenue is <b>transactional</b> (one-off charges${r.history.at(-2)?.other ? ' + PayPal deposits' : ''}). “Run-rate” = last full month of recurring-type revenue; Stripe charges ≥ $250 are treated as one-time/B2B invoices and shown separately.</div>`}
    <div class="grid g6">
      ${kpi(r.contracted.arr ? 'D2C run-rate / mo' : L.mrr(), money(r.mrr), `${r.contracted.arr ? '3-mo avg × 12 = ' : L.arr() + ': '}${money(r.arr)}`, true)}
      ${kpi(`MoM growth (${r.growthLookback}-mo CMGR)`, pct(r.cmgr3), sub ? 'compounded' : `${money(r.mtd)} so far this month`)}
      ${kpi('Paying customers', r.customers, `${sub ? 'ARPA' : 'Avg spend'} ${money(r.arpa)}/mo`)}
      ${sub ? kpi('New MRR (this month)', money(r.newMrr), `Churned 30d: ${money(r.churnedMrr30)}`) : kpi('New customers (last mo.)', r.newCustomers, `${money(r.newMrr)} from first-time buyers`)}
      ${sub ? kpi('Gross MRR churn', pct(r.grossMrrChurnRate), `${r.churnedLogos30} logos lost in 30d`) : kpi('Bought again next month', pct(r.repeatRate, 0), 'month-over-month (lifetime repeat is higher)')}
      ${sub ? kpi('Trials', r.trials, `${money(r.trialMrr)} potential MRR`) : kpi('One-time / B2B invoices', money(r.oneTimeTtm), `TTM · ${money(r.oneTimeLastMonth)} last month`)}
    </div>
    <div class="grid g21 section">
      ${card(sub ? 'MRR by month' : 'Revenue by month', '<div id="c-rev"></div>', sub ? 'past months = subscription invoice revenue; current = live MRR' : 'current month is partial')}
      ${card('Customer mix', table([{ h: 'Segment' }, { h: 'Cust.', r: 1 }, { h: isSub() ? 'MRR' : 'Last month', r: 1 }, { h: 'Share', r: 1 }], tiers.map(([k, v]) => [k, v.customers, money(v.mrr), pct(v.mrr / r.mrr, 0)])))}
    </div>
    <div class="grid g2 section">
      ${card(sub ? 'Past-due subscriptions' : `Failed payments — ${r.failedCharges30d} in last 30 days`, (sub ? '' : '<p class="small muted">Enable Stripe Smart Retries and failed-payment emails, or move repeat buyers to Subscriptions.</p>') + table([{ h: 'Subscription' }, { h: 'Customer' }, { h: 'MRR at risk', r: 1 }], r.pastDue.map((s) => [`<code>${esc(s.id)}</code>`, esc(s.customer), money(s.mrr)])))}
      ${card('Open invoices (AR)', table([{ h: 'Customer' }, { h: 'Due' }, { h: 'Amount', r: 1 }], D.accounting.ar.slice(0, 8).map((i) => [esc(i.customer), `${fmtDate(i.due)} ${i.daysOverdue ? `<span class="pill ${i.daysOverdue > 60 ? 'high' : 'medium'}">${i.daysOverdue}d late</span>` : ''}`, money(i.amount)])))}
    </div>`;
  },
  payrollAfter() {
    const p = D.payroll;
    const cm = p.contractorMonthly.slice(Math.max(0, p.contractorMonthly.findIndex((m) => m.amount > 0)));
    if (p.contractorStats.length && $('#c-contr')) Charts.bars($('#c-contr'), { labels: cm.map((m) => monthLabel(m.month)), series: [{ name: 'Contractor pay', color: '--s1', values: cm.map((m) => m.amount) }], format: axisMoney });
  },
  revenueAfter() {
    const h = D.revenue.history;
    if (isSub()) Charts.bars($('#c-rev'), { labels: h.map((x) => monthLabel(x.month)), series: [{ name: 'MRR', color: '--s1', values: h.map((x) => x.mrr) }], format: axisMoney });
    else {
      const series = [{ name: 'Stripe (CHATRX etc.)', color: '--s1', values: h.map((x) => x.stripe ?? x.mrr) }];
      if (h.some((x) => x.other)) series.push({ name: 'PayPal', color: '--s2', values: h.map((x) => x.other || 0) });
      if (h.some((x) => x.oneTime)) series.push({ name: 'One-time / invoices', color: '--s3', values: h.map((x) => x.oneTime || 0) });
      Charts.bars($('#c-rev'), { labels: h.map((x) => monthLabel(x.month) + (x.partial ? '*' : '')), series, format: axisMoney });
    }
  },

  accounting() {
    const a = D.accounting;
    const maxB = Math.max(...Object.values(a.arBuckets), 1);
    return `
    <div class="grid g4">
      ${kpi('Accounts receivable', money(a.arTotal), `${a.ar.length} open invoices`, true)}
      ${kpi('AR overdue', money(a.arOverdue), pct(a.arTotal ? a.arOverdue / a.arTotal : 0, 0) + ' of AR')}
      ${kpi('Bills (AP)', money(a.apTotal), `${a.ap.length} bills tracked`)}
      ${kpi(`${a.closeMonth} close`, pct(a.closePct, 0), `<div class="progress" style="margin-top:6px"><div style="width:${a.closePct * 100}%"></div></div>`)}
    </div>
    <div class="grid g2 section">
      ${card('AR aging', Object.entries(a.arBuckets).map(([k, v]) => `<div class="hbar"><span>${k}</span><div class="track"><div class="fill ${k === '61–90' || k === '90+' ? 'over' : ''}" style="width:${(v / maxB) * 100}%"></div></div><span class="num" style="text-align:right">${money(v)}</span></div>`).join('') +
        '<div style="margin-top:12px"></div>' + table([{ h: 'Invoice' }, { h: 'Customer' }, { h: 'Due' }, { h: 'Status' }, { h: 'Amount', r: 1 }], a.ar.map((i) => [i.source === 'manual' ? `${esc(i.number)} <span class="pill neutral">manual</span>` : i.url ? `<a href="${esc(i.url)}" target="_blank" rel="noopener">${esc(i.number || i.id)}</a>` : esc(i.number || i.id), esc(i.customer), fmtDate(i.due), i.daysOverdue ? `<span class="pill ${i.daysOverdue > 60 ? 'high' : 'medium'}">${i.daysOverdue}d overdue</span>` : '<span class="pill good">✓ current</span>', money(i.amount)])), 'from Stripe')}
      ${card('Accounts payable', (a.ap.length ? '' : '<p class="small muted">No open bills entered. Add unpaid vendor invoices under <code>apBills</code> in config (or connect QuickBooks).</p>') + table([{ h: 'Vendor' }, { h: 'Invoice' }, { h: 'Due' }, { h: 'Status' }, { h: 'Amount', r: 1 }], a.ap.map((b) => [esc(b.vendor), esc(b.invoice), `${fmtDate(b.due)}<div class="small muted">${b.daysUntilDue < 0 ? `${-b.daysUntilDue}d overdue` : `in ${b.daysUntilDue}d`}</div>`, `<span class="pill ${b.status === 'approved' ? 'good' : 'medium'}">${esc(b.status)}</span>`, money(b.amount)])) +
        '<h3 style="margin-top:16px">Expected recurring payables <small>detected from Mercury</small></h3>' +
        table([{ h: 'Vendor' }, { h: 'Category' }, { h: 'Next ~' }, { h: 'Avg / mo', r: 1 }], a.expectedPayables.slice(0, 12).map((e) => [esc(e.vendor), `<span class="pill neutral">${esc(e.category)}</span>`, fmtDate(e.due), sens(money(e.amount))])), 'bills in config + recurring vendors')}
    </div>
    <div class="grid g2 section">
      ${card(`Month-end close — ${a.closeMonth}`, a.close.map((c) => `<label class="check ${c.done ? 'done' : ''}"><input type="checkbox" data-close="${c.idx}" ${c.done ? 'checked' : ''}/><span>${esc(c.item)}</span></label>`).join(''), `${a.close.filter((c) => c.done).length}/${a.close.length} complete`)}
      ${card('Bookkeeping health', table([{ h: 'Check' }, { h: 'Status', r: 1 }], [
        ['Uncategorized recent transactions', a.uncategorized ? `<span class="pill medium">${a.uncategorized}</span>` : '<span class="pill good">✓ 0</span>'],
        ['Stripe → Mercury payout reconciliation', '<span class="pill neutral">Monthly · see checklist</span>'],
        ['Deferred revenue (annual plans)', '<span class="pill neutral">Review in close</span>'],
        ['Contractor W-9s on file', '<span class="pill medium">Collect before Jan 31</span>'],
      ]) + '<p class="small muted">AP bills are managed in <code>config/company.json → apBills</code>. Connect QuickBooks/Xero later for GL-level P&amp;L and balance sheet.</p>')}
    </div>`;
  },

  tax() {
    const tx = D.tax;
    return `
    <div class="grid g3">
      ${kpi('Next filing deadline', tx.filings.find((f) => !f.conditional)?.daysLeft + ' days', esc(tx.filings.find((f) => !f.conditional)?.name), true)}
      ${kpi('Est. federal R&D credit', money(tx.rdCredit), `on ≈ ${money(tx.qre)} QREs · usable vs. payroll tax`)}
      ${kpi('Entity', esc(D.company.entity), `FYE ${esc(D.company.fiscalYearEnd)} · state filings: ${esc((D.company.stateFilings || []).join(', ') || '—')}`)}
    </div>
    <div class="grid g12 section">
      ${card('Opportunities', tx.opportunities.map((o) => `<div style="padding:10px 0;border-bottom:1px solid var(--border)"><div style="display:flex;justify-content:space-between;gap:8px"><b>${esc(o.title)}</b>${o.value ? `<span class="pill good">${money(o.value)}</span>` : ''}</div><div class="small muted" style="margin:4px 0">${esc(o.detail)}</div><div class="small">→ ${esc(o.action)}</div></div>`).join(''))}
      ${card('Filing calendar', table([{ h: 'Filing' }, { h: 'Owner' }, { h: 'Due' }, { h: 'Status', r: 1 }], tx.filings.map((f) => [`<b>${esc(f.name)}</b><div class="small muted">${esc(f.note)}</div>`, esc(f.owner), fmtDate(f.date), f.conditional ? '<span class="pill neutral">If applicable</span>' : f.auto ? '<span class="pill good">Auto (Gusto)</span>' : `<span class="pill ${f.daysLeft <= 14 ? 'high' : f.daysLeft <= 60 ? 'medium' : 'neutral'}">${f.daysLeft}d left</span>`])), 'estimates — confirm with your CPA')}
    </div>`;
  },

  payroll() {
    const p = D.payroll;
    if (p.contractorStats.length && !p.headcount) return VIEWS.people();
    return `
    <div class="grid g4">
      ${kpi('Headcount', p.headcount, `+ ${p.contractors.length} contractors · ${p.plannedHires.length} planned hires`, true)}
      ${kpi('Annual base salaries', sens(money(p.annualSalaries)), `Loaded ≈ ${sens(money(p.annualLoaded))}`)}
      ${kpi('Monthly payroll cost', sens(money(p.monthlyCost)), 'from last 4 Gusto runs (incl. taxes & benefits)')}
      ${kpi('Next pay date', fmtDate(p.nextPayDate), p.lastRun ? `Last debit ${sens(money(p.lastRun.companyDebit))}` : '')}
    </div>
    <div class="grid g2 section">
      ${card('Department budget vs. actual (loaded, annual)', p.byDept.map((d) => { const r = d.budget ? d.loaded / d.budget : 0; return `<div class="hbar"><span>${esc(d.department)} <span class="muted">(${d.headcount})</span></span><div class="track"><div class="fill ${r > 1 ? 'over' : ''}" style="width:${Math.min(100, r * 100)}%"></div></div><span class="num" style="text-align:right">${pct(r, 0)}</span></div>`; }).join('') +
        '<div style="margin-top:12px"></div>' + table([{ h: 'Dept' }, { h: 'Loaded', r: 1 }, { h: 'Budget', r: 1 }, { h: 'Remaining', r: 1 }], p.byDept.map((d) => [esc(d.department), sens(money(d.loaded)), money(d.budget), `<span class="${d.budget - d.loaded < 0 ? 'down' : ''}">${sens(money(d.budget - d.loaded))}</span>`])))}
      ${card('Payroll runs', table([{ h: 'Pay date' }, { h: 'Gross', r: 1 }, { h: 'Employer tax', r: 1 }, { h: 'Benefits', r: 1 }, { h: 'Total debit', r: 1 }], p.runs.slice(0, 8).map((r) => [fmtDate(r.payDate), sens(money(r.grossPay)), sens(money(r.employerTaxes)), sens(money(r.benefits)), sens(money(r.companyDebit))])), 'from Gusto')}
    </div>
    <div class="grid g21 section">
      ${card('Employee roster', table([{ h: 'Name' }, { h: 'Title' }, { h: 'Dept' }, { h: 'State' }, { h: 'Start' }, { h: 'Salary', r: 1 }], p.employees.map((e) => [esc(e.name), esc(e.title), esc(e.department), esc(e.location || '—'), fmtDate(e.startDate), sens(money(e.annualSalary))])), 'use 👁 Privacy before screen-sharing')}
      ${card('Contractors & planned hires', table([{ h: 'Name / role' }, { h: 'Type' }], [...p.contractors.map((c) => [esc(c.name), '<span class="pill neutral">Contractor</span>']), ...p.plannedHires.map((h) => [esc(h.role), `<span class="pill medium">Planned · ${esc(h.startMonth)}</span>`])]))}
    </div>`;
  },

  people() {
    const p = D.payroll;
    const spark = (vals) => { const m = Math.max(...vals, 1); return `<span style="display:inline-flex;gap:2px;align-items:flex-end;height:18px">${vals.map((v) => `<i style="display:inline-block;width:5px;height:${Math.max(2, (v / m) * 18)}px;background:var(--s1);border-radius:2px 2px 0 0;opacity:${v ? 1 : .25}"></i>`).join('')}</span>`; };
    return `
    ${D.sources.Gusto === 'csv' ? `<div class="notice" style="background:var(--info-bg)">ℹ From Gusto contractor-payments export generated <b>${fmtDate(p.asOf)}</b>. Drop a newer export into <code>data/</code> (named <code>gusto-contractor-payments*.csv</code>) or connect the Gusto API for live data.</div>` : ''}
    <div class="grid g4">
      ${kpi('People', `${p.activeContractors} <span style="font-size:15px;font-weight:500" class="muted">active contractors</span>`, `${p.contractorStats.length} paid this year · ${p.headcount} W-2 employees`, true)}
      ${kpi('Contractor pay YTD', sens(money(p.contractorYtd)), `through ${fmtDate(p.asOf)}`)}
      ${kpi('Monthly contractor cost', sens(money(p.contractorMonthlyAvg)), `avg of last 3 full months${p.contractorBudgetMonthly ? ' · budget ' + money(p.contractorBudgetMonthly) : ''}`)}
      ${kpi('1099-NECs due Jan 31', p.needs1099.length, 'individuals/LLCs paid ≥ $600')}
    </div>
    <div class="grid g21 section">
      ${card('Contractor spend by month', '<div id="c-contr"></div>', 'Gusto contractor payments')}
      ${card('Share of contractor spend (YTD)', p.contractorStats.map((c) => `<div class="hbar"><span title="${esc(c.name)}" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c.name)}</span><div class="track"><div class="fill" style="width:${(c.ytd / p.contractorStats[0].ytd) * 100}%"></div></div><span class="num" style="text-align:right">${sens(money(c.ytd, true))}</span></div>`).join(''))}
    </div>
    <div class="section">${card('Contractors', table([{ h: 'Name' }, { h: 'Type' }, { h: 'Status' }, { h: 'Last 6 mo' }, { h: 'Avg / mo (3 mo)', r: 1 }, { h: 'YTD', r: 1 }, { h: 'Payments', r: 1 }, { h: 'Last paid', r: 1 }, { h: '1099', r: 1 }],
      p.contractorStats.map((c) => [`<b>${esc(c.name)}</b>`, `<span class="pill neutral">${c.entity}</span>`, c.active ? '<span class="pill good">● Active</span>' : `<span class="pill neutral">Inactive · ${c.daysSinceLast}d</span>`, spark(c.trend), sens(money(c.avgMonthly3)), sens(money(c.ytd)), c.payments, fmtDate(c.last), c.needs1099 ? '<span class="pill medium">Required</span>' : '<span class="pill neutral">Corp — n/a</span>'])),
      'use 👁 Privacy before screen-sharing')}</div>
    <div class="grid g2 section">
      ${card('Classification & compliance', `<ul class="small" style="margin:0;padding-left:18px;line-height:1.7">
        <li><b>1099-NEC:</b> ${p.needs1099.length} payees need one by Jan 31 — Gusto files these for contractors paid through it; confirm every W-9/TIN is on file.</li>
        <li><b>Worker classification:</b> long-running, fixed monthly contractors (${p.contractorStats.filter((c) => c.active && c.avgMonthly3 >= 2500 && c.entity === 'Individual').map((c) => esc(c.name)).join(', ') || 'none'}) carry misclassification risk — confirm control/independence or convert to W-2.</li>
        <li><b>Offshore development:</b> payments to non-Gusto vendors (e.g. smartData) appear in Mercury, not here — see Treasury › vendors.</li>
        <li><b>R&D credit:</b> contractor research counts at 65% if ChatMD bears the risk & owns the IP — keep SOWs.</li></ul>`)}
      ${card('Planned hires', (p.plannedHires.length ? table([{ h: 'Role' }, { h: 'Start' }, { h: 'Salary', r: 1 }], p.plannedHires.map((h) => [esc(h.role), esc(h.startMonth), sens(money(h.salary))])) : '<p class="muted">None — add to <code>plannedHires</code> in config to model them in FP&amp;A.</p>'))}
    </div>`;
  },
  peopleAfter() {},
  ir() {
    const ir = D.ir, m = ir.metricsForBoard;
    return `
    <div class="grid g4">
      ${kpi('Reg CF / WeFunder raised', money(ir.raised), 'campaign open through Apr 30, 2027', true)}
      ${kpi('Financing received (13 mo)', money(D.treasury.financingInflows.reduce((s, f) => s + f.amount, 0)), `${D.treasury.financingInflows.length} inflows detected in Mercury`, true)}
      ${kpi('Last post-money', ir.capTable.lastPostMoney ? money(ir.capTable.lastPostMoney) : '—', `Last 409A: ${ir.capTable.last409A ? fmtDate(ir.capTable.last409A) : 'not set'}`)}
      ${kpi('Fundraise signal', `<span style="font-size:18px">${esc(ir.fundraiseSignal.split(' (')[0])}</span>`, `Runway ${runwayTxt(m.runway)}`)}
    </div>
    <div class="grid g2 section">
      ${card('Board metrics snapshot', table([{ h: 'Metric' }, { h: 'Value', r: 1 }], [
        ['ARR', money(m.arr)], ['MRR growth (3-mo CMGR)', pct(m.mrrGrowth)], ['Projected ARR (12 mo)', money(m.projectedArr12)],
        ['Burn multiple', m.burnMultiple ? m.burnMultiple.toFixed(2) + 'x' : '—'], ['Runway', runwayTxt(m.runway)], ['Paying customers', m.customers], ['Headcount', m.headcount],
      ]))}
      ${card('IR calendar', table([{ h: 'Event' }, { h: 'Date' }, { h: 'In', r: 1 }], ir.upcoming.map((e) => [esc(e.title), fmtDate(e.date), `<span class="pill ${e.daysLeft <= 7 ? 'high' : 'neutral'}">${e.daysLeft}d</span>`])) +
        '<h3 style="margin-top:16px">Investors</h3>' + (ir.investors.length ? '' : '<p class="small muted">No investors on file. Add them under <code>investors</code> in config (or export from Carta). Detected financing inflows are listed in Treasury.</p>') + table([{ h: 'Investor' }, { h: 'Instrument' }, { h: 'Amount', r: 1 }], ir.investors.map((i) => [`${esc(i.name)}${i.boardSeat ? ' <span class="pill neutral">Board</span>' : ''}`, esc(i.instrument), money(i.amount)])))}
    </div>
    <div class="section">${card('Funding pipeline', table([{ h: 'Source' }, { h: 'Type' }, { h: 'Amount', r: 1 }, { h: 'Status' }, { h: 'Owner / next step' }, { h: 'Due', r: 1 }], ir.pipeline.map((f) => [`<b>${esc(f.source)}</b>`, `<span class="pill ${f.type === 'Dilutive' ? 'neutral' : 'good'}">${esc(f.type)}</span>`, f.amount ? `${f.amountNote ? `<span class="muted small">${esc(f.amountNote)}</span> ` : ''}${money(f.amount)}` : 'TBD', `<span class="small">${esc(f.status)}</span>`, `<span class="small">${esc(f.owner)} · ${esc(f.next)}</span>`, f.due ? `${fmtDate(f.due)}${f.daysLeft != null ? `<div class="small ${f.daysLeft < 0 ? 'down' : 'muted'}">${f.daysLeft < 0 ? -f.daysLeft + 'd overdue' : f.daysLeft + 'd'}</div>` : ''}` : '—'])), `seed deck valuation ${ir.capTable.seedTargetValuation ? money(ir.capTable.seedTargetValuation) : '—'}`)}</div>
    <div class="section">${card('Monthly investor update — auto-drafted from live metrics', `<textarea id="update">${esc(ir.update)}</textarea><div style="margin-top:8px;display:flex;gap:8px"><button class="btn primary" id="copy-update">Copy to clipboard</button><span class="small muted" style="align-self:center">Fill in highlights / lowlights / asks, then paste into email.</span></div>`)}</div>`;
  },

  captable() {
    const c = D.capTable;
    const upload = `<input type="file" id="carta-file" accept=".xlsx,.csv" /> <span id="carta-msg" class="small muted"></span>`;
    const conv = card('SAFEs & convertibles', table([{ h: 'Holder' }, { h: 'Instrument' }, { h: 'Date' }, { h: 'Amount', r: 1 }, { h: 'Valuation cap', r: 1 }, { h: 'Discount', r: 1 }],
      c.convertibles.map((x) => [`${esc(x.holder)}${x.goal ? `<div class="small muted">${money(x.amount, true)} of ${money(x.goal, true)} goal · ${pct(x.amount / x.goal, 0)}</div>` : ''}`, esc(x.type), fmtDate(x.date), money(x.amount), x.cap ? money(x.cap) : '<span class="pill medium">add cap</span>', x.discount ? pct(x.discount, 0) : '—'])) +
      '<p class="small muted">Edit under <code>capTable.convertibles</code> in config. If these already appear in your Carta export, mark them <code>converted</code> or remove them to avoid double counting.</p>');
    if (c.source === 'none') return `
      <div class="grid g2">
        ${card('Import your cap table from Carta', `<ol style="margin:0 0 12px;padding-left:18px;line-height:1.8"><li>In Carta, open <b>Cap table</b>.</li><li>Click <b>Export</b> and choose <b>Cap table summary by stakeholder</b> (fully diluted), Excel format.</li><li>Upload the file here.</li></ol>${upload}<p class="small muted">Carta's API is limited to approved partner apps, so the dashboard reads the export. Re-upload after any grant, exercise or financing close.</p>`)}
        ${conv}
      </div>`;
    const sc = c.seedTargetValuation || 12500000;
    return `
    <div class="grid g4">
      ${kpi('Fully diluted shares', Math.round(c.fullyDilutedShares).toLocaleString(), `${c.stakeholders.length} stakeholders · from ${esc(c.file || 'Carta')}`, true)}
      ${kpi('Option pool available', c.poolAvailable ? Math.round(c.poolAvailable).toLocaleString() : '—', c.poolAvailable ? pct(c.poolPct) + ' of fully diluted' : 'not found in export')}
      ${kpi('Top 10 holders', pct(c.top10Pct), 'of fully diluted')}
      ${kpi('Last 409A', c.last409A ? fmtDate(c.last409A) : '—', c.fmvPerShare ? `FMV $${c.fmvPerShare}/share` : 'set in config')}
    </div>
    <div class="grid g2 section">
      ${card('By share class', table([{ h: 'Class' }, { h: 'Shares', r: 1 }, { h: '% FD', r: 1 }], c.classes.map((x) => [esc(x.name), Math.round(x.shares).toLocaleString(), pct(x.pct)])))}
      ${c.groups && c.groups.length > 1 ? card('By stakeholder group', table([{ h: 'Group' }, { h: 'Holders', r: 1 }, { h: 'Shares', r: 1 }, { h: '% FD', r: 1 }], c.groups.map((g) => [esc(g.group), g.holders, Math.round(g.shares).toLocaleString(), pct(g.pct)]))) : conv}
    </div>
    <div class="grid g21 section">
      ${card('Stakeholders', table([{ h: 'Stakeholder' }, { h: 'Holdings' }, { h: 'Shares', r: 1 }, { h: '% FD', r: 1 }],
        [...c.stakeholders, ...c.pool].map((h) => [`${esc(h.name)}${h.group ? ` <span class="muted small">${esc(h.group)}</span>` : ''}`, `<span class="small muted">${[...Object.entries(h.holdings).map(([k, v]) => `${esc(k)}: ${Math.round(v).toLocaleString()}`), ...(h.convertible ? [`SAFE/convertible: ${money(h.convertible)}`] : [])].join(' · ')}</span>`, sens(h.shares ? Math.round(h.shares).toLocaleString() : '<span class="muted">—</span>'), sens(h.shares ? pct(h.pct, 2) : 'converts later')])).replace('<div class="tbl-wrap">', '<div class="tbl-wrap" style="max-height:640px;overflow-y:auto">') +
        `<p class="small muted">${c.stakeholders.length} stakeholders${c.pool.length ? ` + ${c.pool.length} pool row${c.pool.length > 1 ? 's' : ''}` : ''} read from sheet “${esc(c.sheet || '')}”${c.headerRow ? `, header row ${c.headerRow}` : ''}${c.nameColumn ? `, names from column “${esc(c.nameColumn)}”` : ''}.</p>` +
        (c.skipped && c.skipped.filter((x) => x.reason !== 'total row').length ? `<details class="small"><summary><b>${c.skipped.filter((x) => x.reason !== 'total row').length} rows skipped</b>: click to see which</summary>${table([{ h: 'Row' }, { h: 'Name' }, { h: 'Why' }], c.skipped.filter((x) => x.reason !== 'total row').map((x) => [x.row, esc(x.name), esc(x.reason)]))}</details>` : '') +
        (c.otherSheets && c.otherSheets.length ? `<p class="small muted">Other sheets with stakeholder tables (not used): ${c.otherSheets.map((o) => `${esc(o.sheet)} (${o.holders})`).join(', ')}.</p>` : ''), `imported ${fmtDate(c.importedAt.slice(0, 10))}`)}
      ${card('Dilution calculator', `
        <div class="grid g2" style="gap:8px">
          <label class="small">Raise ($)<br><input id="dl-raise" type="number" value="1500000" step="50000" style="width:100%"></label>
          <label class="small">Pre-money valuation ($)<br><input id="dl-pre" type="number" value="${sc}" step="250000" style="width:100%"></label>
          <label class="small">Target option pool, post (%)<br><input id="dl-pool" type="number" value="10" step="1" style="width:100%"></label>
          <label class="small" style="align-self:end"><input id="dl-safe" type="checkbox" checked> Convert SAFEs</label>
        </div>
        <div id="dl-out" style="margin-top:12px"></div>
        <p class="small muted">Simplified: post-money SAFEs convert at their cap (or the pre-money if no cap), pool top-up is in the pre-money. Confirm final numbers with counsel / Carta scenario modeling.</p>`)}
    </div>
    <div class="grid g2 section">
      ${c.groups && c.groups.length > 1 ? conv : ''}
      ${card('Update cap table', `<p class="small">Re-export from Carta and upload to refresh.</p>${upload}`)}
    </div>`;
  },
  captableAfter() { if (D.capTable.source !== 'none') dilution(); },
  tasks() {
    const fns = ['Treasury', 'FP&A', 'Revenue', 'Accounting', 'Tax', 'Payroll', 'Investor Relations', 'General'];
    const tasks = [...D.tasks].sort((a, b) => (a.status === 'done') - (b.status === 'done') || ((a.due || '9') < (b.due || '9') ? -1 : 1));
    const today = new Date().toISOString().slice(0, 10);
    return `
    ${card('Add task', `<form class="task-form" id="task-form"><input name="title" placeholder="What needs to happen?" required /><select name="function">${fns.map((f) => `<option>${f}</option>`).join('')}</select><input name="owner" placeholder="Owner" /><input name="due" type="date" /><button class="btn primary">Add</button></form>`)}
    <div class="section">${card('All tasks', table([{ h: '' }, { h: 'Task' }, { h: 'Function' }, { h: 'Owner' }, { h: 'Due' }, { h: '' }], tasks.map((t) => [
      `<input type="checkbox" data-task="${t.id}" ${t.status === 'done' ? 'checked' : ''}/>`,
      `<span style="${t.status === 'done' ? 'text-decoration:line-through;color:var(--ink-3)' : ''}">${esc(t.title)}</span>`,
      `<span class="pill neutral">${esc(t.function)}</span>`, esc(t.owner),
      t.due ? `<span class="${t.status !== 'done' && t.due < today ? 'down' : ''}">${fmtDate(t.due)}</span>` : '',
      `<button class="btn" data-del="${t.id}" style="padding:2px 8px">✕</button>`])), `${tasks.filter((t) => t.status !== 'done').length} open`)}</div>
    <div class="section">${card('Auto-generated action items', actionsList(D.actions))}</div>`;
  },

  settings() {
    const row = (name, env, how) => `<tr><td><b>${name}</b></td><td><span class="src"><span class="dot ${D.sources[name]}"></span>${D.sources[name]}</span>${D.errors?.[name] ? `<div class="small down" style="margin-top:4px">${esc(D.errors[name])}</div>` : ''}</td><td>${env}</td><td class="small">${how}</td></tr>`;
    return `
    ${card('Data sources', `<div class="tbl-wrap"><table><thead><tr><th>Source</th><th>Status</th><th>Env variables</th><th>How to get a key</th></tr></thead><tbody>
      ${row('Mercury', '<code>MERCURY_API_KEY</code>', 'Mercury → Settings → API Tokens → create a <b>Read Only</b> token. (If you enable IP whitelisting, add your server\'s IP.)')}
      ${row('Stripe', '<code>STRIPE_API_KEY</code>', 'Stripe → Developers → API keys → <b>Create restricted key</b> with <i>Read</i> on Subscriptions, Invoices, Customers, Balance, Payouts, Charges.')}
      ${row('Gusto', '<code>GUSTO_ACCESS_TOKEN</code>, <code>GUSTO_COMPANY_UUID</code>', 'Gusto has no simple API key: create an app at dev.gusto.com and authorize it for ChatMD via OAuth. <b>Meanwhile:</b> export Reports → Contractor payments (CSV) and save it as <code>data/gusto-contractor-payments-YYYY.csv</code> — the People page reads it automatically.')}
    </tbody></table></div>`)}
    <div class="grid g2 section">
      ${card('Upload Carta cap table', `<p>Carta → Cap table → <b>Export</b> → “Cap table summary by stakeholder” (.xlsx). Status: <b>${D.capTable.source === 'upload' ? 'imported ' + fmtDate(D.capTable.importedAt.slice(0, 10)) : 'not uploaded'}</b></p><input type="file" id="carta-file" accept=".xlsx,.csv" /> <span id="carta-msg" class="small muted"></span>`)}
      ${card('Upload Gusto export', '<p>Gusto → Reports → <b>Contractor payments</b> → full year → Export CSV, then upload it here. It replaces the previous upload.</p><input type="file" id="gusto-file" accept=".csv" /> <span id="gusto-msg" class="small muted"></span>')}
      ${card('Configuration', '<p>Plan targets, budgets, planned hires, investors, AP bills, and the close checklist live in <code>config/company.json</code>. Tasks and close progress are saved in <code>data/</code>.</p><p class="small muted">Data refreshes every 5 minutes (or click ↻ Refresh). Keys stay on the server — the browser never sees them.</p>')}
      ${card('Security', '<p>Set <code>DASHBOARD_PASSWORD</code> (and optionally <code>DASHBOARD_USER</code>, default <code>cfo</code>) to require a login. Always set this before deploying anywhere public.</p><p class="small muted">Use read-only / restricted keys only. Nothing in this app can move money.</p>')}
    </div>`;
  },
};

function dilution() {
  const c = D.capTable;
  const R = +$('#dl-raise').value || 0, pre = +$('#dl-pre').value || 1, t = (+$('#dl-pool').value || 0) / 100, useSafe = $('#dl-safe').checked;
  const S = c.fullyDilutedShares, p0 = (c.poolAvailable || 0) / S;
  const n = R / (pre + R);
  const safes = useSafe ? c.convertibles.filter((x) => !x.converted).map((x) => ({ ...x, pctPost: (x.amount / (x.cap || pre)) * (pre / (pre + R)) })) : [];
  const s = safes.reduce((a, x) => a + x.pctPost, 0);
  let f = 1 - n - s, topup = 0;
  if (t > p0 * f) { f = (1 - n - s - t) / (1 - p0); topup = t - p0 * f; }
  if (f <= 0) { $('#dl-out').innerHTML = '<p class="down">Inputs give existing holders ≤ 0% — check raise vs valuation.</p>'; return; }
  const postShares = S / f, pps = (pre + R) / postShares;
  const top = c.stakeholders.slice(0, 8);
  const otherPct = c.stakeholders.slice(8).reduce((a, h) => a + h.pct, 0);
  const rows = [
    ...top.map((h) => [esc(h.name), pct(h.pct), pct(h.pct * f)]),
    ...(otherPct ? [[`Other holders (${c.stakeholders.length - 8})`, pct(otherPct), pct(otherPct * f)]] : []),
    ['Option pool — existing', pct(p0), pct(p0 * f)],
    ...(topup > 0.0001 ? [['Option pool — top-up', '—', pct(topup)]] : []),
    ...safes.map((x) => [esc(x.holder), '—', pct(x.pctPost)]),
    ['<b>New investors</b>', '—', `<b>${pct(n)}</b>`],
  ];
  $('#dl-out').innerHTML = table([{ h: 'Holder' }, { h: 'Before', r: 1 }, { h: 'After', r: 1 }], rows) +
    `<div class="small" style="margin-top:8px">Post-money <b>${money(pre + R)}</b> · price/share ≈ <b>$${pps.toFixed(4)}</b> · post shares ≈ ${Math.round(postShares).toLocaleString()} · existing holders diluted <b>${pct(1 - f)}</b></div>`;
}

// ------------------------------------------------------------------ Boot / routing
function render() {
  if (!D) return;
  const id = location.hash.slice(1) || 'home';
  const route = ROUTES.find((r) => r.id === id) || ROUTES[0];
  $('#title').textContent = route.name;
  $('#subtitle').textContent = `${D.company.name} · ${D.company.entity} · updated ${new Date(D.generatedAt).toLocaleString()}`;
  $('#sources').innerHTML = Object.entries(D.sources).map(([k, v]) => `<a class="src" href="#settings" title="${v}"><span class="dot ${v}"></span>${k}${v === 'live' ? '' : ' · ' + v}</a>`).join(' ');
  const sample = Object.entries(D.sources).filter(([, v]) => v !== 'live' && v !== 'csv').map(([k]) => k);
  $('#view').innerHTML = (sample.length && id !== 'settings' ? `<div class="notice">⚠ Showing <b>sample data</b> for ${sample.join(', ')}. <a href="#settings">Connect integrations →</a></div>` : '') + VIEWS[route.id]();
  VIEWS[route.id + 'After']?.();
  renderNav();
  $('#side').classList.remove('open');
  window.scrollTo(0, 0);
}

async function load(refresh = false) {
  try {
    const res = await fetch('api/dashboard' + (refresh ? '?refresh=1' : ''));
    if (!res.ok) throw new Error(await res.text());
    D = await res.json();
    render();
  } catch (e) {
    $('#view').innerHTML = `<div class="card"><b>Could not load data.</b><pre>${esc(e.message)}</pre></div>`;
  }
}

async function api(method, url, body) {
  const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return r.json();
}

document.addEventListener('click', async (e) => {
  const f = e.target.closest('[data-filter]');
  if (f) { actionFilter = f.dataset.filter; render(); return; }
  const del = e.target.closest('[data-del]');
  if (del) { await api('DELETE', `api/tasks/${del.dataset.del}`); D.tasks = D.tasks.filter((t) => t.id !== del.dataset.del); render(); return; }
  if (e.target.id === 'copy-update') { navigator.clipboard.writeText($('#update').value); e.target.textContent = 'Copied ✓'; }
});
document.addEventListener('input', (e) => { if (e.target.id && e.target.id.startsWith('dl-')) dilution(); });
document.addEventListener('change', async (e) => {
  if (e.target.id === 'carta-file' && e.target.files[0]) {
    const f = e.target.files[0];
    $('#carta-msg').textContent = 'Uploading…';
    const r = await fetch('api/upload/carta?name=' + encodeURIComponent(f.name), { method: 'POST', body: f });
    const j = await r.json();
    $('#carta-msg').textContent = j.ok ? `Imported ${j.stakeholders} stakeholders ✓` : j.error;
    if (j.ok) { await load(true); location.hash = '#captable'; }
    return;
  }
  if (e.target.id === 'dl-safe') { dilution(); return; }
  if (e.target.id === 'gusto-file' && e.target.files[0]) {
    const r = await fetch('api/upload/gusto', { method: 'POST', body: await e.target.files[0].text() });
    const j = await r.json();
    $('#gusto-msg').textContent = j.ok ? 'Uploaded ✓ — refreshing…' : j.error;
    if (j.ok) await load(true);
    return;
  }
  if (e.target.dataset.task) {
    const t = D.tasks.find((x) => x.id === e.target.dataset.task);
    t.status = e.target.checked ? 'done' : 'open';
    await api('PATCH', `api/tasks/${t.id}`, { status: t.status }); render();
  }
  if (e.target.dataset.close != null) {
    await api('POST', `api/close/${D.accounting.closeMonth}/${e.target.dataset.close}`);
    await load(false);
  }
});
document.addEventListener('submit', async (e) => {
  if (e.target.id === 'task-form') {
    e.preventDefault();
    const t = await api('POST', 'api/tasks', Object.fromEntries(new FormData(e.target)));
    D.tasks.push(t); render();
  }
});

$('#refresh').onclick = () => { $('#refresh').textContent = '↻ Refreshing…'; load(true).then(() => ($('#refresh').textContent = '↻ Refresh')); };
$('#privacy').onclick = () => { privacy = !privacy; try { localStorage.setItem('privacy', privacy ? '1' : '0'); } catch {} render(); };
$('#theme').onclick = () => {
  const cur = document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const next = cur === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('theme', next); } catch {}
  render();
};
try { const th = localStorage.getItem('theme'); if (th) document.documentElement.dataset.theme = th; } catch {}
window.addEventListener('hashchange', render);
let rz; window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(render, 200); });
setInterval(() => load(false), 5 * 60 * 1000);
load();
