// Carta cap table import.
// Carta's API is only available to approved partner apps, so we read the export you download from Carta
// (Cap table → Export, e.g. "Cap table summary by stakeholder" or "Stakeholder ledger"), as .xlsx or .csv.
// The parser looks for the stakeholder table on any sheet: a "name" column plus share-count columns per class.
const ExcelJS = require('exceljs');

const norm = (v) => {
  if (v == null) return null;
  if (typeof v === 'object') {
    if (v.result !== undefined) return norm(v.result);
    if (v.richText) return v.richText.map((r) => r.text).join('');
    if (v.text !== undefined) return norm(v.text);
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    return null;
  }
  return v;
};
const toNum = (v) => {
  v = norm(v);
  if (typeof v === 'number') return v;
  if (typeof v !== 'string') return null;
  const s = v.replace(/[$,\s]/g, '');
  if (/^\(?-?\d+(\.\d+)?\)?%?$/.test(s)) {
    const n = Number(s.replace(/[()%]/g, ''));
    return (s.startsWith('(') ? -n : n) / (s.endsWith('%') ? 100 : 1);
  }
  return null;
};

function parseCSV(text) {
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    const out = []; let cur = ''; let q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
      else if (c === '"') q = true; else if (c === ',') { out.push(cur); cur = ''; } else cur += c;
    }
    out.push(cur);
    rows.push(out);
  }
  return [{ name: 'CSV', rows }];
}

async function parseXLSX(buf) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  return wb.worksheets.map((ws) => {
    const rows = [];
    ws.eachRow({ includeEmpty: true }, (row) => { const r = []; row.eachCell({ includeEmpty: true }, (cell, col) => { r[col - 1] = norm(cell.value); }); rows.push(r); });
    return { name: ws.name, rows };
  });
}

const NAME = /stakeholder|holder|shareholder|investor|^name$|security holder/i;
const SKIP = /email|e-mail|\bid\b|address|status|date|certificate|vesting|exercise|price|value|\$|amount|cost|principal|interest|cap\b|discount/i;
const GROUP = /relationship|group|type|category|role/i;
const PCT = /%|percent|ownership/i;
const TOTAL = /fully[\s-]*diluted|^total|total shares|\bfd\b/i;
const POOL = /option pool|available for (grant|issuance)|unallocated|unissued|reserved|pool available|plan available/i;

const NAME_BAD = /e-?mail|\bid\b|group|type|address|relationship|role|category|status/i;
const NAME_BEST = /^(stakeholder|shareholder|holder|security holder|investor)?\s*name$|^stakeholder$|^shareholder$|^holder$/i;
const CONV = /safe|convertible|\bnote\b|principal|investment amount|purchase amount/i;

function extractTable(sheet) {
  const { rows } = sheet;
  for (let h = 0; h < Math.min(rows.length, 40); h++) {
    let header = (rows[h] || []).map((x) => (x == null ? '' : String(x).trim()));
    const nameCands = header.map((x, i) => ({ x, i })).filter((c) => NAME.test(c.x) && !NAME_BAD.test(c.x));
    const nameCol = (nameCands.find((c) => NAME_BEST.test(c.x)) || nameCands[0])?.i ?? -1;
    if (nameCol < 0) continue;
    // Two-row headers (class name merged across "Shares" / "% FD" sub-columns): prefix with the row above
    const nonEmpty = header.filter((x, i) => x && i !== nameCol);
    if (h > 0 && new Set(nonEmpty).size < nonEmpty.length) {
      const above = rows[h - 1] || []; let carry = '';
      header = header.map((x, i) => { const a = above[i] == null ? '' : String(above[i]).trim(); if (a) carry = a; return i === nameCol || !x ? x : `${carry} ${x}`.trim(); });
    }
    const cols = header.map((label, i) => ({ i, label })).filter((c) => c.i !== nameCol && c.label);
    const groupCol = cols.find((c) => GROUP.test(c.label) && !PCT.test(c.label) && !CONV.test(c.label))?.i ?? -1;
    const pctCols = cols.filter((c) => PCT.test(c.label));
    const fdPctCol = (pctCols.find((c) => /fully|diluted|fd/i.test(c.label)) || pctCols[0])?.i ?? -1;
    const totalCols = cols.filter((c) => TOTAL.test(c.label) && !PCT.test(c.label));
    const totalCol = (totalCols.find((c) => /fully|diluted/i.test(c.label)) || totalCols[0])?.i ?? -1;
    const convCols = cols.filter((c) => CONV.test(c.label) && !PCT.test(c.label) && !/shares/i.test(c.label));
    const classCols = cols.filter((c) => c.i !== groupCol && !PCT.test(c.label) && !TOTAL.test(c.label) && !SKIP.test(c.label) && !convCols.includes(c));

    const holders = []; let totalRow = null; const pool = []; const skipped = [];
    for (let r = h + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const name = row[nameCol] == null ? '' : String(row[nameCol]).trim();
      if (!name) continue;
      if (NAME.test(name) && !row.some((v, i) => i !== nameCol && toNum(v))) continue; // repeated header row
      const holdings = {};
      for (const c of classCols) { const n = toNum(row[c.i]); if (n != null && Math.abs(n) >= 1) holdings[c.label] = (holdings[c.label] || 0) + n; }
      const convertible = convCols.reduce((s, c) => s + (toNum(row[c.i]) || 0), 0);
      const total = totalCol >= 0 ? toNum(row[totalCol]) : null;
      const sumH = Object.values(holdings).reduce((s, x) => s + x, 0);
      const shares = total || sumH;
      if (/^(grand )?total|^sub-?total/i.test(name)) { if (/^(grand )?total/i.test(name) && (!totalRow || shares > totalRow.shares)) totalRow = { shares, holdings }; skipped.push({ row: r + 1, name, reason: 'total row' }); continue; }
      if (!shares && !convertible) { skipped.push({ row: r + 1, name, reason: 'no share counts on this row' }); continue; }
      const rec = { name, group: groupCol >= 0 && row[groupCol] ? String(row[groupCol]) : null, holdings, shares: shares || 0, pctGiven: fdPctCol >= 0 ? toNum(row[fdPctCol]) : null };
      if (convertible) rec.convertible = convertible;
      if (POOL.test(name)) pool.push(rec); else holders.push(rec);
    }
    if (holders.length >= 2 && (classCols.length || totalCol >= 0)) {
      return { sheet: sheet.name, headerRow: h + 1, nameColumn: header[nameCol], classes: classCols.map((c) => c.label), holders, pool, totalRow, skipped, hasGivenPct: fdPctCol >= 0 };
    }
  }
  return null;
}

async function parse(buf, filename = '') {
  const isZip = buf[0] === 0x50 && buf[1] === 0x4b;
  const sheets = isZip ? await parseXLSX(buf) : parseCSV(buf.toString('utf8'));
  const candidates = sheets.map(extractTable).filter(Boolean).sort((a, b) => b.holders.length - a.holders.length);
  if (!candidates.length) throw new Error('Could not find a stakeholder table (a "Stakeholder"/"Name" column with share counts) in this file. Try Carta → Cap table → Export → "Cap table summary by stakeholder".');
  const t = candidates[0];
  const poolShares = t.pool.reduce((s, p) => s + p.shares, 0);
  const holderShares = t.holders.reduce((s, x) => s + x.shares, 0);
  const fd = t.totalRow?.shares && t.totalRow.shares >= holderShares ? t.totalRow.shares : holderShares + poolShares;
  const classes = {};
  for (const x of [...t.holders, ...t.pool]) for (const [k, v] of Object.entries(x.holdings)) classes[k] = (classes[k] || 0) + v;
  return {
    importedAt: new Date().toISOString(), file: filename, sheet: t.sheet,
    fullyDilutedShares: fd, poolAvailable: poolShares,
    stakeholders: t.holders.map((x) => ({ ...x, pct: x.shares / fd })).sort((a, b) => b.shares - a.shares || (b.convertible || 0) - (a.convertible || 0)),
    headerRow: t.headerRow, nameColumn: t.nameColumn, skipped: t.skipped,
    otherSheets: candidates.slice(1).map((c) => ({ sheet: c.sheet, holders: c.holders.length })),
    pool: t.pool.map((x) => ({ ...x, pct: x.shares / fd })),
    classes: Object.entries(classes).map(([name, shares]) => ({ name, shares, pct: shares / fd })).sort((a, b) => b.shares - a.shares),
  };
}

module.exports = { parse };
