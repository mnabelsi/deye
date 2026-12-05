// ECharts helpers. Series with different units are never put on two y-axes of the same
// plot; they get stacked panels that share one time axis, one crosshair and one zoom.
import { cssVar, esc, fmtNumber } from './util.js';

const instances = new Set();

export function themeTokens() {
  return {
    text: cssVar('--text'),
    text2: cssVar('--text-2'),
    text3: cssVar('--text-3'),
    surface: cssVar('--surface'),
    border: cssVar('--border'),
    grid: cssVar('--chart-grid'),
    axis: cssVar('--chart-axis'),
    fill: cssVar('--fill'),
    primary: cssVar('--primary'),
    primarySoft: cssVar('--primary-soft'),
  };
}

// The hover card every chart shares: a white card with a soft shadow, label left, value right.
function tipBox(t) {
  return {
    confine: true,
    backgroundColor: t.surface,
    borderWidth: 0,
    padding: [10, 12],
    textStyle: { color: t.text, fontSize: 13 },
    extraCssText: 'box-shadow: 0 8px 28px rgba(0,0,0,.16), 0 0 0 .5px rgba(0,0,0,.1); border-radius: 12px;',
  };
}
const tipRow = (color, name, value) => `<div class="tip-row"><i style="background:${color}"></i><span>${esc(name)}</span><b>${esc(value)}</b></div>`;

// A quiet zoom slider under a chart: a grey track with a tinted window, no frame.
function sliderStyle(t) {
  return {
    borderColor: 'transparent',
    backgroundColor: t.fill,
    fillerColor: t.primarySoft,
    borderRadius: 6,
    handleSize: '120%',
    handleStyle: { color: t.surface, borderColor: t.axis, borderWidth: 1, shadowBlur: 3, shadowColor: 'rgba(0,0,0,.2)' },
    moveHandleSize: 0,
    dataBackground: { lineStyle: { color: t.axis, width: 1 }, areaStyle: { color: t.grid } },
    selectedDataBackground: { lineStyle: { color: t.primary, width: 1 }, areaStyle: { color: t.primarySoft } },
    textStyle: { color: t.text2, fontSize: 11 },
    brushSelect: false,
  };
}

export function refreshAllCharts() {
  for (const c of instances) c.rerender();
}

function compact(v) {
  const a = Math.abs(v);
  if (a >= 1e6) return `${fmtNumber(v / 1e6, 1)}M`;
  if (a >= 1e3) return `${fmtNumber(v / 1e3, 1)}k`;
  return fmtNumber(v, a < 10 ? 2 : 1);
}

// Break lines where data is missing instead of drawing a straight line across the gap.
export function withGaps(points, minGapMs) {
  if (points.length < 3) return points;
  let typical = Infinity;
  for (let i = 1; i < Math.min(points.length, 50); i++) typical = Math.min(typical, points[i][0] - points[i - 1][0]);
  const limit = Math.max(minGapMs || 0, (Number.isFinite(typical) ? typical : 0) * 4, 20 * 60 * 1000);
  const out = [points[0]];
  for (let i = 1; i < points.length; i++) {
    if (points[i][0] - points[i - 1][0] > limit) out.push([points[i - 1][0] + 1, null]);
    out.push(points[i]);
  }
  return out;
}

function timeLabel(ms, spanMs) {
  const d = new Date(ms);
  if (spanMs > 3 * 86400000) return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
}

/**
 * panels: [{ title, unit, series: [{ id, name, color, data: [[ms, v]], unit }] }]
 * opts:   { type: 'line'|'area'|'step'|'bar', onZoom(startMs, endMs), noSlider, noEndLabels,
 *           bare (no panel titles, tight margins: for charts inside small cards),
 *           xRange [fromMs, toMs] (keep the time axis fixed, e.g. to a whole day) }
 * Zoom with the wheel or by dragging the slider; double-click resets it.
 */
export function createTimeChart(el, opts = {}) {
  const chart = echarts.init(el, null, { renderer: 'canvas' });
  let panels = [];
  let hidden = new Set();
  let zoom = null;
  const state = { opts };

  const ro = new ResizeObserver(() => chart.resize());
  ro.observe(el);

  function build() {
    const t = themeTokens();
    const n = Math.max(panels.length, 1);
    const type = state.opts.type || 'line';
    const bare = Boolean(state.opts.bare);
    const topPad = bare ? 10 : 34;
    const left = bare ? 44 : 52;
    const sliderH = state.opts.noSlider ? 0 : 50;
    const height = el.clientHeight || 380;
    const usable = height - sliderH - 8;
    const ph = usable / n;
    // On narrow screens end labels would squeeze the plot; the legend pills identify series instead.
    const wide = (el.clientWidth || 800) >= 640;
    const allX = panels.map((_, i) => i);
    let spanMs = 0;
    for (const p of panels) for (const s of p.series) if (s.data.length) spanMs = Math.max(spanMs, s.data[s.data.length - 1][0] - s.data[0][0]);

    const grids = [];
    const xAxes = [];
    const yAxes = [];
    const titles = [];
    const series = [];
    const legendNames = [];

    panels.forEach((p, i) => {
      const top = i * ph + topPad;
      grids.push({ left, right: bare ? 12 : 24, top, height: Math.max(ph - topPad - 26, 60), containLabel: false });
      if (!bare) {
        titles.push({
          text: p.title,
          left: 0,
          top: i * ph + 6,
          textStyle: { fontSize: 13, fontWeight: 600, color: t.text2 },
        });
      }
      xAxes.push({
        type: 'time',
        gridIndex: i,
        min: state.opts.xRange ? state.opts.xRange[0] : undefined,
        max: state.opts.xRange ? state.opts.xRange[1] : undefined,
        axisLine: { lineStyle: { color: t.axis } },
        axisTick: { show: false },
        axisLabel: { color: t.text2, fontSize: 11, hideOverlap: true, formatter: (v) => timeLabel(v, spanMs) },
        splitLine: { show: false },
      });
      const isPercent = p.unit === '%';
      yAxes.push({
        type: 'value',
        gridIndex: i,
        scale: !['W', 'kW', 'kWh', 'Wh', 'A'].includes(p.unit),
        max: isPercent ? 100 : undefined,
        min: isPercent ? 0 : undefined,
        splitNumber: ph < 200 ? 3 : 5,
        axisLabel: { color: t.text2, fontSize: 11, formatter: compact },
        axisLine: { show: false },
        splitLine: { lineStyle: { color: t.grid, width: 1, type: 'solid' } },
      });
      const labelEnds = p.series.length <= 4 && type !== 'bar' && !state.opts.noEndLabels && wide;
      // With a few lines, each one drawn later is thinner than the one before, so two readings
      // that run along the same path still both show.
      const taper = p.series.length > 1 && p.series.length <= 5;
      p.series.forEach((s, order) => {
        legendNames.push(s.name);
        const base = {
          id: String(s.id),
          name: s.name,
          xAxisIndex: i,
          yAxisIndex: i,
          data: type === 'bar' ? s.data : withGaps(s.data),
          color: s.color,
          z: s.z || 2,
          emphasis: { focus: 'series' },
          animationDuration: 300,
        };
        if (type === 'bar') {
          series.push({ ...base, type: 'bar', barMaxWidth: 22, barGap: '12%', itemStyle: { borderRadius: [3, 3, 0, 0] } });
        } else {
          series.push({
            ...base,
            type: 'line',
            step: type === 'step' ? 'end' : false,
            showSymbol: false,
            symbol: 'circle',
            symbolSize: 8,
            sampling: 'lttb',
            connectNulls: false,
            lineStyle: { width: s.width || (taper ? 2 + 0.7 * (p.series.length - 1 - order) : 2), cap: 'round', join: 'round' },
            itemStyle: { borderColor: t.surface, borderWidth: 2 },
            areaStyle: type === 'area' ? { opacity: 0.12 } : undefined,
            endLabel: labelEnds
              ? { show: true, formatter: () => s.name, color: t.text2, fontSize: 12, distance: 6, width: 92, overflow: 'truncate' }
              : undefined,
            labelLayout: labelEnds ? { hideOverlap: true } : undefined,
          });
        }
      });
    });

    if (labelEndsAny()) grids.forEach((g) => (g.right = 110));

    const selected = {};
    for (const name of legendNames) selected[name] = !hidden.has(name);

    const option = {
      backgroundColor: 'transparent',
      animation: true,
      textStyle: { fontFamily: getComputedStyle(document.body).fontFamily },
      title: titles,
      grid: grids.length ? grids : [{ left, right: 24, top: 30, bottom: 60 }],
      xAxis: xAxes.length ? xAxes : [{ type: 'time' }],
      yAxis: yAxes.length ? yAxes : [{ type: 'value' }],
      legend: { show: false, data: legendNames, selected },
      axisPointer: { link: [{ xAxisIndex: 'all' }], lineStyle: { color: t.axis, width: 1, type: 'solid' }, label: { show: false } },
      tooltip: {
        ...tipBox(t),
        trigger: 'axis',
        axisPointer: { type: 'line' },
        formatter: (items) => tooltipHtml(items),
      },
      dataZoom: [
        { type: 'inside', xAxisIndex: allX, filterMode: 'none', zoomOnMouseWheel: true, moveOnMouseMove: true },
        ...(state.opts.noSlider
          ? []
          : [
              {
                type: 'slider',
                xAxisIndex: allX,
                filterMode: 'none',
                bottom: 6,
                height: 22,
                left,
                right: 24,
                ...sliderStyle(t),
                labelFormatter: (v) => (v ? new Date(v).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''),
              },
            ]),
      ],
      series,
    };
    if (zoom) {
      option.dataZoom.forEach((dz) => {
        dz.start = zoom.start;
        dz.end = zoom.end;
      });
    }
    return option;

    function labelEndsAny() {
      return type !== 'bar' && !state.opts.noEndLabels && wide && panels.some((p) => p.series.length <= 4 && p.series.length > 0);
    }
  }

  function tooltipHtml(items) {
    if (!items || !items.length) return '';
    const ts = items[0].axisValue;
    const head = `<div class="tip-time">${esc(new Date(ts).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }))}</div>`;
    const unitById = new Map();
    for (const p of panels) for (const s of p.series) unitById.set(String(s.id), s.unit || p.unit || '');
    const rows = items
      .filter((it) => it.value && it.value[1] !== null && it.value[1] !== undefined)
      .map((it) => {
        const unit = unitById.get(it.seriesId) || '';
        return tipRow(it.color, it.seriesName, `${fmtNumber(it.value[1])}${unit ? ` ${unit}` : ''}`);
      })
      .join('');
    return `<div class="tip">${head}${rows || '<div class="tip-time">No reading at this time</div>'}</div>`;
  }

  chart.on('datazoom', () => {
    const o = chart.getOption();
    const dz = o.dataZoom && o.dataZoom[0];
    if (!dz) return;
    zoom = { start: dz.start, end: dz.end };
    if (state.opts.onZoom) state.opts.onZoom(dz.startValue, dz.endValue, zoom);
  });
  chart.getZr().on('dblclick', () => {
    zoom = null;
    chart.dispatchAction({ type: 'dataZoom', start: 0, end: 100 });
  });

  const api = {
    chart,
    setData(newPanels, { keepZoom = false } = {}) {
      panels = newPanels;
      if (!keepZoom) zoom = null;
      chart.setOption(build(), { notMerge: true });
    },
    setRange(range) {
      state.opts.xRange = range;
    },
    setType(type) {
      state.opts.type = type;
      chart.setOption(build(), { notMerge: true });
    },
    setHidden(names) {
      hidden = new Set(names);
      const selected = {};
      for (const p of panels) for (const s of p.series) selected[s.name] = !hidden.has(s.name);
      chart.setOption({ legend: { selected } });
    },
    resetZoom() {
      zoom = null;
      chart.dispatchAction({ type: 'dataZoom', start: 0, end: 100 });
    },
    loading(on) {
      el.style.opacity = on ? '0.55' : '';
    },
    rerender() {
      chart.setOption(build(), { notMerge: true });
    },
    dispose() {
      ro.disconnect();
      instances.delete(api);
      chart.dispose();
    },
  };
  instances.add(api);
  return api;
}

export function createBarChart(el, opts = {}) {
  const chart = echarts.init(el, null, { renderer: 'canvas' });
  const ro = new ResizeObserver(() => chart.resize());
  ro.observe(el);
  let last = null;
  let hidden = new Set();

  function build({ categories, series, unit }) {
    const t = themeTokens();
    const selected = {};
    for (const s of series) selected[s.name] = !hidden.has(s.name);
    return {
      backgroundColor: 'transparent',
      textStyle: { fontFamily: getComputedStyle(document.body).fontFamily },
      grid: { left: 48, right: 12, top: 30, bottom: categories.length > 14 && !opts.noSlider ? 64 : 32 },
      legend: { show: false, data: series.map((s) => s.name), selected },
      tooltip: {
        ...tipBox(t),
        trigger: 'axis',
        axisPointer: { type: 'shadow', shadowStyle: { color: t.fill } },
        formatter: (items) =>
          `<div class="tip"><div class="tip-time">${esc(items[0].axisValue)}</div>${items
            .map((it) => tipRow(it.color, it.seriesName, it.value === null || it.value === undefined ? 'no reading' : `${fmtNumber(it.value, 1)} ${unit}`))
            .join('')}</div>`,
      },
      dataZoom: categories.length > 14 && !opts.noSlider
        ? [
            { type: 'inside' },
            { type: 'slider', height: 20, bottom: 6, left: 48, right: 12, ...sliderStyle(t) },
          ]
        : [{ type: 'inside' }],
      xAxis: {
        type: 'category',
        data: categories,
        axisLine: { lineStyle: { color: t.axis } },
        axisTick: { show: false },
        axisLabel: { color: t.text2, fontSize: 11, hideOverlap: true },
      },
      yAxis: {
        type: 'value',
        name: unit,
        nameTextStyle: { color: t.text2, fontSize: 11, align: 'right' },
        axisLabel: { color: t.text2, fontSize: 11, formatter: compact },
        splitLine: { lineStyle: { color: t.grid } },
      },
      series: series.map((s) => ({
        name: s.name,
        type: 'bar',
        data: s.data,
        color: s.color,
        barMaxWidth: 22,
        barGap: '12%',
        itemStyle: { borderRadius: [3, 3, 0, 0] },
        emphasis: { focus: 'series' },
      })),
    };
  }

  const api = {
    chart,
    setData(data) {
      last = data;
      chart.setOption(build(data), { notMerge: true });
    },
    setHidden(names) {
      hidden = new Set(names);
      if (last) chart.setOption(build(last), { notMerge: true });
    },
    loading(on) {
      el.style.opacity = on ? '0.55' : '';
    },
    rerender() {
      if (last) chart.setOption(build(last), { notMerge: true });
    },
    dispose() {
      ro.disconnect();
      instances.delete(api);
      chart.dispose();
    },
  };
  instances.add(api);
  return api;
}

/**
 * Line chart over a numeric x axis, e.g. coverage (%) by battery size (kWh).
 * data: { x: [..], xUnit, yUnit, series: [{ name, color, data: [..] }], marker: { x, label } }
 */
export function createCurveChart(el) {
  const chart = echarts.init(el, null, { renderer: 'canvas' });
  const ro = new ResizeObserver(() => chart.resize());
  ro.observe(el);
  let last = null;

  function build({ x, xUnit, yUnit, series, marker, yMin }) {
    const t = themeTokens();
    const wide = (el.clientWidth || 800) >= 640;
    return {
      backgroundColor: 'transparent',
      textStyle: { fontFamily: getComputedStyle(document.body).fontFamily },
      grid: { left: 52, right: wide ? 112 : 18, top: 26, bottom: 42 },
      legend: { show: false },
      tooltip: {
        ...tipBox(t),
        trigger: 'axis',
        axisPointer: { type: 'line', lineStyle: { color: t.axis, type: 'solid' } },
        formatter: (items) =>
          `<div class="tip"><div class="tip-time">${esc(fmtNumber(items[0].axisValue))} ${esc(xUnit)} battery</div>${items
            .map((it) => tipRow(it.color, it.seriesName, `${fmtNumber(it.value[1], 1)}${yUnit}`))
            .join('')}</div>`,
      },
      xAxis: {
        type: 'value',
        min: 0,
        max: x[x.length - 1],
        name: xUnit,
        nameLocation: 'middle',
        nameGap: 26,
        nameTextStyle: { color: t.text2, fontSize: 11 },
        axisLine: { lineStyle: { color: t.axis } },
        axisTick: { show: false },
        axisLabel: { color: t.text2, fontSize: 11 },
        splitLine: { show: false },
      },
      yAxis: {
        type: 'value',
        min: yMin,
        max: 100,
        axisLabel: { color: t.text2, fontSize: 11, formatter: (v) => `${v}${yUnit}` },
        splitLine: { lineStyle: { color: t.grid } },
      },
      series: series.map((s, i) => ({
        name: s.name,
        type: 'line',
        data: x.map((xv, k) => [xv, s.data[k]]),
        color: s.color,
        showSymbol: false,
        symbol: 'circle',
        symbolSize: 8,
        lineStyle: { width: 2, cap: 'round', join: 'round' },
        itemStyle: { borderColor: t.surface, borderWidth: 2 },
        emphasis: { focus: 'series' },
        endLabel: wide ? { show: true, formatter: () => s.name, color: t.text2, fontSize: 12, distance: 6, width: 100, overflow: 'truncate' } : undefined,
        labelLayout: { hideOverlap: true },
        markLine:
          i === 0 && marker
            ? {
                silent: true,
                symbol: 'none',
                lineStyle: { color: t.text3, type: 'solid', width: 1 },
                label: { formatter: marker.label, color: t.text2, fontSize: 12, position: 'insideEndTop' },
                data: [{ xAxis: marker.x }],
              }
            : undefined,
      })),
    };
  }

  const api = {
    chart,
    setData(data) {
      last = data;
      chart.setOption(build(data), { notMerge: true });
    },
    rerender() {
      if (last) chart.setOption(build(last), { notMerge: true });
    },
    dispose() {
      ro.disconnect();
      instances.delete(api);
      chart.dispose();
    },
  };
  instances.add(api);
  return api;
}

// Table twin for any time chart: one row per timestamp, one column per series.
export function renderSeriesTable(container, panels, maxRows = 3000) {
  const cols = [];
  for (const p of panels) for (const s of p.series) cols.push(s);
  const times = new Set();
  const maps = cols.map((s) => {
    const m = new Map();
    for (const [t, v] of s.data) {
      if (v === null) continue;
      m.set(t, v);
      times.add(t);
    }
    return m;
  });
  const sorted = [...times].sort((a, b) => b - a);
  const shown = sorted.slice(0, maxRows);
  container.innerHTML = `
    <div class="table-wrap tall">
      <table class="table">
        <thead><tr><th>Time</th>${cols.map((c) => `<th class="num">${esc(c.name)}${c.unit ? ` <span class="faint">(${esc(c.unit)})</span>` : ''}</th>`).join('')}</tr></thead>
        <tbody>${shown
          .map(
            (t) => `<tr><td class="nowrap">${esc(new Date(t).toLocaleString())}</td>${maps
              .map((m) => `<td class="num">${m.has(t) ? esc(fmtNumber(m.get(t))) : '<span class="faint">—</span>'}</td>`)
              .join('')}</tr>`
          )
          .join('')}</tbody>
      </table>
    </div>
    ${sorted.length > maxRows ? `<p class="small faint" style="margin-top:8px">Showing the latest ${maxRows} of ${sorted.length} rows. Use CSV export for everything.</p>` : ''}
    ${!sorted.length ? '<div class="empty">No readings in this range.</div>' : ''}`;
}
