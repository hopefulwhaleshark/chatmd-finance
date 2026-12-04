// Minimal SVG charts with hover tooltips. No external dependencies.
(function () {
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs = {}) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
  const cssVar = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim() || v;

  function niceTicks(min, max, count = 4) {
    if (min === max) { max = min + 1; }
    const span = max - min;
    const step0 = span / count;
    const mag = Math.pow(10, Math.floor(Math.log10(step0)));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) || 10 * mag;
    const lo = Math.floor(min / step) * step;
    const hi = Math.ceil(max / step) * step;
    const ticks = [];
    for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
    return ticks;
  }

  function legendHTML(series) {
    if (series.filter((s) => !s.hideLegend).length < 2) return '';
    return '<div class="legend">' + series.filter((s) => !s.hideLegend).map((s) =>
      `<span><i class="${s.dash ? 'dash' : ''} ${s.band ? 'band' : ''}" style="background:${cssVar(s.color)};color:${cssVar(s.color)}"></i>${s.name}</span>`).join('') + '</div>';
  }

  // series: [{name, color:'--s1', values:[number|null], dash?, band?: {lo:[], hi:[]}}], labels: [string]
  function line(container, { labels, series, format = (v) => v, height = 220, zeroLine = false, markIndex = null }) {
    container.innerHTML = legendHTML(series) + '<div class="chart"><div class="tip"></div></div>';
    const wrap = container.querySelector('.chart');
    const tip = wrap.querySelector('.tip');
    const W = Math.max(320, wrap.clientWidth || 600), H = height, P = { l: 56, r: 12, t: 10, b: 26 };
    const all = series.flatMap((s) => [...s.values, ...(s.band ? [...s.band.lo, ...s.band.hi] : [])]).filter((v) => v != null && isFinite(v));
    let min = Math.min(...all), max = Math.max(...all);
    if (!zeroLine && min > 0) min = 0;
    const ticks = niceTicks(Math.min(min, 0), max);
    const y0 = ticks[0], y1 = ticks[ticks.length - 1];
    const x = (i) => P.l + (i * (W - P.l - P.r)) / Math.max(1, labels.length - 1);
    const y = (v) => P.t + (1 - (v - y0) / (y1 - y0)) * (H - P.t - P.b);
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img' });
    for (const t of ticks) {
      svg.appendChild(el('line', { x1: P.l, x2: W - P.r, y1: y(t), y2: y(t), class: 'gridline', 'stroke-dasharray': t === 0 ? '' : '' , ...(t === 0 ? { stroke: cssVar('--ink-3'), 'stroke-opacity': .5 } : {}) }));
      const tx = el('text', { x: P.l - 8, y: y(t) + 4, 'text-anchor': 'end', class: 'axis' }); tx.textContent = format(t, true); svg.appendChild(tx);
    }
    const every = Math.ceil(labels.length / Math.max(2, Math.floor((W - P.l) / 70)));
    labels.forEach((lb, i) => { if (i % every === 0 || i === labels.length - 1) { const t = el('text', { x: x(i), y: H - 6, 'text-anchor': 'middle', class: 'axis' }); t.textContent = lb; svg.appendChild(t); } });
    if (markIndex != null) svg.appendChild(el('line', { x1: x(markIndex), x2: x(markIndex), y1: P.t, y2: H - P.b, stroke: cssVar('--ink-3'), 'stroke-dasharray': '2 3', 'stroke-width': 1 }));

    for (const s of series) {
      const color = cssVar(s.color);
      if (s.band) {
        let d = '';
        const idx = s.band.lo.map((v, i) => (v != null ? i : null)).filter((i) => i != null);
        idx.forEach((i, k) => { d += `${k ? 'L' : 'M'}${x(i)},${y(s.band.hi[i])}`; });
        [...idx].reverse().forEach((i) => { d += `L${x(i)},${y(s.band.lo[i])}`; });
        svg.appendChild(el('path', { d: d + 'Z', fill: color, 'fill-opacity': .14, stroke: 'none' }));
      }
      let d = '', started = false;
      s.values.forEach((v, i) => { if (v == null) { started = false; return; } d += `${started ? 'L' : 'M'}${x(i)},${y(v)}`; started = true; });
      if (d) svg.appendChild(el('path', { d, fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', ...(s.dash ? { 'stroke-dasharray': '5 4' } : {}) }));
    }
    const cross = el('line', { y1: P.t, y2: H - P.b, stroke: cssVar('--ink-3'), 'stroke-width': 1, visibility: 'hidden' });
    svg.appendChild(cross);
    const dots = series.map((s) => { const c = el('circle', { r: 4.5, fill: cssVar(s.color), stroke: cssVar('--surface'), 'stroke-width': 2, visibility: 'hidden' }); svg.appendChild(c); return c; });
    const hit = el('rect', { x: P.l, y: 0, width: W - P.l - P.r, height: H, fill: 'transparent' });
    svg.appendChild(hit);
    const move = (ev) => {
      const r = svg.getBoundingClientRect();
      const px = ((ev.clientX - r.left) / r.width) * W;
      const i = Math.max(0, Math.min(labels.length - 1, Math.round(((px - P.l) / (W - P.l - P.r)) * (labels.length - 1))));
      cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('visibility', 'visible');
      let rows = '';
      series.forEach((s, k) => {
        const v = s.values[i];
        if (v == null) { dots[k].setAttribute('visibility', 'hidden'); return; }
        dots[k].setAttribute('cx', x(i)); dots[k].setAttribute('cy', y(v)); dots[k].setAttribute('visibility', 'visible');
        rows += `<div class="ln"><span><span class="dot" style="background:${cssVar(s.color)}"></span> ${s.name}</span><span class="num">${format(v)}</span></div>`;
        if (s.band && s.band.lo[i] != null) rows += `<div class="ln muted"><span>range</span><span class="num">${format(s.band.lo[i])} – ${format(s.band.hi[i])}</span></div>`;
      });
      tip.innerHTML = `<b>${labels[i]}</b>${rows}`;
      tip.style.display = 'block';
      const left = (x(i) / W) * r.width;
      tip.style.left = Math.min(r.width - tip.offsetWidth - 4, Math.max(0, left + 12)) + 'px';
      tip.style.top = '8px';
    };
    hit.addEventListener('mousemove', move);
    hit.addEventListener('mouseleave', () => { tip.style.display = 'none'; cross.setAttribute('visibility', 'hidden'); dots.forEach((d) => d.setAttribute('visibility', 'hidden')); });
    wrap.appendChild(svg);
  }

  // Grouped bars. series: [{name, color, values}]
  function bars(container, { labels, series, format = (v) => v, height = 220 }) {
    container.innerHTML = legendHTML(series) + '<div class="chart"><div class="tip"></div></div>';
    const wrap = container.querySelector('.chart');
    const tip = wrap.querySelector('.tip');
    const W = Math.max(320, wrap.clientWidth || 600), H = height, P = { l: 56, r: 8, t: 10, b: 26 };
    const all = series.flatMap((s) => s.values).filter((v) => isFinite(v));
    const ticks = niceTicks(Math.min(0, ...all), Math.max(0, ...all));
    const y0 = ticks[0], y1 = ticks[ticks.length - 1];
    const y = (v) => P.t + (1 - (v - y0) / (y1 - y0)) * (H - P.t - P.b);
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img' });
    for (const t of ticks) {
      svg.appendChild(el('line', { x1: P.l, x2: W - P.r, y1: y(t), y2: y(t), class: 'gridline' }));
      const tx = el('text', { x: P.l - 8, y: y(t) + 4, 'text-anchor': 'end', class: 'axis' }); tx.textContent = format(t, true); svg.appendChild(tx);
    }
    const band = (W - P.l - P.r) / labels.length;
    const gap = 2;
    const bw = Math.min(28, (band * 0.7 - gap * (series.length - 1)) / series.length);
    labels.forEach((lb, i) => {
      const gx = P.l + i * band + (band - (bw * series.length + gap * (series.length - 1))) / 2;
      series.forEach((s, k) => {
        const v = s.values[i]; if (v == null) return;
        const top = y(Math.max(0, v)), bot = y(Math.min(0, v));
        const h = Math.max(1, bot - top), r = Math.min(4, h / 2, bw / 2);
        const bx = gx + k * (bw + gap);
        // rounded only at the data end
        const d = v >= 0
          ? `M${bx},${bot}V${top + r}Q${bx},${top} ${bx + r},${top}H${bx + bw - r}Q${bx + bw},${top} ${bx + bw},${top + r}V${bot}Z`
          : `M${bx},${top}V${bot - r}Q${bx},${bot} ${bx + r},${bot}H${bx + bw - r}Q${bx + bw},${bot} ${bx + bw},${bot - r}V${top}Z`;
        svg.appendChild(el('path', { d, fill: cssVar(s.color) }));
      });
      const every = Math.ceil(labels.length / Math.max(2, Math.floor((W - P.l) / 60)));
      if (i % every === 0 || i === labels.length - 1) { const t = el('text', { x: P.l + i * band + band / 2, y: H - 6, 'text-anchor': 'middle', class: 'axis' }); t.textContent = lb; svg.appendChild(t); }
      const hit = el('rect', { x: P.l + i * band, y: P.t, width: band, height: H - P.t - P.b, fill: 'transparent' });
      hit.addEventListener('mousemove', (ev) => {
        const r = svg.getBoundingClientRect();
        tip.innerHTML = `<b>${lb}</b>` + series.map((s) => `<div class="ln"><span><span class="dot" style="background:${cssVar(s.color)}"></span> ${s.name}</span><span class="num">${format(s.values[i])}</span></div>`).join('');
        tip.style.display = 'block';
        tip.style.left = Math.min(r.width - tip.offsetWidth - 4, ev.clientX - r.left + 12) + 'px';
        tip.style.top = '8px';
        hit.setAttribute('fill', cssVar('--ink')); hit.setAttribute('fill-opacity', '.04');
      });
      hit.addEventListener('mouseleave', () => { tip.style.display = 'none'; hit.setAttribute('fill', 'transparent'); });
      svg.appendChild(hit);
    });
    wrap.appendChild(svg);
  }

  window.Charts = { line, bars };
})();
