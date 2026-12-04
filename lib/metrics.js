// Turns raw Mercury / Stripe / Gusto data + company config into the dashboard model.
const DAY = 86400000;
const addDays = (iso, n) => new Date(new Date(iso).getTime() + n * DAY).toISOString().slice(0, 10);
const monthKey = (d) => (typeof d === 'string' ? d.slice(0, 7) : d.toISOString().slice(0, 7));
const sum = (arr, f = (x) => x) => arr.reduce((s, x) => s + (Number(f(x)) || 0), 0);
const round = (n, p = 0) => Math.round(n * 10 ** p) / 10 ** p;

function lastNMonthKeys(n, includeCurrent = false) {
  const keys = [];
  const d = new Date();
  d.setDate(1);
  if (!includeCurrent) d.setMonth(d.getMonth() - 1);
  for (let i = 0; i < n; i++) {
    keys.unshift(monthKey(d));
    d.setMonth(d.getMonth() - 1);
  }
  return keys;
}
function addMonths(key, n) {
  const [y, m] = key.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return monthKey(d);
}
function daysUntil(dateStr) {
  const t = new Date(dateStr + 'T12:00:00');
  const now = new Date();
  now.setHours(12, 0, 0, 0);
  return Math.round((t - now) / DAY);
}

function categorize(tx, vendorMap) {
  // Your vendor rules (config) win over Mercury's auto-categories
  const name = (tx.counterparty || '').toLowerCase();
  for (const [k, v] of Object.entries(vendorMap || {})) if (name.includes(k)) return v;
  if (tx.category) return tx.category;
  return tx.amount > 0 ? 'Other Income' : 'Uncategorized';
}

// ---------------------------------------------------------------- Treasury & Burn
function treasury(mercury, stripe, cfg, recv) {
  const vendorMap = cfg.vendorCategories;
  const fin = cfg.financing || {};
  const revProc = ['stripe', ...(cfg.revenue?.otherProcessors || [])].map((x) => x.toLowerCase());
  const finNames = (fin.counterparties || []).map((x) => x.toLowerCase());
  const opNames = (fin.treatAsOperating || []).map((x) => x.toLowerCase());
  const thr = fin.largeInflowThreshold ?? 25000;
  const labels = Object.entries(fin.labels || {}).map(([k, v]) => [k.toLowerCase(), v]);
  const oneTimeNames = (cfg.oneTimeExpenses?.counterparties || []).map((x) => x.toLowerCase());
  const txs = mercury.transactions
    .filter((t) => t.kind !== 'internalTransfer' && !/^transfer (to|from)/i.test(t.counterparty))
    .map((t) => {
      let category = categorize(t, vendorMap);
      const n = (t.counterparty || '').toLowerCase();
      let auto = false;
      if (t.amount > 0 && !opNames.some((x) => n.includes(x))) {
        if (finNames.some((x) => n.includes(x)) || /financ|investment|loan proceeds|capital contribution/i.test(category)) category = 'Financing';
        else if (t.amount >= thr && !revProc.some((x) => n.includes(x))) { category = 'Financing'; auto = true; }
      }
      if (t.amount > 0 && category !== 'Financing' && revProc.some((x) => n.includes(x))) category = 'Revenue';
      const label = labels.find(([k]) => n.includes(k))?.[1] || null;
      const oneTime = t.amount < 0 && oneTimeNames.some((x) => n.includes(x));
      return { ...t, category, autoFinancing: auto, label, oneTime };
    });
  const financingInflows = txs.filter((t) => t.category === 'Financing' && t.amount > 0).sort((a, b) => (a.date < b.date ? 1 : -1));

  const otherCash = (cfg.otherCash || []).filter((a) => a.balance != null);
  const mercuryCash = sum(mercury.accounts, (a) => a.currentBalance);
  const cash = mercuryCash + sum(otherCash, (a) => a.balance);
  const credit = mercury.credit || [];
  const cardOwed = sum(credit, (a) => Math.min(0, a.availableBalance)); // negative = owed incl. pending
  const netCash = cash + cardOwed;
  const months = lastNMonthKeys(12, true);
  const monthly = months.map((k) => {
    const rows = txs.filter((t) => monthKey(t.date) === k);
    const opRows = rows.filter((t) => t.category !== 'Financing');
    const inflow = sum(opRows.filter((t) => t.amount > 0), (t) => t.amount);
    const outflow = -sum(opRows.filter((t) => t.amount < 0), (t) => t.amount);
    const byCategory = {};
    for (const t of opRows.filter((t) => t.amount < 0)) byCategory[t.category] = (byCategory[t.category] || 0) - t.amount;
    const oneTimeOut = -sum(opRows.filter((t) => t.oneTime), (t) => t.amount);
    return { month: k, inflow, outflow, grossBurn: outflow, netBurn: outflow - inflow, oneTimeOut, netBurnRun: outflow - inflow - oneTimeOut, byCategory, financing: sum(rows.filter((t) => t.category === 'Financing'), (t) => t.amount) };
  });

  const complete = monthly.slice(0, -1); // exclude month-to-date
  const last3 = complete.slice(-3);
  // Run-rate burn excludes one-time expenses (e.g. FDA annual fee)
  const avgGross = sum(last3, (m) => m.grossBurn - m.oneTimeOut) / (last3.length || 1);
  const avgNet = sum(last3, (m) => m.netBurnRun) / (last3.length || 1);
  const avgNetActual = sum(last3, (m) => m.netBurn) / (last3.length || 1);
  const lastFull = complete[complete.length - 1];

  // Decided cost changes: delta vs the vendor's last full month of spend
  const vendorSpend = (vendor, month) => -sum(txs.filter((t) => t.amount < 0 && monthKey(t.date) === month && (t.counterparty || '').toLowerCase().includes(vendor.toLowerCase())), (t) => t.amount);
  const costChanges = (cfg.costChanges || []).map((c) => { const base = vendorSpend(c.vendor, lastFull.month); return { ...c, baseMonth: lastFull.month, base, delta: c.newMonthly - base }; });
  const forwardDelta = sum(costChanges, (c) => c.delta);
  const forwardNet = avgNet + forwardDelta;
  const forwardGross = avgGross + forwardDelta;
  const runwayFrom = (c, burn) => (burn > 0 ? c / burn : Infinity);
  const dateIn = (m) => (isFinite(m) ? new Date(Date.now() + m * 30.4375 * DAY).toISOString().slice(0, 10) : null);
  const runwayMonths = runwayFrom(netCash, forwardNet);
  const zeroCashDate = dateIn(runwayMonths);

  // Runway scenarios: add open receivables cumulatively (largest-first by expected date)
  const openRecv = (recv || []).filter((r) => !r.collected && r.amount >= 10000).sort((a, b) => (a.expected < b.expected ? -1 : a.expected > b.expected ? 1 : b.amount - a.amount));
  const runwayScenarios = [{ name: 'No collections (cash today)', cash: netCash, burn: forwardNet }];
  let cum = netCash;
  for (const r of openRecv) { cum += r.amount; runwayScenarios.push({ name: `+ ${r.customer}`, cash: cum, burn: forwardNet }); }
  if (openRecv.length && forwardDelta) runwayScenarios.push({ name: 'All collections, without cost changes', cash: cum, burn: avgNet });
  for (const sc of runwayScenarios) { sc.months = runwayFrom(sc.cash, sc.burn); sc.date = dateIn(sc.months); }

  // Spend controls (leakage)
  const today = new Date().toISOString().slice(0, 10);
  const vendorTx = (v) => txs.filter((t) => t.amount < 0 && (t.counterparty || '').toLowerCase().includes(v.toLowerCase()));
  const spendControls = (cfg.spendControls || []).map((c) => {
    const tx = vendorTx(c.vendor);
    if (c.rule === 'stopped') { const after = tx.filter((t) => t.date >= c.since); return { ...c, breached: after.length > 0, amount: -sum(after, (t) => t.amount), last: after.map((t) => t.date).sort().at(-1) || null }; }
    if (c.rule === 'monthlyCap') { const mtd = -sum(tx.filter((t) => monthKey(t.date) === monthKey(today)), (t) => t.amount); return { ...c, amount: mtd, breached: c.cap != null && mtd > c.cap }; }
    if (c.rule === 'holdIfReceivableOpen') { const r = (recv || []).find((x) => x.invoice === c.receivable); const open = r && !r.collected; const after = tx.filter((t) => t.date > c.after); return { ...c, active: open && today >= c.after, breached: open && after.length > 0, amount: -sum(after, (t) => t.amount), receivableOpen: open }; }
    return { ...c };
  });

  // Spend by category (trailing 90 days) and vendor
  const since90 = new Date(Date.now() - 90 * DAY).toISOString().slice(0, 10);
  const recentOut = txs.filter((t) => t.amount < 0 && t.date >= since90 && t.category !== 'Financing');
  const vendors = {};
  for (const t of recentOut) vendors[t.counterparty] = (vendors[t.counterparty] || 0) - t.amount;
  const topVendors = Object.entries(vendors).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([name, amount]) => ({ name, amount, category: categorize({ counterparty: name, amount: -1 }, vendorMap) }));

  // Vendor spikes: last complete month vs avg of the 3 prior
  const spikes = [];
  if (complete.length >= 4) {
    const lm = complete[complete.length - 1];
    const prior = complete.slice(-4, -1);
    const cats = new Set(Object.keys(lm.byCategory));
    for (const c of cats) {
      const base = sum(prior, (m) => m.byCategory[c] || 0) / 3;
      const cur = lm.byCategory[c] || 0;
      if (base > 1000 && cur > base * 1.25) spikes.push({ category: c, current: cur, baseline: base, pct: cur / base - 1 });
    }
  }

  // Recurring vendors (seen in >=3 of last 4 complete months) -> expected upcoming payables
  const last4 = complete.slice(-4).map((m) => m.month);
  const vendorMonths = {};
  for (const t of txs.filter((t) => t.amount < 0 && last4.includes(monthKey(t.date)))) {
    const v = (vendorMonths[t.counterparty] ||= { months: new Set(), total: 0, days: [] });
    v.months.add(monthKey(t.date));
    v.total -= t.amount;
    v.days.push(Number(t.date.slice(8, 10)));
  }
  const recurring = Object.entries(vendorMonths)
    .filter(([, v]) => v.months.size >= 3)
    .map(([name, v]) => ({ name, monthlyAvg: v.total / v.months.size, lastFullAmount: vendorSpend(name, lastFull.month), mtdAmount: vendorSpend(name, monthKey(new Date())), typicalDay: Math.round(sum(v.days) / v.days.length), category: categorize({ counterparty: name, amount: -1 }, vendorMap) }))
    .sort((a, b) => b.monthlyAvg - a.monthlyAvg);

  // Idle cash recommendation
  const operatingTypes = ['checking'];
  const operatingCash = sum(mercury.accounts.filter((a) => operatingTypes.includes(a.type)), (a) => a.currentBalance);
  const targetOperating = avgGross * (cfg.plan.operatingCashMonths || 3);
  const idleCash = Math.max(0, operatingCash - targetOperating);

  const recentTransactions = [...txs].sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 40);

  return {
    cash, netCash, cardOwed, credit, mercuryCash, otherCash, accounts: mercury.accounts, monthly, financingInflows, financingThreshold: thr,
    avgGross, avgNet, avgNetActual, forwardNet, forwardGross, forwardDelta, costChanges, runwayScenarios, spendControls, lastFull,
    runwayMonths, zeroCashDate,
    mtd: monthly[monthly.length - 1], topVendors, spikes, recurring, operatingCash, targetOperating, idleCash,
    idleCashYield: idleCash * (cfg.plan.treasuryYield || 0.04),
    stripeBalance: stripe.balance, payouts: stripe.payouts, recentTransactions,
  };
}

// ---------------------------------------------------------------- Revenue (Stripe)
function revenue(stripe, mercury, cfg) {
  const subs = stripe.subscriptions;
  const paying = subs.filter((s) => s.mrr > 0);
  const subMrr = sum(paying, (s) => s.mrr);
  const mode = subMrr > 0 ? 'subscription' : 'run-rate';
  const thisMonth = monthKey(new Date());
  const months = lastNMonthKeys(12, false);
  const since30 = new Date(Date.now() - 30 * DAY).toISOString().slice(0, 10);

  // Other revenue processors that deposit straight into Mercury (e.g. PayPal)
  const others = (cfg.revenue?.otherProcessors || []).map((x) => x.toLowerCase());
  const otherTx = mercury.transactions.filter((t) => t.amount > 0 && t.kind !== 'internalTransfer' && others.some((n) => (t.counterparty || '').toLowerCase().includes(n)));
  const charges = stripe.charges || [];

  const oneTimeThr = cfg.revenue?.oneTimeThreshold ?? Infinity;
  const memPrices = cfg.revenue?.membershipPrices || [];
  const isMem = (c) => memPrices.includes(Math.round(c.amount)) && c.date >= (cfg.revenue?.membershipLaunch || '9999') + '-01';
  const memberships = charges.filter(isMem);
  const byMonth = (k) => {
    const all = charges.filter((c) => monthKey(c.date) === k && !isMem(c));
    const ch = all.filter((c) => c.amount < oneTimeThr);
    const custRev = {};
    for (const c of ch) custRev[c.customer] = (custRev[c.customer] || 0) + c.amount;
    return {
      stripe: sum(ch, (c) => c.amount),
      other: sum(otherTx.filter((t) => monthKey(t.date) === k), (t) => t.amount),
      subInvoices: sum(stripe.paidInvoices.filter((i) => i.subscription && monthKey(i.created) === k), (i) => i.amount),
      oneTime: sum(all.filter((c) => c.amount >= oneTimeThr), (c) => c.amount),
      custRev,
    };
  };

  let history, mrr, customers, newMrr, churnedMrr30, churnedLogos30, newCustomers = 0, tiers = {};
  if (mode === 'subscription') {
    history = months.map((k) => ({ month: k, mrr: byMonth(k).subInvoices }));
    history.push({ month: thisMonth, mrr: subMrr, live: true });
    mrr = subMrr;
    customers = paying.length;
    newMrr = sum(paying.filter((s) => monthKey(s.started) === thisMonth), (s) => s.mrr);
    const ch30 = stripe.churned.filter((c) => c.canceledAt && c.canceledAt >= since30);
    churnedMrr30 = sum(ch30, (c) => c.mrr);
    churnedLogos30 = ch30.length;
    for (const s of paying) {
      const key = s.mrr >= 5000 ? 'Enterprise (≥$5k)' : s.mrr >= 1000 ? 'Mid-market ($1k–5k)' : 'SMB (<$1k)';
      (tiers[key] ||= { customers: 0, mrr: 0 }); tiers[key].customers++; tiers[key].mrr += s.mrr;
    }
  } else {
    // No Stripe subscriptions: MRR = trailing full-month recurring revenue (charges + other processors)
    const data = months.map((k) => ({ k, ...byMonth(k) }));
    history = data.map((d) => ({ month: d.k, mrr: d.stripe + d.other, stripe: d.stripe, other: d.other, oneTime: d.oneTime, customers: Object.keys(d.custRev).length }));
    const mtd = byMonth(thisMonth);
    history.push({ month: thisMonth, mrr: mtd.stripe + mtd.other, partial: true });
    const last = data[data.length - 1], prev = data[data.length - 2] || { custRev: {}, stripe: 0, other: 0 };
    const nRR = cfg.revenue?.d2cRunRateMonths || 1;
    mrr = sum(data.slice(-nRR), (d) => d.stripe + d.other) / Math.min(nRR, data.length);
    customers = Object.keys(last.custRev).length;
    const lastSet = new Set(Object.keys(last.custRev)), prevSet = new Set(Object.keys(prev.custRev));
    const lost = [...prevSet].filter((c) => !lastSet.has(c));
    const gained = [...lastSet].filter((c) => !prevSet.has(c));
    newCustomers = gained.length;
    churnedLogos30 = lost.length;
    churnedMrr30 = sum(lost, (c) => prev.custRev[c]);
    newMrr = sum(gained, (c) => last.custRev[c]);
    for (const v of Object.values(last.custRev)) {
      const key = v >= 500 ? 'Business / invoiced (≥$500)' : v >= 50 ? 'Multi-purchase ($50–499)' : 'Individual (<$50)';
      (tiers[key] ||= { customers: 0, mrr: 0 }); tiers[key].customers++; tiers[key].mrr += v;
    }
    if (last.other) tiers['PayPal (via Mercury)'] = { customers: 0, mrr: last.other };
  }

  const valid = history.filter((h) => h.mrr > 0 && !h.partial);
  const look = mode === 'subscription' ? 3 : (cfg.revenue?.growthLookbackMonths || 6);
  const tail = valid.slice(-(look + 1));
  const cmgr3 = tail.length >= 2 ? Math.pow(tail[tail.length - 1].mrr / tail[0].mrr, 1 / (tail.length - 1)) - 1 : 0;
  const prevFull = valid[valid.length - 2];

  // Contracted ARR (signed recurring agreements from config) + collections check against Mercury/Stripe
  const items = cfg.contracts?.items || [];
  const todayISO = new Date().toISOString().slice(0, 10);
  const inflows = mercury.transactions.filter((t) => t.amount > 0 && t.kind !== 'internalTransfer');
  const contracts = items.map((c) => {
    const m = (c.payerMatch || '').toLowerCase();
    const found = m ? sum(inflows.filter((t) => (t.counterparty || '').toLowerCase().includes(m) && (!c.goLive || t.date >= addDays(c.goLive, -45))), (t) => t.amount) : 0;
    const inStripe = (i) => m && String(i.customer || '').toLowerCase().includes(m.split(' ')[0]);
    const stripePaid = sum(stripe.paidInvoices.filter(inStripe), (i) => i.amount);
    const stripeOpen = stripe.openInvoices.filter(inStripe);
    const collected = Math.max(found + stripePaid, c.collected || 0);
    const live = c.goLive && c.goLive <= todayISO;
    const monthsLive = live ? Math.max(0, Math.floor((new Date(todayISO) - new Date(c.goLive)) / (30.4375 * DAY))) : 0;
    const expectedToDate = c.billing === 'monthly' ? monthsLive * (c.arr / 12) : c.billing === 'annual' || c.billing === 'prepaid' ? (live ? c.arr : 0) : 0;
    // Prepaid deals are often discounted (e.g. 5%), so treat >= 90% of expected as collected
    const gap = collected >= expectedToDate * 0.9 ? 0 : expectedToDate - collected;
    return { ...c, mrr: c.arr / 12, collected, expectedToDate, gap, live, invoicedOpen: sum(stripeOpen, (i) => i.amount), openInvoiceCount: stripeOpen.length };
  });
  const segs = {};
  for (const c of contracts) { (segs[c.segment] ||= { segment: c.segment, arr: 0, accounts: 0, lives: 0 }); segs[c.segment].arr += c.arr; segs[c.segment].accounts++; segs[c.segment].lives += c.lives || 0; }
  const contractedArr = sum(contracts, (c) => c.arr);
  const b2bMonthlyMrr = sum(contracts.filter((c) => c.billing === 'monthly'), (c) => c.mrr);
  const membershipCash = sum(memberships, (c) => c.amount);

  return {
    contracted: { arr: contractedArr, mrr: contractedArr / 12, segments: Object.values(segs), contracts, b2bMonthlyMrr, pipelineWeighted: cfg.contracts?.pipelineWeighted || 0, pipelineNotes: cfg.contracts?.pipelineNotes || '' },
    d2cArr: mrr * 12, totalArr: contractedArr + mrr * 12, totalMrr: contractedArr / 12 + mrr,
    memberships: { count: memberships.length, cash: membershipCash, arr: membershipCash, launch: cfg.revenue?.membershipLaunch },
    collectedLastMonth: (history.at(-2)?.mrr || 0) + (history.at(-2)?.oneTime || 0),
    mode, mrr, arr: mrr * 12, customers, arpa: customers ? (mode === 'subscription' ? mrr : mrr - (history.at(-2)?.other || 0)) / customers : 0,
    newMrr, newCustomers, churnedMrr30, churnedLogos30,
    netNewMrr: mode === 'subscription' ? newMrr - churnedMrr30 : mrr - (prevFull?.mrr || mrr),
    grossMrrChurnRate: mode === 'subscription' ? (mrr ? churnedMrr30 / (mrr + churnedMrr30) : 0) : (prevFull?.mrr ? churnedMrr30 / prevFull.mrr : 0),
    logoChurnRate: mode === 'run-rate' && history.at(-3)?.customers ? churnedLogos30 / history.at(-3).customers : null,
    repeatRate: mode === 'run-rate' && history.at(-3)?.customers ? 1 - churnedLogos30 / history.at(-3).customers : null,
    growthLookback: look,
    oneTimeLastMonth: history.at(-2)?.oneTime || 0,
    oneTimeTtm: sum(history, (h) => h.oneTime || 0),
    pastDue: subs.filter((s) => s.status === 'past_due').map((s) => ({ id: s.id, customer: s.customer, mrr: s.mrr })),
    failedCharges30d: stripe.failedCharges30d || 0,
    trials: subs.filter((s) => s.status === 'trialing').length,
    trialMrr: sum(subs, (s) => s.trialMrr),
    history, cmgr3, tiers, mtd: history.at(-1).partial ? history.at(-1).mrr : null,
  };
}

// ---------------------------------------------------------------- Projections (FP&A)
function projections(rev, tre, pay, cfg, recv) {
  const months = 18;
  const start = monthKey(new Date());
  const scenarios = { downside: rev.cmgr3 * 0.5, base: rev.cmgr3, upside: rev.cmgr3 * 1.5, plan: cfg.plan.targetMrrMoMGrowth };
  const opexGrowth = cfg.plan.opexMonthlyGrowth || 0;
  const load = cfg.payroll?.loadFactor || 1.2;
  const b2b = rev.contracted.b2bMonthlyMrr;
  // Open receivables land in their expected month (overdue ones next month)
  const openRecv = recv.filter((r) => !r.collected);
  const recvIn = (k) => sum(openRecv.filter((r) => { const m = monthKey(r.expected); return (m < addMonths(start, 1) ? addMonths(start, 1) : m) === k; }), (r) => r.amount);
  const rows = [];
  const cash = { base: tre.netCash, noRecv: tre.netCash, downside: tre.netCash, upside: tre.netCash };
  const zero = { base: null, noRecv: null, downside: null, upside: null };
  let breakEven = null;
  for (let i = 1; i <= months; i++) {
    const k = addMonths(start, i);
    const hires = sum((cfg.plannedHires || []).filter((h) => h.startMonth <= k), (h) => (h.salary * load) / 12);
    const changes = sum(tre.costChanges.filter((c) => c.from <= k), (c) => c.delta);
    const gross = (tre.avgGross) * Math.pow(1 + opexGrowth, i) + changes + hires;
    const inflow = recvIn(k);
    const row = { month: k, grossBurn: gross, hiresCost: hires, receivables: inflow, b2b };
    for (const s of Object.keys(scenarios)) row[`mrr_${s}`] = rev.mrr * Math.pow(1 + scenarios[s], i) + b2b;
    for (const s of ['base', 'noRecv', 'downside', 'upside']) {
      const g = s === 'noRecv' ? 'base' : s;
      const net = gross - row[`mrr_${g}`];
      cash[s] -= net;
      if (s !== 'noRecv') cash[s] += inflow;
      row[`net_${s}`] = net;
      row[`cash_${s}`] = cash[s];
      if (cash[s] < 0 && !zero[s]) zero[s] = k;
    }
    if (!breakEven && row.net_base <= 0) breakEven = k;
    rows.push(row);
  }
  const yearEnd = rows.find((r) => r.month.endsWith('-12')) || rows[11];
  const d2cAt = (i, g) => rev.mrr * Math.pow(1 + g, i) * 12;
  const budgetActual = !cfg.plan.monthlyOpexBudget ? [] : tre.monthly.slice(-4, -1).map((m) => ({ month: m.month, actual: m.grossBurn, budget: cfg.plan.monthlyOpexBudget, variance: m.grossBurn - cfg.plan.monthlyOpexBudget }));
  const lf = tre.lastFull;
  return {
    scenarios, rows, zeroCash: zero, breakEven,
    projectedArr12: rev.contracted.arr + d2cAt(12, rev.cmgr3),
    projectedArrYearEnd: yearEnd ? rev.contracted.arr + d2cAt(rows.indexOf(yearEnd) + 1, rev.cmgr3) : null,
    yearEndMonth: yearEnd?.month,
    arrTarget: cfg.plan.endOfYearArrTarget,
    // CFO-report definition: net burn ÷ collected revenue (last full month)
    burnMultiple: rev.collectedLastMonth > 0 ? lf.netBurn / rev.collectedLastMonth : null,
    burnMultipleRun: rev.collectedLastMonth > 0 ? lf.netBurnRun / rev.collectedLastMonth : null,
    netBurnTarget: cfg.plan.netBurnTarget || null,
    budgetActual,
  };
}

// ---------------------------------------------------------------- Receivables (manual, from config) with auto-collection detection
function receivables(mercury, stripe, cfg) {
  const inflows = mercury.transactions.filter((t) => t.amount > 0 && t.kind !== 'internalTransfer');
  const used = new Set();
  return (cfg.receivables || []).map((r) => {
    const m = (r.payerMatch || '').toLowerCase();
    const hit = m && inflows.find((t) => !used.has(t.id) && t.date >= r.invoiced && (t.counterparty || '').toLowerCase().includes(m) && t.amount >= r.amount * 0.9);
    if (hit) used.add(hit.id);
    const daysOut = -daysUntil(r.invoiced);
    const daysLate = r.expected ? -daysUntil(r.expected) : 0;
    return { ...r, collected: !!hit || !!r.collected, collectedOn: hit?.date || null, daysOut, daysLate: Math.max(0, daysLate) };
  });
}
// ---------------------------------------------------------------- Accounting (AR / AP / Close)
function accounting(stripe, tre, cfg, closeState, recv = []) {
  const buckets = { Current: 0, '1–30': 0, '31–60': 0, '61–90': 0, '90+': 0 };
  const ar = stripe.openInvoices.map((i) => {
    const overdue = i.due ? -daysUntil(i.due) : 0;
    const bucket = overdue <= 0 ? 'Current' : overdue <= 30 ? '1–30' : overdue <= 60 ? '31–60' : overdue <= 90 ? '61–90' : '90+';
    buckets[bucket] += i.amount;
    return { ...i, daysOverdue: Math.max(0, overdue), bucket };
  });
  for (const r of recv.filter((x) => !x.collected)) {
    const overdue = r.daysLate;
    const bucket = overdue <= 0 ? 'Current' : overdue <= 30 ? '1–30' : overdue <= 60 ? '31–60' : overdue <= 90 ? '61–90' : '90+';
    buckets[bucket] += r.amount;
    ar.push({ id: r.invoice, number: r.invoice, customer: r.customer, amount: r.amount, created: r.invoiced, due: r.expected, daysOverdue: overdue, bucket, source: 'manual', note: r.note });
  }
  ar.sort((a, b) => b.daysOverdue - a.daysOverdue || b.amount - a.amount);

  const today = new Date();
  const ap = (cfg.apBills || []).map((b) => ({ ...b, daysUntilDue: daysUntil(b.due) })).sort((a, b) => a.daysUntilDue - b.daysUntilDue);
  const expected = tre.recurring.map((r) => {
    const d = new Date(today.getFullYear(), today.getMonth(), r.typicalDay);
    if (d < today) d.setMonth(d.getMonth() + 1);
    return { vendor: r.name, amount: r.monthlyAvg, due: d.toISOString().slice(0, 10), category: r.category, source: 'recurring (Mercury)' };
  }).sort((a, b) => (a.due < b.due ? -1 : 1));

  const closeMonth = monthKey(new Date(today.getFullYear(), today.getMonth() - 1, 1));
  const done = closeState[closeMonth] || [];
  const close = cfg.closeChecklist.map((item, idx) => ({ idx, item, done: done.includes(idx) }));
  const uncategorized = tre.recentTransactions.filter((t) => t.category === 'Uncategorized').length;

  return {
    receivables: recv,
    ar, arBuckets: buckets, arTotal: sum(ar, (i) => i.amount), arOverdue: sum(ar.filter((i) => i.daysOverdue > 0), (i) => i.amount),
    ap, apTotal: sum(ap, (b) => b.amount), expectedPayables: expected, next30Payables: sum(expected, (e) => e.amount) + sum(ap.filter((b) => b.daysUntilDue <= 30), (b) => b.amount),
    closeMonth, close, closePct: close.length ? close.filter((c) => c.done).length / close.length : 0, uncategorized,
  };
}

// ---------------------------------------------------------------- Payroll (Gusto)
function payroll(gusto, cfg) {
  const load = cfg.payroll?.loadFactor || 1.2;
  const emps = gusto.employees || [];
  const annual = sum(emps, (e) => e.annualSalary);
  const byDept = {};
  for (const e of emps) {
    const d = (byDept[e.department] ||= { department: e.department, headcount: 0, salaries: 0, budget: cfg.payroll?.departmentBudgets?.[e.department] || 0 });
    d.headcount++;
    d.salaries += e.annualSalary;
  }
  for (const d of Object.values(byDept)) d.loaded = d.salaries * load;
  const runs = gusto.payrolls || [];
  const lastRun = runs[0] || null;
  const nextPayDate = lastRun ? new Date(new Date(lastRun.payDate).getTime() + 14 * DAY).toISOString().slice(0, 10) : null;
  const employeeMonthly = runs.length ? (sum(runs.slice(0, 4), (r) => r.companyDebit || r.grossPay + r.employerTaxes + r.benefits) / Math.min(4, runs.length)) * (26 / 12) : (annual * load) / 12;

  // Contractor payments (Gusto CSV export or API)
  const cp = gusto.contractorPayments || [];
  const asOf = gusto.asOf || new Date().toISOString().slice(0, 10);
  const asOfMonth = monthKey(asOf);
  const fullMonths = []; { let k = addMonths(asOfMonth, -1); for (let i = 0; i < 12; i++) { fullMonths.unshift(k); k = addMonths(k, -1); } }
  const contractorMonthly = fullMonths.map((k) => ({ month: k, amount: sum(cp.filter((p) => monthKey(p.date) === k), (p) => p.amount) }));
  const last3 = contractorMonthly.slice(-3);
  const contractorMonthlyAvg = sum(last3, (m) => m.amount) / 3;
  const year = asOf.slice(0, 4);
  const people = {};
  for (const p of cp) {
    const c = (people[p.name] ||= { name: p.name, total: 0, ytd: 0, payments: 0, first: p.date, last: p.date, months: {}, method: p.method, department: p.department });
    c.total += p.amount; c.payments++;
    if (p.date.startsWith(year)) c.ytd += p.amount;
    if (p.date < c.first) c.first = p.date;
    if (p.date > c.last) { c.last = p.date; c.method = p.method; }
    c.months[monthKey(p.date)] = (c.months[monthKey(p.date)] || 0) + p.amount;
  }
  const isEntityCorp = (n) => /\b(inc|corp|corporation|incorporated)\b\.?/i.test(n);
  const contractorStats = Object.values(people).map((c) => {
    const l3 = sum(last3, (m) => c.months[m.month] || 0) / 3;
    const daysSince = Math.round((new Date(asOf) - new Date(c.last)) / DAY);
    return {
      ...c, avgMonthly3: l3, daysSinceLast: daysSince, active: daysSince <= 45,
      entity: /\b(llc|inc|corp|ltd|co)\b/i.test(c.name) ? 'Business' : 'Individual',
      needs1099: c.ytd >= 600 && !isEntityCorp(c.name),
      trend: fullMonths.slice(-6).map((k) => c.months[k] || 0),
    };
  }).sort((a, b) => b.ytd - a.ytd);
  const contractors = contractorStats.length ? contractorStats : (gusto.contractors || []);

  return {
    source: gusto.source || 'api', asOf,
    employees: emps.sort((a, b) => a.department.localeCompare(b.department) || b.annualSalary - a.annualSalary),
    contractors, contractorStats, contractorMonthly, contractorMonthlyAvg,
    contractorYtd: sum(contractorStats, (c) => c.ytd),
    activeContractors: contractorStats.filter((c) => c.active).length,
    needs1099: contractorStats.filter((c) => c.needs1099),
    headcount: emps.length, annualSalaries: annual, annualLoaded: annual * load,
    monthlyCost: (emps.length ? employeeMonthly : 0) + contractorMonthlyAvg,
    byDept: Object.values(byDept), runs, lastRun, nextPayDate,
    totalBudget: sum(Object.values(cfg.payroll?.departmentBudgets || {})),
    contractorBudgetMonthly: cfg.payroll?.contractorBudgetMonthly || null,
    plannedHires: cfg.plannedHires || [],
  };
}

// ---------------------------------------------------------------- Tax
function nextDate(month, day, now = new Date()) {
  let y = now.getFullYear();
  let d = new Date(y, month - 1, day);
  if (d < new Date(now.toDateString())) d = new Date(y + 1, month - 1, day);
  return d.toISOString().slice(0, 10);
}
function tax(pay, tre, rev, cfg) {
  const filings = [
    { name: 'Form 1099-NEC to contractors + IRS', date: nextDate(1, 31), owner: 'Accounting', auto: !!pay.needs1099.length && pay.source !== 'sample', note: pay.needs1099.length ? `${pay.needs1099.length} contractors paid ≥$600 YTD likely need a 1099-NEC (${pay.needs1099.map((c) => c.name).join(', ')}). Gusto files 1099s for contractors paid through it — verify W-9s/TINs are on file in Gusto by early January.` : 'Collect W-9s now; file for anyone paid ≥$600.' },
    ...(pay.headcount ? [{ name: 'W-2s, Q4 Form 941 & annual Form 940', date: nextDate(1, 31), owner: 'Payroll', auto: true, note: 'Gusto files automatically — verify filings in Gusto > Taxes & compliance.' }] : []),
    ...(cfg.company.incorporationState !== 'IN' ? [{ name: 'Delaware Franchise Tax & Annual Report', date: nextDate(3, 1), owner: 'Tax', auto: false, conditional: cfg.company.incorporationState !== 'DE', note: (cfg.company.incorporationState !== 'DE' ? 'Only if Delaware-incorporated (set company.incorporationState in config). ' : '') + 'Use the Assumed Par Value Capital method — usually saves thousands vs. the default authorized-shares method.' }] : []),
    { name: 'Federal Form 1120 (or Form 7004 extension)', date: nextDate(4, 15), owner: 'Tax', auto: false, note: 'Extension moves filing to Oct 15 but NOT payment of any tax due.' },
    { name: 'Form 6765 R&D credit (filed with 1120)', date: nextDate(4, 15), owner: 'Tax', auto: false, note: 'Elect the payroll-tax offset on the original, timely filed return.' },
    ...(pay.headcount ? [
      { name: 'Q1 Form 941 (+ Form 8974 R&D offset)', date: nextDate(4, 30), owner: 'Payroll', auto: true, note: 'R&D payroll offset begins the first quarter after the 1120 is filed.' },
      { name: 'Q2 Form 941', date: nextDate(7, 31), owner: 'Payroll', auto: true, note: 'Gusto files.' },
      { name: 'Q3 Form 941', date: nextDate(10, 31), owner: 'Payroll', auto: true, note: 'Gusto files.' },
    ] : []),
    { name: 'Federal estimated tax (if taxable income)', date: nextDate(12, 15), owner: 'Tax', auto: false, note: 'Usually N/A while loss-making — confirm with CPA.', conditional: true },
    ...(cfg.company.regCrowdfunding ? [
      { name: 'Reg CF annual report (Form C-AR) + post on website', date: nextDate(4, 30), owner: 'Tax / Legal', auto: false, note: 'Required within 120 days of FYE after a Reg CF (WeFunder) raise; includes FY2026 financial statements certified by the CEO or reviewed by a CPA depending on amount raised. Coordinate with WeFunder.' },
    ] : []),
    ...((cfg.company.stateFilings || []).includes('IN') ? [
      { name: 'Indiana corporate return (Form IT-20)', date: nextDate(5, 15), owner: 'Tax', auto: false, note: 'Indiana-incorporated C-corp — confirm due date with your CPA. Also file the Indiana Business Entity Report (biennial, due in your formation anniversary month) with the Secretary of State.' },
    ] : []),
    ...((cfg.company.stateFilings || []).includes('CA') ? [
      { name: 'California Form 100 (franchise tax return)', date: nextDate(4, 15), owner: 'Tax', auto: false, note: '$800 minimum franchise tax; CA Statement of Information due every 2 years.' },
    ] : []),
  ].map((f) => ({ ...f, daysLeft: daysUntil(f.date) })).sort((a, b) => a.daysLeft - b.daysLeft);

  // R&D credit estimate (ASC startup method ≈ 6% of QREs)
  const pct = cfg.payroll.rdTimePct || {};
  const contractorRdPct = cfg.payroll?.contractorRdPct ?? 0.5;
  const wageQre = sum(pay.employees, (e) => e.annualSalary * (pct[e.department] || 0)) + pay.contractorYtd * contractorRdPct * 0.65; // contract research counts at 65%
  const cloudLast12 = sum(tre.monthly.slice(0, -1), (m) => (m.byCategory['Cloud'] || 0) + (m.byCategory['AI/LLM APIs'] || 0));
  const cloudQre = cloudLast12 * 0.6; // portion used for development/testing
  const qre = wageQre + cloudQre;
  const rdCredit = qre * 0.06;

  const opportunities = [
    { title: 'Federal R&D tax credit (IRC §41) + payroll tax offset', value: rdCredit, detail: `Est. QREs ≈ $${Math.round(qre).toLocaleString()} (R&D wages $${Math.round(wageQre).toLocaleString()} + dev cloud/LLM spend $${Math.round(cloudQre).toLocaleString()}). ${pay.headcount ? 'As a qualified small business (<$5M gross receipts, <5 years) up to $500k/yr can offset employer payroll taxes even with no income tax.' : 'Contractor research counts at 65% only if ChatMD bears the financial risk and owns the results (check contracts). With no W-2 payroll there is no payroll tax to offset yet, so the credit carries forward (20 yrs) against future income tax — still worth documenting now.'}`, action: 'Engage R&D credit provider; document technical uncertainty per project.' },
    { title: '§174A domestic R&E expensing', value: null, detail: 'Domestic R&E costs are again immediately deductible (OBBBA 2025). Confirm with your CPA whether any retroactive relief for 2022–2024 capitalized R&E was elected, and that the 2026 return expenses R&E currently.', action: 'Confirm treatment with CPA before the 1120 is prepared.' },
    { title: 'QSBS (§1202) eligibility tracking', value: null, detail: 'C-corp with <$75M gross assets at issuance (post-July 2025 rules) — founders/investors may exclude a large share of gains. Keep records of asset tests at each issuance.', action: 'Add QSBS representation memo to data room.' },
    { title: 'SaaS sales-tax nexus review', value: null, detail: `With ~${rev.customers} customers across states, SaaS is taxable in some states (e.g. TX, NY, WA, PA). Check economic-nexus thresholds; consider Stripe Tax.`, action: 'Run nexus study by customer billing state.' },
    { title: 'Idle-cash yield', value: tre.idleCashYield, detail: `≈$${Math.round(tre.idleCash).toLocaleString()} in checking above a ${cfg.plan.operatingCashMonths}-month operating buffer. Moving it to Mercury Treasury at ~${(cfg.plan.treasuryYield * 100).toFixed(1)}% earns this per year (taxable interest).`, action: 'Sweep excess to Treasury.' },
  ];
  return { filings, opportunities, rdCredit, qre };
}

// ---------------------------------------------------------------- Investor Relations
function investorRelations(rev, tre, proj, pay, cfg) {
  const raised = sum(cfg.investors, (i) => i.amount);
  const now = new Date();
  const upcoming = (cfg.irCalendar || []).map((e) => {
    let date = e.date;
    if (e.cadence === 'monthly') {
      const d = new Date(now.getFullYear(), now.getMonth(), e.dayOfMonth);
      if (d < new Date(now.toDateString())) d.setMonth(d.getMonth() + 1);
      date = d.toISOString().slice(0, 10);
    }
    return { title: e.title, date, daysLeft: daysUntil(date) };
  }).sort((a, b) => a.daysLeft - b.daysLeft);

  const fmt = (n) => '$' + Math.round(n).toLocaleString();
  const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1).toLocaleString('en-US', { month: 'long', year: 'numeric' });
  const update = `Subject: ${cfg.company.name} — ${lastMonth} Investor Update

Hi all,

Quick update on ${cfg.company.name} for ${lastMonth}.

KEY METRICS
• ARR: ${fmt(rev.arr)} (MRR ${fmt(rev.mrr)}), ${(rev.cmgr3 * 100).toFixed(1)}% compounded monthly growth over the last 3 months
• Customers: ${rev.customers} paying, ARPA ${fmt(rev.arpa)}/mo, ${rev.trials} active trials
• Net new MRR (30d): ${fmt(rev.netNewMrr)}; gross MRR churn ${(rev.grossMrrChurnRate * 100).toFixed(1)}%
• Cash: ${fmt(tre.cash)}; avg net burn ${fmt(tre.avgNet)}/mo; runway ${isFinite(tre.runwayMonths) ? tre.runwayMonths.toFixed(1) + ' months' : 'cash-flow positive'}
• Team: ${pay.headcount} FTEs

HIGHLIGHTS
• [Win #1]
• [Win #2]

LOWLIGHTS / CHALLENGES
• [Challenge]

ASKS
• [Intros to health-system buyers / candidates for open roles]

Thank you for your support,
[CEO]`;

  return {
    investors: cfg.investors, raised, capTable: cfg.capTable, upcoming, update,
    pipeline: (cfg.fundingPipeline || []).map((f) => ({ ...f, daysLeft: f.due ? daysUntil(f.due) : null })),
    fundraiseSignal: tre.runwayMonths < 9 ? 'Raise now' : tre.runwayMonths < 15 ? 'Start preparing raise (6–9 mo process)' : 'Comfortable — build metrics',
    metricsForBoard: {
      arr: rev.arr, mrrGrowth: rev.cmgr3, burnMultiple: proj.burnMultiple, runway: tre.runwayMonths,
      projectedArr12: proj.projectedArr12, customers: rev.customers, headcount: pay.headcount,
    },
  };
}

// ---------------------------------------------------------------- Action items (Command Center)
function actionItems({ rev, tre, proj, acct, pay, tx, ir, sources, cfg, cap, fc }) {
  const items = [];
  const push = (severity, fn, title, detail, link) => items.push({ severity, function: fn, title, detail, link });
  const fmt = (n) => '$' + Math.round(n).toLocaleString();

  for (const [name, s] of Object.entries(sources)) {
    if (s === 'csv') push('info', 'Setup', `${name}: using CSV export${pay.asOf ? ' as of ' + pay.asOf : ''}`, `Drop a fresh export into data/ monthly, or connect the ${name} API for live data.`, '#settings');
    else if (s !== 'live') push('info', 'Setup', `Connect ${name}`, s === 'error' ? `${name} API call failed — check the key (showing sample data).` : `${name} is showing SAMPLE data until an API key is added.`, '#settings');
  }
  // Receivables: the cash that decides runway
  const late = acct.receivables.filter((r) => !r.collected && r.daysLate > 0);
  if (late.length) {
    const amt = sum(late, (r) => r.amount);
    const sev = tre.runwayMonths < 2 ? 'critical' : 'high';
    push(sev, 'Treasury', `${fmt(amt)} receivable${late.length > 1 ? 's' : ''} past expected date`, `${late.map((r) => `${r.customer} ${fmt(r.amount)} (${r.daysLate}d late)`).join('; ')}. Without it, runway is ${tre.runwayMonths.toFixed(1)} months.`, '#treasury');
  }
  for (const r of acct.receivables.filter((r) => r.collected && r.collectedOn && daysUntil(r.collectedOn) >= -7)) push('info', 'Treasury', `Collected: ${r.customer} ${fmt(r.amount)}`, `Matched in Mercury on ${r.collectedOn}.`, '#treasury');
  for (const c of tre.spendControls) {
    if (c.rule === 'stopped' && c.breached) push('high', 'FP&A', `Leakage: ${c.vendor} still charging`, `${fmt(c.amount)} since ${c.since} (last ${c.last}). ${c.note || ''}`, '#fpa');
    if (c.rule === 'monthlyCap' && c.breached) push('medium', 'FP&A', `${c.vendor} over monthly cap`, `${fmt(c.amount)} MTD vs ${fmt(c.cap)} cap.`, '#fpa');
    if (c.rule === 'holdIfReceivableOpen' && c.active) push('high', 'FP&A', `Hold ${c.vendor} & discretionary spend`, `${c.note}${c.breached ? ` — ${fmt(c.amount)} already charged after ${c.after}.` : ''}`, '#fpa');
    else if (c.rule === 'holdIfReceivableOpen' && c.receivableOpen && daysUntil(c.after) <= 7) push('medium', 'FP&A', `Decision ${c.after}: hold ${c.vendor} if GROW not received`, c.note, '#fpa');
  }
  for (const c of rev.contracted.contracts.filter((c) => c.live && c.gap > 0 && c.billing === 'monthly')) push('high', 'Accounting · AR', c.collected ? `${c.account}: under-collected (${fmt(c.collected)} of ${fmt(c.expectedToDate)})` : `${c.account}: no payment found since go-live`, `Live ${c.goLive}; ${fmt(c.expectedToDate)} expected, ${fmt(c.collected)} received (Mercury + Stripe). ${c.invoicedOpen ? ` Stripe shows ${fmt(c.invoicedOpen)} invoiced & unpaid (vs ${fmt(c.mrr)}/mo contract).` : ''} Confirm PEPM invoices are issued & paid.`, '#accounting');
  const noBilling = rev.contracted.contracts.filter((c) => !c.live && !c.goLive && c.billing === 'monthly');
  if (noBilling.length) push('medium', 'Accounting · AR', `Issue first invoices: ${noBilling.length} signed employer accounts`, noBilling.map((c) => c.account).join(', ') + ' — no go-live/billing date set.', '#revenue');
  for (const f of ir.pipeline.filter((f) => f.daysLeft != null && f.daysLeft <= 14 && f.daysLeft >= -30)) push(f.daysLeft < 0 ? 'high' : 'medium', 'Investor Relations', `${f.next} — ${f.source}`, `${f.owner} · due ${f.due}${f.daysLeft < 0 ? ` (${-f.daysLeft}d overdue)` : ` (${f.daysLeft}d)`}. ${f.status}`, '#ir');
  if (fc) {
    const nm = fc.majorNames.length ? 'major collections' : 'collections';
    if (fc.belowFloor) push('critical', 'Treasury', `13-week forecast: cash below ${fmt(fc.floor)} floor week of ${fc.belowFloor}`, `Even with expected collections. Low point ${fmt(fc.min.cash)} (week ${fc.min.week}).`, '#cashflow');
    else if (fc.belowFloorNoMajor) push(fc.overdue.some((r) => r.amount >= 10000) ? 'high' : 'medium', 'Treasury', `Without ${nm}, cash falls below ${fmt(fc.floor)} week of ${fc.belowFloorNoMajor}`, `13-week low ${fmt(fc.minNoMajor.cash)} without ${fc.majorNames.join(', ') || nm}; ${fmt(fc.min.cash)} with them.`, '#cashflow');
    if (!fc.assumptions.deferredComp) push('info', 'FP&A', 'Add deferred-comp balance to the 13-week forecast', 'Set forecast.deferredComp.balance, start date and installments in config so repayments are scheduled.', '#cashflow');
  }
  if (proj.netBurnTarget && tre.forwardNet > proj.netBurnTarget) push('medium', 'FP&A', `Forward net burn ${fmt(tre.forwardNet)} above ${fmt(proj.netBurnTarget)} target`, 'After decided cost changes.', '#fpa');
  if (cap.source === 'none') push('info', 'Setup', 'Upload Carta cap table', 'Carta → Cap table → Export → "Cap table summary by stakeholder" (.xlsx), then Integrations → Upload Carta export.', '#settings');
  else if (cap.importedDaysAgo > 45) push('info', 'Investor Relations', `Cap table is ${cap.importedDaysAgo} days old`, 'Re-export from Carta after any grants, exercises or closes.', '#captable');
  const missingCap = cap.convertibles.filter((c) => !c.cap && !c.converted);
  if (missingCap.length) push('medium', 'Investor Relations', `Add terms for ${missingCap.length} SAFE/convertible(s)`, `${missingCap.map((c) => c.holder).join(', ')} — valuation cap/discount needed for dilution modeling.`, '#captable');
  if (cap.last409A && daysUntil(cap.last409A) < -330) push('high', 'Tax', '409A valuation expiring', `Last 409A ${cap.last409A}; refresh before granting options (safe harbor is 12 months or until a material event like a priced round).`, '#captable');
  else if (!cap.last409A) push('medium', 'Tax', 'Record last 409A date', 'Needed before option grants — set capTable.last409A in config (or confirm none issued yet).', '#captable');
  const autoFin = tre.financingInflows.filter((t) => t.autoFinancing);
  if (autoFin.length) push('medium', 'Treasury', `Confirm ${autoFin.length} large inflow(s) treated as financing`, `${autoFin.slice(0, 3).map((t) => `${t.counterparty} ${fmt(t.amount)}`).join('; ')}${autoFin.length > 3 ? '…' : ''}. Excluded from burn. If any is revenue, add it to financing.treatAsOperating in config.`, '#treasury');
  if (pay.needs1099?.length) push('medium', 'Tax', `${pay.needs1099.length} contractors need 1099-NECs`, `Paid ≥$600 YTD: ${pay.needs1099.map((c) => c.name).join(', ')}. Confirm W-9s on file in Gusto before Jan 31.`, '#payroll');
  if (pay.contractorBudgetMonthly && pay.contractorMonthlyAvg > pay.contractorBudgetMonthly) push('medium', 'Payroll', 'Contractor spend over budget', `${fmt(pay.contractorMonthlyAvg)}/mo vs ${fmt(pay.contractorBudgetMonthly)} budget.`, '#payroll');
  if (rev.failedCharges30d >= 10) push('medium', 'Revenue', `${rev.failedCharges30d} failed Stripe charges in 30 days`, 'Recoverable revenue — enable Smart Retries / card-updater and failed-payment emails.', '#revenue');
  if (rev.mode === 'run-rate' && rev.customers > 50) push('medium', 'Revenue', 'Move repeat buyers onto Stripe Subscriptions', `${rev.customers} customers paid last month via one-off charges. Subscriptions give contractual MRR, auto-renewal, dunning and cleaner metrics for investors.`, '#revenue');

  const withAll = tre.runwayScenarios.at(-1);
  if (tre.runwayMonths < 6) push('critical', 'Treasury', `Runway is ${tre.runwayMonths.toFixed(1)} months on cash in hand`, `Net cash ${fmt(tre.netCash)} at ${fmt(tre.forwardNet)}/mo forward burn → zero ≈ ${tre.zeroCashDate}.${tre.runwayScenarios.length > 1 ? ` With open receivables: ${tre.runwayScenarios[tre.runwayScenarios.length - (tre.forwardDelta ? 2 : 1)].months.toFixed(1)} months.` : ''}`, '#treasury');
  else if (tre.runwayMonths < (cfg.plan.minRunwayMonths || 12)) push('high', 'Treasury', `Runway ${tre.runwayMonths.toFixed(1)} mo is below ${cfg.plan.minRunwayMonths}-mo policy`, `Zero-cash ≈ ${tre.zeroCashDate}. ${ir.fundraiseSignal}.`, '#treasury');
  if (tre.idleCash > 50000) push('medium', 'Treasury', `Move ${fmt(tre.idleCash)} idle cash to Treasury`, `Earns ≈ ${fmt(tre.idleCashYield)}/yr while keeping ${cfg.plan.operatingCashMonths} months of opex in checking.`, '#treasury');
  for (const s of tre.spikes) push('medium', 'FP&A', `${s.category} spend up ${(s.pct * 100).toFixed(0)}%`, `${fmt(s.current)} last month vs ${fmt(s.baseline)} 3-mo avg. Review drivers.`, '#fpa');
  for (const b of proj.budgetActual.slice(-1)) if (b.variance > 0) push('medium', 'FP&A', `Opex over budget by ${fmt(b.variance)} in ${b.month}`, `Actual ${fmt(b.actual)} vs budget ${fmt(b.budget)}.`, '#fpa');

  const over60 = acct.ar.filter((i) => i.daysOverdue > 60 && i.source !== 'manual');
  if (over60.length) push('high', 'Accounting · AR', `${over60.length} invoice(s) >60 days overdue (${fmt(sum(over60, (i) => i.amount))})`, over60.map((i) => i.customer).join(', ') + ' — escalate collections / consider pausing service.', '#accounting');
  const over0 = acct.ar.filter((i) => i.daysOverdue > 0 && i.daysOverdue <= 60 && i.source !== 'manual');
  if (over0.length) push('medium', 'Accounting · AR', `${over0.length} invoice(s) 1–60 days overdue`, 'Send dunning reminders from Stripe.', '#accounting');
  if (rev.pastDue.length) push('high', 'Revenue', `${rev.pastDue.length} past-due subscriptions (${fmt(sum(rev.pastDue, (p) => p.mrr))} MRR at risk)`, 'Failed payments — check Stripe Smart Retries & reach out.', '#revenue');
  for (const b of acct.ap.filter((b) => b.daysUntilDue <= 10)) push(b.daysUntilDue < 0 ? 'high' : 'medium', 'Accounting · AP', `${b.daysUntilDue < 0 ? 'OVERDUE' : 'Pay'}: ${b.vendor} ${fmt(b.amount)}`, `Due ${b.due} (${b.status}).`, '#accounting');
  if (acct.closePct < 1 && new Date().getDate() >= 5) push(new Date().getDate() > 15 ? 'high' : 'medium', 'Accounting · Close', `${acct.closeMonth} close ${Math.round(acct.closePct * 100)}% complete`, `${acct.close.filter((c) => !c.done).length} checklist items remaining.`, '#accounting');

  for (const f of tx.filings.filter((f) => f.daysLeft <= 60 && !f.auto && !f.conditional)) push(f.daysLeft <= 14 ? 'high' : 'medium', 'Tax', `${f.name} — due ${f.date}`, `${f.daysLeft} days left. ${f.note}`, '#tax');
  if (tx.rdCredit > 10000) push('medium', 'Tax', `Claim est. ${fmt(tx.rdCredit)} R&D credit`, 'Usable against payroll taxes. Start documentation before year-end.', '#tax');

  for (const d of pay.byDept) if (d.budget && d.loaded > d.budget) push('medium', 'Payroll', `${d.department} loaded payroll over budget`, `${fmt(d.loaded)} vs ${fmt(d.budget)} budget.`, '#payroll');
  if (pay.nextPayDate && daysUntil(pay.nextPayDate) <= 5 && daysUntil(pay.nextPayDate) >= 0) push('medium', 'Payroll', `Payroll runs ${pay.nextPayDate}`, `≈ ${fmt(pay.lastRun.companyDebit)} debit from Mercury — confirm funding in checking.`, '#payroll');

  for (const e of ir.upcoming.filter((e) => e.daysLeft <= 14)) push(e.daysLeft <= 3 ? 'high' : 'medium', 'Investor Relations', e.title, `Due ${e.date} (${e.daysLeft} days). Draft is pre-filled in IR.`, '#ir');

  const order = { critical: 0, high: 1, medium: 2, info: 3 };
  return items.sort((a, b) => order[a.severity] - order[b.severity]);
}

// ---------------------------------------------------------------- Cap table (Carta export + config)
function capTable(carta, cfg) {
  const ct = cfg.capTable || {};
  const convertibles = (ct.convertibles || []).map((c) => ({ ...c }));
  const base = { source: carta ? 'upload' : 'none', convertibles, last409A: ct.last409A || null, fmvPerShare: ct.fmvPerShare || null, seedTargetValuation: ct.seedTargetValuation || null, authorizedShares: ct.authorizedShares || null };
  if (!carta) return { ...base, stakeholders: [], classes: [], pool: [], fullyDilutedShares: ct.fullyDilutedShares || null, poolAvailable: ct.optionPoolAvailable || null };
  const groups = {};
  for (const h of carta.stakeholders) { const g = h.group || 'Ungrouped'; (groups[g] ||= { group: g, shares: 0, holders: 0 }); groups[g].shares += h.shares; groups[g].holders++; }
  const fd = carta.fullyDilutedShares;
  return {
    ...base, ...carta, source: 'upload',
    groups: Object.values(groups).map((g) => ({ ...g, pct: g.shares / fd })).sort((a, b) => b.shares - a.shares),
    top10Pct: carta.stakeholders.slice(0, 10).reduce((s, h) => s + h.pct, 0),
    poolPct: fd ? carta.poolAvailable / fd : 0,
    importedDaysAgo: Math.round((Date.now() - new Date(carta.importedAt)) / DAY),
  };
}

function build({ mercury, stripe, gusto, cfg, sources, closeState, carta }) {
  const recv = receivables(mercury, stripe, cfg);
  const tre = treasury(mercury, stripe, cfg, recv);
  const rev = revenue(stripe, mercury, cfg);
  const pay = payroll(gusto, cfg);
  const proj = projections(rev, tre, pay, cfg, recv);
  const acct = accounting(stripe, tre, cfg, closeState, recv);
  const tx = tax(pay, tre, rev, cfg);
  const ir = investorRelations(rev, tre, proj, pay, cfg);
  const cap = capTable(carta, cfg);
  const fc = require('./forecast').build({ tre, rev, recv, cfg });
  const actions = actionItems({ rev, tre, proj, acct, pay, tx, ir, sources, cfg, cap, fc });
  return { generatedAt: new Date().toISOString(), company: cfg.company, plan: cfg.plan, unitEconomics: cfg.unitEconomics || [], sources, treasury: tre, revenue: rev, projections: proj, accounting: acct, payroll: pay, tax: tx, ir, capTable: cap, forecast: fc, actions };
}

module.exports = { build };
