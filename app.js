import { PetEngine } from './pet-engine.js';

const $ = (selector) => document.querySelector(selector);
const storageKey = 'dogmaomao.preferences.v1';
let preferences = {};
try { preferences = JSON.parse(localStorage.getItem(storageKey) || '{}') || {}; } catch {}
const systemMotion = matchMedia('(prefers-reduced-motion: reduce)');
const touchOnly = matchMedia('(hover: none)').matches;
let paused = false;
let ready = false;
let pet;
let bubbleTimer;
let currentLabel = '毛毛马上就来…';
const size = ['small', 'medium', 'large'].includes(preferences.size) ? preferences.size : 'medium';
const savePreferences = () => { try { localStorage.setItem(storageKey, JSON.stringify(preferences)); } catch {} };

function applyTheme(theme) {
  const night = theme === 'night';
  document.body.dataset.theme = night ? 'night' : 'day';
  $('#theme-toggle').setAttribute('aria-label', night ? '切换到白天' : '切换到夜晚');
  $('#theme-toggle use').setAttribute('href', night ? '#i-sun' : '#i-moon');
  $('meta[name="theme-color"]').content = night ? '#1e292c' : '#edf4ef';
}
applyTheme(preferences.theme);
$('#theme-toggle').addEventListener('click', () => {
  preferences.theme = document.body.dataset.theme === 'night' ? 'day' : 'night';
  applyTheme(preferences.theme);
  savePreferences();
});

function say(text) {
  if (!text) return;
  clearTimeout(bubbleTimer);
  $('#bubble').textContent = text;
  $('#bubble').classList.add('visible');
  bubbleTimer = setTimeout(() => $('#bubble').classList.remove('visible'), 2800);
}
function setPaused(value) {
  paused = value;
  pet?.setPaused(value);
  $('#pause-toggle').setAttribute('aria-pressed', String(value));
  $('#pause-toggle use').setAttribute('href', value ? '#i-play' : '#i-pause');
  $('#pause-toggle span').textContent = value ? '继续' : '暂停';
  $('#state-label').textContent = value ? '暂停一下，毛毛还在' : currentLabel;
}
$('#pause-toggle').disabled = true;
$('#pause-toggle').addEventListener('click', () => setPaused(!paused));

function closeMore() {
  $('#more-actions').hidden = true;
  $('#more-toggle').setAttribute('aria-expanded', 'false');
}
$('#more-toggle').addEventListener('click', () => {
  const opening = $('#more-actions').hidden;
  $('#more-actions').hidden = !opening;
  $('#more-toggle').setAttribute('aria-expanded', String(opening));
});
document.addEventListener('click', (event) => { if (!event.target.closest('.more-wrap')) closeMore(); });
document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeMore(); });
function doAction(action) {
  if (!ready) return;
  if (paused) setPaused(false);
  if (action !== 'auto' && $('#follow-toggle').checked) {
    $('#follow-toggle').checked = false;
    pet.setFollow(false);
  }
  pet.action(action);
  closeMore();
}
document.querySelectorAll('[data-action]').forEach((button) => button.addEventListener('click', () => doAction(button.dataset.action)));
$('#pet-canvas').addEventListener('keydown', (event) => {
  if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); doAction('pet'); }
});
const dialog = $('#settings-dialog');
$('#settings-open').addEventListener('click', () => { closeMore(); dialog.showModal(); });
$('#settings-close').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', (event) => {
  if (event.target === dialog) {
    const r = dialog.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close();
  }
});
$(`input[name="pet-size"][value="${size}"]`).checked = true;
document.querySelectorAll('input[name="pet-size"]').forEach((input) => input.addEventListener('change', () => {
  preferences.size = input.value;
  pet?.setSize(input.value);
  savePreferences();
}));
$('#follow-toggle').disabled = touchOnly;
if (touchOnly) $('#follow-toggle').closest('label').querySelector('small').textContent = '触屏设备上可直接拖动毛毛';
$('#follow-toggle').addEventListener('change', (event) => {
  if (paused) setPaused(false);
  pet?.setFollow(event.target.checked);
});
$('#motion-toggle').checked = typeof preferences.reducedMotion === 'boolean' ? preferences.reducedMotion : systemMotion.matches;
$('#motion-toggle').addEventListener('change', (event) => {
  preferences.reducedMotion = event.target.checked;
  pet?.setReducedMotion(event.target.checked);
  savePreferences();
});
systemMotion.addEventListener('change', (event) => {
  if (typeof preferences.reducedMotion !== 'boolean') {
    $('#motion-toggle').checked = event.matches;
    pet?.setReducedMotion(event.matches);
  }
});

async function initialize() {
  ready = false;
  pet?.destroy();
  $('#loading').hidden = false;
  $('#loading p').textContent = '毛毛正在跑过来…';
  $('#retry').hidden = true;
  pet = new PetEngine($('#pet-canvas'), {
    onState(info) {
      currentLabel = info.label;
      $('#follow-toggle').checked = info.mode === 'follow';
      if (!paused) $('#state-label').textContent = currentLabel;
      document.querySelector('[data-action="auto"]').setAttribute('aria-pressed', String(info.mode === 'auto'));
    },
    onInteraction(info) { say(info.label); },
    onError() { $('#state-label').textContent = '图片暂时没有加载好'; },
  });
  pet.setSize($('input[name="pet-size"]:checked').value);
  pet.setReducedMotion($('#motion-toggle').checked);
  try {
    await pet.load();
    ready = true;
    document.querySelectorAll('[data-action], #more-toggle, #pause-toggle').forEach(button => { button.disabled = false; });
    $('#loading').hidden = true;
    say('汪！毛毛来陪你啦。');
  } catch (error) {
    $('#loading p').textContent = '毛毛迷路了一小会，请检查网络后重试。';
    $('#retry').hidden = false;
    console.error('Unable to load Maomao assets:', error);
  }
}
$('#retry').addEventListener('click', initialize);
window.addEventListener('pagehide', () => pet?.setPaused(true));
window.addEventListener('pageshow', (event) => { if (event.persisted) pet?.setPaused(paused); });
initialize();
