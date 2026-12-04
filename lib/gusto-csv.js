// Parses Gusto's "Contractor payments" report export (Reports → Contractor payments → CSV).
// Drop one or more such files into data/ named gusto-contractor-payments*.csv.
const fs = require('fs');
const path = require('path');

function parseLine(line) {
  const out = []; let cur = ''; let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true; else if (c === ',') { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out;
}

function load(dir) {
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^gusto-contractor-payments.*\.csv$/i.test(f)) : [];
  if (!files.length) return null;
  const seen = new Set();
  const payments = [];
  let generatedOn = null;
  for (const f of files) {
    const lines = fs.readFileSync(path.join(dir, f), 'utf8').split(/\r?\n/);
    let header = null;
    for (const line of lines) {
      if (!line.trim()) continue;
      const cells = parseLine(line);
      if (cells[0] === 'Report Generated On') generatedOn = cells[1];
      if (cells[0] === 'Last Name') { header = cells; continue; }
      if (!header || cells[0] === 'Report') continue;
      const row = Object.fromEntries(header.map((h, i) => [h, cells[i] ?? '']));
      if (row['Payment status'] && row['Payment status'] !== 'Completed') continue;
      const name = [row['First Name'], row['Last Name']].filter(Boolean).join(' ').trim();
      const amount = Number(row['USD amount'] || row['Total Amount'] || 0);
      const key = `${name}|${row.Date}|${amount}`;
      if (seen.has(key)) { /* allow legit duplicates on same day only once per file set */ }
      seen.add(key);
      payments.push({ name, date: row.Date, amount, method: row['Payment Method'], department: row.Department === '(None)' ? 'Unassigned' : row.Department, wageType: row['Wage type'] });
    }
  }
  return { payments, generatedOn, files };
}

module.exports = { load };
