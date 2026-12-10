const tapsEl = document.getElementById('taps');
const lastPourEl = document.getElementById('last-pour');

let tapsState = [];
let pouringTapIds = new Set();

function mlToLiters(ml) {
  return (Number(ml) || 0) / 1000;
}

/** Backend stores milliliters; 1 cl = 10 ml. */
function mlToCl(ml) {
  return (Number(ml) || 0) / 10;
}

function formatLiters(ml) {
  return `${mlToLiters(ml).toFixed(2)} L`;
}

function formatPourVolume(ml) {
  const cl = Math.round(mlToCl(ml));
  return `${cl} cl`;
}

function formatSummaryVolume(ml) {
  const valueMl = Number(ml) || 0;
  // Below 1 L → cl; 1 L and above → L
  if (valueMl < 1000) {
    return `${Math.round(mlToCl(valueMl))} cl`;
  }
  return formatLiters(valueMl);
}

function formatAbv(abv) {
  if (abv == null || abv === '') {
    return '';
  }
  const n = Number(abv);
  if (!Number.isFinite(n)) {
    return '';
  }
  const rounded = Math.round(n * 10) / 10;
  return `${Number.isInteger(rounded) ? String(rounded) : String(rounded)}%`;
}

function formatPourTime(iso) {
  if (!iso) {
    return '—';
  }

  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }

  return date.toLocaleString('sv-SE', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function percentRemaining(tap) {
  if (!tap.capacity_ml || tap.capacity_ml <= 0) {
    return 0;
  }
  return Math.max(0, Math.min(100, (tap.remaining_ml / tap.capacity_ml) * 100));
}

/** Shown when the counter hits 0 — there may still be beer in the lines. */
const EMPTY_KEG_LINES = [
  'Meddela närmsta servicetekniker',
  'Nej! Där blir det nej. Där blir det bestämt nej, fatet säger nej.',
  'Servicetekniker till baren, tack',
  'Ring bryggmästaren — vi är på reserv',
];

function emptyKegLine(tap) {
  const key = `${tap.keg_id || 0}:${tap.id}`;
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash + key.charCodeAt(i) * (i + 1)) % EMPTY_KEG_LINES.length;
  }
  return EMPTY_KEG_LINES[hash];
}

function isKegCounterEmpty(tap) {
  return Boolean(tap.keg_id) && Number(tap.remaining_ml) <= 0;
}

function pourHistoryKey(pours) {
  if (!pours || pours.length === 0) {
    return '';
  }
  let key = '';
  for (const pour of pours) {
    key += `${pour.id}:${pour.volume_ml};`;
  }
  return key;
}

function fillPourHistoryList(list, pours) {
  list.innerHTML = '';

  if (!pours || pours.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'pour-history-empty';
    empty.textContent = 'Inga upphällningar ännu';
    list.appendChild(empty);
    return;
  }

  pours.forEach((pour, index) => {
    const row = document.createElement('li');
    row.className = 'pour-row' + (index % 2 === 0 ? ' pour-row--a' : ' pour-row--b');

    const time = document.createElement('time');
    time.dateTime = pour.ended_at || pour.started_at || '';
    time.textContent = formatPourTime(pour.ended_at || pour.started_at);

    const volume = document.createElement('span');
    volume.className = 'pour-volume';
    volume.textContent = formatPourVolume(pour.volume_ml);

    row.appendChild(time);
    row.appendChild(volume);
    list.appendChild(row);
  });
}

/** Approx. pours left = remaining volume / average pour volume of the current keg. */
function formatPoursLeft(tap) {
  const avg = Number(tap.keg_avg_pour_ml) || 0;
  if (!tap.keg_id || avg <= 0) {
    return '';
  }
  const remaining = Math.max(0, Number(tap.remaining_ml) || 0);
  return `~${Math.floor(remaining / avg)} glas kvar`;
}

function daysOnTap(tappedAt) {
  if (!tappedAt) {
    return null;
  }
  const start = new Date(tappedAt);
  if (Number.isNaN(start.getTime())) {
    return null;
  }
  const ms = Date.now() - start.getTime();
  if (ms < 0) {
    return 0;
  }
  return Math.floor(ms / (24 * 60 * 60 * 1000));
}

function formatDaysOnTap(tap) {
  if (!tap.keg_id) {
    return '';
  }
  const days = daysOnTap(tap.keg_tapped_at);
  if (days == null) {
    return '';
  }
  return days === 1 ? '1 dag på kran' : `${days} dagar på kran`;
}

function summaryKey(summary) {
  if (!summary) {
    return '';
  }
  return `${summary.pour_count}:${summary.total_volume_ml}:${summary.avg_volume_ml}`;
}

function fillPourSummary(el, summary) {
  const count = summary && summary.pour_count != null ? Number(summary.pour_count) : 0;
  const total = summary && summary.total_volume_ml != null ? Number(summary.total_volume_ml) : 0;
  const avg = summary && summary.avg_volume_ml != null ? Number(summary.avg_volume_ml) : 0;

  el.querySelector('.pour-summary-count').textContent = String(count);
  el.querySelector('.pour-summary-volume').textContent = formatSummaryVolume(total);
  el.querySelector('.pour-summary-avg').textContent = count > 0 ? formatSummaryVolume(avg) : '—';
}

function createSummaryStat(label, valueClass) {
  const stat = document.createElement('div');
  stat.className = 'pour-summary-stat';

  const value = document.createElement('span');
  value.className = `pour-summary-value ${valueClass}`;

  const caption = document.createElement('span');
  caption.className = 'pour-summary-label';
  caption.textContent = label;

  stat.appendChild(value);
  stat.appendChild(caption);
  return stat;
}

function createTapCard(tap) {
  const card = document.createElement('article');
  card.className = 'tap-card';
  card.dataset.tapId = String(tap.id);
  card.dataset.historyKey = '';
  card.dataset.summaryKey = '';

  const head = document.createElement('div');
  head.className = 'tap-head';

  const topRow = document.createElement('div');
  topRow.className = 'tap-top-row';

  const label = document.createElement('div');
  label.className = 'tap-label';

  const daysOnTapEl = document.createElement('div');
  daysOnTapEl.className = 'beer-days-on-tap';

  topRow.appendChild(label);
  topRow.appendChild(daysOnTapEl);

  const titleRow = document.createElement('div');
  titleRow.className = 'beer-title-row';

  const titleText = document.createElement('div');
  titleText.className = 'beer-title-text';

  const beer = document.createElement('h2');
  beer.className = 'beer-name';

  const beerType = document.createElement('p');
  beerType.className = 'beer-type';

  const abv = document.createElement('div');
  abv.className = 'beer-abv';
  abv.hidden = true;

  titleText.appendChild(beer);
  titleText.appendChild(beerType);
  titleRow.appendChild(titleText);
  titleRow.appendChild(abv);

  head.appendChild(topRow);
  head.appendChild(titleRow);

  const summary = document.createElement('div');
  summary.className = 'pour-summary';
  summary.appendChild(createSummaryStat('Antal upphällningar', 'pour-summary-count'));
  summary.appendChild(createSummaryStat('Volym', 'pour-summary-volume'));
  summary.appendChild(createSummaryStat('Snittvolym', 'pour-summary-avg'));
  const history = document.createElement('div');
  history.className = 'pour-history';

  const historyTitle = document.createElement('div');
  historyTitle.className = 'pour-history-title';
  historyTitle.textContent = 'Senaste upphällningar';

  const historyList = document.createElement('ul');
  historyList.className = 'pour-history-list';

  history.appendChild(historyTitle);
  history.appendChild(historyList);

  const meter = document.createElement('div');
  meter.className = 'meter';

  const bar = document.createElement('div');
  bar.className = 'meter-bar';

  const fill = document.createElement('div');
  fill.className = 'meter-fill';

  const stats = document.createElement('div');
  stats.className = 'meter-stats';

  const left = document.createElement('span');
  left.className = 'meter-left';

  const right = document.createElement('span');
  right.className = 'meter-right';

  bar.appendChild(fill);
  stats.appendChild(left);
  stats.appendChild(right);
  meter.appendChild(bar);
  meter.appendChild(stats);

  const poursLeft = document.createElement('div');
  poursLeft.className = 'meter-pours-left';
  meter.appendChild(poursLeft);

  const overlay = document.createElement('div');
  overlay.className = 'tap-empty-overlay';
  overlay.hidden = true;
  overlay.setAttribute('aria-live', 'polite');

  const overlayLabel = document.createElement('div');
  overlayLabel.className = 'tap-empty-overlay-label';

  const overlayIcon = document.createElement('span');
  overlayIcon.className = 'tap-empty-overlay-icon';
  overlayIcon.setAttribute('aria-hidden', 'true');
  overlayIcon.textContent = '⚠';

  const overlayTitle = document.createElement('strong');
  overlayTitle.className = 'tap-empty-overlay-title';
  overlayTitle.textContent = 'TOMT';

  const overlayMsg = document.createElement('span');
  overlayMsg.className = 'tap-empty-overlay-msg';

  overlayLabel.appendChild(overlayIcon);
  overlayLabel.appendChild(overlayTitle);
  overlayLabel.appendChild(overlayMsg);
  overlay.appendChild(overlayLabel);

  card.appendChild(head);
  card.appendChild(summary);
  card.appendChild(history);
  card.appendChild(meter);
  card.appendChild(overlay);

  return card;
}

function setTextIfChanged(el, value) {
  if (el.textContent !== value) {
    el.textContent = value;
  }
}

function setClassIfChanged(el, value) {
  if (el.className !== value) {
    el.className = value;
  }
}

function updateTapCard(card, tap) {
  const pct = percentRemaining(tap);
  const pouring = pouringTapIds.has(tap.id);
  const low = pct <= 15;
  const empty = isKegCounterEmpty(tap);
  const historyKey = pourHistoryKey(tap.recent_pours);
  const nextSummaryKey = summaryKey(tap.pour_summary_24h);
  const nextClass = 'tap-card' + (pouring ? ' pouring' : '') + (empty ? ' tap-empty' : '');

  setClassIfChanged(card, nextClass);
  setTextIfChanged(card.querySelector('.tap-label'), tap.name);
  setTextIfChanged(card.querySelector('.beer-name'), tap.keg_name || 'Inget fat');

  const beerTypeEl = card.querySelector('.beer-type');
  const beerType = tap.keg_beer_type || '';
  setTextIfChanged(beerTypeEl, beerType);
  if (beerTypeEl.hidden !== !beerType) {
    beerTypeEl.hidden = !beerType;
  }

  const abvEl = card.querySelector('.beer-abv');
  const abvLabel = formatAbv(tap.keg_abv);
  setTextIfChanged(abvEl, abvLabel);
  if (abvEl.hidden !== !abvLabel) {
    abvEl.hidden = !abvLabel;
  }

  if (card.dataset.summaryKey !== nextSummaryKey) {
    fillPourSummary(card.querySelector('.pour-summary'), tap.pour_summary_24h);
    card.dataset.summaryKey = nextSummaryKey;
  }

  setTextIfChanged(card.querySelector('.beer-days-on-tap'), formatDaysOnTap(tap));
  setTextIfChanged(card.querySelector('.meter-pours-left'), formatPoursLeft(tap));

  if (card.dataset.historyKey !== historyKey) {
    fillPourHistoryList(card.querySelector('.pour-history-list'), tap.recent_pours || []);
    card.dataset.historyKey = historyKey;
  }

  const meter = card.querySelector('.meter');
  const overlay = card.querySelector('.tap-empty-overlay');
  const fill = card.querySelector('.meter-fill');

  if (empty) {
    meter.classList.add('meter--empty');
    if (overlay.hidden) {
      overlay.hidden = false;
      setTextIfChanged(overlay.querySelector('.tap-empty-overlay-msg'), emptyKegLine(tap));
    }
    setClassIfChanged(fill, 'meter-fill meter-fill--empty');
    if (fill.style.width !== '100%') {
      fill.style.width = '100%';
    }
    setTextIfChanged(card.querySelector('.meter-left'), formatLiters(0));
    setTextIfChanged(card.querySelector('.meter-right'), '0%');
    return;
  }

  meter.classList.remove('meter--empty');
  if (!overlay.hidden) {
    overlay.hidden = true;
    overlay.querySelector('.tap-empty-overlay-msg').textContent = '';
  }

  const fillClass = 'meter-fill' + (low ? ' low' : '');
  const width = `${pct}%`;
  setClassIfChanged(fill, fillClass);
  if (fill.style.width !== width) {
    fill.style.width = width;
  }

  setTextIfChanged(
    card.querySelector('.meter-left'),
    tap.keg_id ? formatLiters(tap.remaining_ml) : '—',
  );
  setTextIfChanged(card.querySelector('.meter-right'), tap.keg_id ? `${pct.toFixed(0)}%` : '');
}

function renderAll() {
  const seen = new Set();

  for (const tap of tapsState) {
    seen.add(String(tap.id));
    let card = tapsEl.querySelector(`[data-tap-id="${tap.id}"]`);
    if (!card) {
      card = createTapCard(tap);
      tapsEl.appendChild(card);
    }
    updateTapCard(card, tap);
  }

  const cards = tapsEl.querySelectorAll('.tap-card');
  for (const card of cards) {
    if (!seen.has(card.dataset.tapId)) {
      card.remove();
    }
  }
}

function findTap(tapId) {
  for (const tap of tapsState) {
    if (tap.id === tapId) {
      return tap;
    }
  }
  return null;
}

function applyStatus(payload) {
  if (payload && payload.taps) {
    tapsState = payload.taps;
    renderAll();
  }
}

const pendingTapPaintIds = new Set();
let tapPaintFrame = 0;

function paintTapCard(tapId) {
  const tap = findTap(tapId);
  if (!tap) {
    return;
  }
  const card = tapsEl.querySelector(`[data-tap-id="${tap.id}"]`);
  if (card) {
    updateTapCard(card, tap);
  }
}

function flushPendingTapPaints() {
  tapPaintFrame = 0;
  for (const tapId of pendingTapPaintIds) {
    paintTapCard(tapId);
  }
  pendingTapPaintIds.clear();
}

/** Coalesce rapid pour_update pulses to one DOM paint per animation frame (Pi WebKit). */
function scheduleTapPaint(tapId) {
  pendingTapPaintIds.add(tapId);
  if (tapPaintFrame) {
    return;
  }
  tapPaintFrame = requestAnimationFrame(flushPendingTapPaints);
}

function onPourStart(payload) {
  pouringTapIds.add(payload.tapId);
  scheduleTapPaint(payload.tapId);
}

function onPourUpdate(payload) {
  const tap = findTap(payload.tapId);
  if (!tap) {
    return;
  }

  if (payload.remainingMl != null) {
    tap.remaining_ml = payload.remainingMl;
  }
  if (payload.capacityMl != null) {
    tap.capacity_ml = payload.capacityMl;
  }

  pouringTapIds.add(payload.tapId);
  scheduleTapPaint(payload.tapId);
}

function onPourEnd(payload) {
  pouringTapIds.delete(payload.tapId);
  const volume = formatPourVolume(payload.volumeMl);
  lastPourEl.textContent = `Senaste upphällning · Kran ${payload.tapId} · ${volume}`;
}

function handleWsMessage(event) {
  let message;
  try {
    message = JSON.parse(event.data);
  } catch (err) {
    return;
  }

  if (message.event === 'status') {
    applyStatus(message.payload);
    return;
  }

  if (message.event === 'pour_start') {
    onPourStart(message.payload);
    return;
  }

  if (message.event === 'pour_end') {
    onPourEnd(message.payload);
    return;
  }

  if (message.event === 'pour_update') {
    onPourUpdate(message.payload);
    return;
  }

  if (message.event === 'settings' && message.payload) {
    applyTheme(message.payload.ui_theme);
  }
}

function connectWs() {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${protocol}//${location.host}/ws`);
  ws.addEventListener('message', handleWsMessage);
  ws.addEventListener('close', scheduleReconnect);
}

function scheduleReconnect() {
  setTimeout(connectWs, 2000);
}

async function loadSettingsTheme() {
  try {
    const res = await fetch('/api/settings');
    const data = await res.json();
    applyTheme(data.ui_theme);
  } catch (err) {
    applyTheme(DEFAULT_THEME);
  }
}

async function loadInitial() {
  try {
    const res = await fetch('/api/status');
    const data = await res.json();
    applyStatus(data);
  } catch (err) {
    lastPourEl.textContent = 'Kan inte nå servern';
  }
}

loadSettingsTheme();
loadInitial();
connectWs();
