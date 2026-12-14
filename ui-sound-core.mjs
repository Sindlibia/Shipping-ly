export const SANAD_SOUND_PREFERENCES = Object.freeze({
  ui: 'sanad_sound_ui_enabled',
  notifications: 'sanad_sound_notifications_enabled'
});

export const SANAD_SOUND_CUES = Object.freeze({
  click: { src: './assets/sounds/click.wav', category: 'ui', volume: 0.055, cooldownMs: 65 },
  navigate: { src: './assets/sounds/navigate.wav', category: 'ui', volume: 0.07, cooldownMs: 100 },
  cart: { src: './assets/sounds/cart.mp3', category: 'ui', volume: 0.11, cooldownMs: 220 },
  success: { src: './assets/sounds/success.mp3', category: 'ui', volume: 0.105, cooldownMs: 450 },
  error: { src: './assets/sounds/error.mp3', category: 'ui', volume: 0.085, cooldownMs: 500 },
  toggleOn: { src: './assets/sounds/toggle-on.mp3', category: 'ui', volume: 0.075, cooldownMs: 160 },
  toggleOff: { src: './assets/sounds/toggle-off.mp3', category: 'ui', volume: 0.075, cooldownMs: 160 },
  notification: { src: './assets/sounds/notification.mp3', category: 'notifications', volume: 0.12, cooldownMs: 1100 },
  newOrder: { src: './assets/sounds/new-order.mp3', category: 'notifications', volume: 0.14, cooldownMs: 1100 },
  shipmentUpdate: { src: './assets/sounds/shipment-update.mp3', category: 'notifications', volume: 0.13, cooldownMs: 1100 }
});

const VALID_CATEGORIES = new Set(['ui', 'notifications']);
const CATEGORY_COOLDOWN_MS = Object.freeze({ ui: 0, notifications: 950 });

function browserStorage() {
  try { return globalThis.localStorage || null; } catch (_) { return null; }
}

function defaultAudioFactory(src) {
  if (typeof globalThis.Audio !== 'function') return null;
  return new globalThis.Audio(src);
}

/**
 * Create the single-channel SANAD sound controller.
 * Audio remains silent until a real user gesture calls unlock().
 */
export function createSoundController({
  storage = browserStorage(),
  audioFactory = defaultAudioFactory,
  isVisible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden',
  now = () => Date.now(),
  onError = () => {}
} = {}) {
  let preferences = readPreferences();
  let unlocked = false;
  let activeAudio = null;
  let activeKey = null;
  let activeCategory = null;
  let lastCategoryAt = { ui: -Infinity, notifications: -Infinity };
  const lastCueAt = new Map();
  const audioByKey = new Map();

  function readPreferences() {
    const result = {};
    for (const category of VALID_CATEGORIES) {
      let stored;
      try { stored = storage?.getItem(SANAD_SOUND_PREFERENCES[category]); } catch (_) { stored = null; }
      result[category] = stored !== 'false';
    }
    return result;
  }

  function stopActive() {
    if (!activeAudio) return;
    const audio = activeAudio;
    activeAudio = null;
    activeKey = null;
    activeCategory = null;
    try {
      audio.pause?.();
      audio.currentTime = 0;
    } catch (_) { /* Stopping an already-ended or detached media element is harmless. */ }
  }

  function getAudio(key) {
    if (!Object.hasOwn(SANAD_SOUND_CUES, key)) return null;
    if (audioByKey.has(key)) return audioByKey.get(key);
    let audio = null;
    try {
      audio = audioFactory(SANAD_SOUND_CUES[key].src);
      if (audio) {
        audio.preload = 'auto';
        audio.volume = SANAD_SOUND_CUES[key].volume;
        if ('playsInline' in audio) audio.playsInline = true;
      }
    } catch (error) {
      onError(error, key);
    }
    audioByKey.set(key, audio);
    return audio;
  }

  function preload(keys = Object.keys(SANAD_SOUND_CUES)) {
    for (const key of keys) {
      const audio = getAudio(key);
      try { audio?.load?.(); } catch (error) { onError(error, key); }
    }
    return audioByKey.size;
  }

  function setEnabled(category, enabled) {
    if (!VALID_CATEGORIES.has(category)) return false;
    preferences[category] = Boolean(enabled);
    try { storage?.setItem(SANAD_SOUND_PREFERENCES[category], String(preferences[category])); } catch (_) { /* In-memory preference still applies. */ }
    if (!preferences[category] && activeCategory === category) stopActive();
    return preferences[category];
  }

  function refreshPreferences() {
    const previous = preferences;
    preferences = readPreferences();
    if (activeCategory && previous[activeCategory] && !preferences[activeCategory]) stopActive();
    return getPreferences();
  }

  function play(key) {
    const cue = SANAD_SOUND_CUES[key];
    if (!cue || !unlocked || !preferences[cue.category] || !isVisible()) return false;

    const time = Number(now());
    const previousCueTime = lastCueAt.get(key) ?? -Infinity;
    if (time - previousCueTime < cue.cooldownMs) return false;
    if (time - lastCategoryAt[cue.category] < CATEGORY_COOLDOWN_MS[cue.category]) return false;

    const audio = getAudio(key);
    if (!audio) return false;
    stopActive();
    try {
      audio.currentTime = 0;
      audio.volume = cue.volume;
      activeAudio = audio;
      activeKey = key;
      activeCategory = cue.category;
      lastCueAt.set(key, time);
      lastCategoryAt[cue.category] = time;
      const playback = audio.play?.();
      if (playback && typeof playback.catch === 'function') {
        playback.catch(error => {
          if (activeAudio === audio) stopActive();
          onError(error, key);
        });
      }
      return true;
    } catch (error) {
      if (activeAudio === audio) stopActive();
      onError(error, key);
      return false;
    }
  }

  function getPreferences() {
    return { ui: preferences.ui, notifications: preferences.notifications };
  }

  return Object.freeze({
    unlock() { unlocked = true; return true; },
    preload,
    play,
    stop: stopActive,
    setEnabled,
    isEnabled(category) { return VALID_CATEGORIES.has(category) && preferences[category]; },
    getPreferences,
    refreshPreferences,
    get activeKey() { return activeKey; },
    get isUnlocked() { return unlocked; },
    get preloadedCount() { return audioByKey.size; }
  });
}
