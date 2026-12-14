import test from 'node:test';
import assert from 'node:assert/strict';
import { createSoundController, SANAD_SOUND_CUES, SANAD_SOUND_PREFERENCES } from '../ui-sound-core.mjs';

function createHarness({ visible = true, initial = {}, rejectPlay = false } = {}) {
  const values = new Map(Object.entries(initial));
  const storage = {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); }
  };
  const audios = [];
  const errors = [];
  let time = 1000;
  const controller = createSoundController({
    storage,
    audioFactory(src) {
      const audio = {
        src, preload: '', volume: 1, currentTime: 0, plays: 0, pauses: 0, loads: 0,
        load() { this.loads += 1; },
        pause() { this.pauses += 1; },
        play() {
          this.plays += 1;
          return rejectPlay ? Promise.reject(new Error('play rejected')) : Promise.resolve();
        }
      };
      audios.push(audio);
      return audio;
    },
    isVisible: () => visible,
    now: () => time,
    onError(error, cue) { errors.push({ error, cue }); }
  });
  return {
    controller, storage, audios, errors,
    setTime(value) { time = value; },
    setVisible(value) { visible = value; }
  };
}

test('preloads every short, low-volume cue without creating an audio channel until used', () => {
  const { controller, audios } = createHarness();
  assert.equal(controller.preload(), Object.keys(SANAD_SOUND_CUES).length);
  assert.equal(audios.length, Object.keys(SANAD_SOUND_CUES).length);
  assert.ok(audios.every(audio => audio.loads === 1 && audio.preload === 'auto'));
  assert.ok(Object.values(SANAD_SOUND_CUES).every(cue => cue.volume > 0 && cue.volume <= 0.15));
  assert.ok(audios.every(audio => audio.plays === 0));
});

test('requires a user gesture and a visible app, then plays the requested cue', () => {
  const { controller, audios, setVisible } = createHarness();
  controller.preload();
  assert.equal(controller.play('click'), false, 'autoplay is suppressed before interaction');
  controller.unlock();
  setVisible(false);
  assert.equal(controller.play('click'), false, 'background tabs stay silent');
  setVisible(true);
  assert.equal(controller.play('click'), true);
  assert.equal(controller.activeKey, 'click');
  assert.equal(audios.find(audio => audio.src === SANAD_SOUND_CUES.click.src).plays, 1);
});

test('uses one audio channel and suppresses rapid repeats', () => {
  const { controller, audios, setTime } = createHarness();
  controller.preload();
  controller.unlock();
  assert.equal(controller.play('click'), true);
  const clickAudio = audios.find(audio => audio.src === SANAD_SOUND_CUES.click.src);
  setTime(1010);
  assert.equal(controller.play('click'), false, 'same cue is throttled');
  setTime(1100);
  assert.equal(controller.play('navigate'), true);
  assert.equal(clickAudio.pauses, 1, 'the previous sound is stopped before the next begins');
  assert.equal(controller.activeKey, 'navigate');
});

test('contextual navigation or cart cues can replace the generic click in the same gesture', () => {
  const { controller, audios } = createHarness();
  controller.preload();
  controller.unlock();
  assert.equal(controller.play('click'), true);
  assert.equal(controller.play('navigate'), true);
  assert.equal(controller.activeKey, 'navigate');
  assert.equal(audios.find(audio => audio.src === SANAD_SOUND_CUES.click.src).pauses, 1);
});

test('keeps UI and notification preferences independent and persists both choices', () => {
  const { controller, storage, setTime } = createHarness();
  controller.preload();
  controller.unlock();
  assert.deepEqual(controller.getPreferences(), { ui: true, notifications: true });
  assert.equal(controller.play('click'), true);
  controller.setEnabled('ui', false);
  assert.equal(controller.activeKey, null, 'turning a category off stops its current sound');
  assert.equal(controller.play('click'), false);
  setTime(2100);
  assert.equal(controller.play('newOrder'), true, 'notifications remain enabled');
  controller.setEnabled('notifications', false);
  assert.equal(controller.play('shipmentUpdate'), false);
  assert.equal(storage.getItem(SANAD_SOUND_PREFERENCES.ui), 'false');
  assert.equal(storage.getItem(SANAD_SOUND_PREFERENCES.notifications), 'false');
  setTime(3200);
  controller.setEnabled('ui', true);
  assert.equal(controller.play('success'), true);
  assert.equal(controller.isEnabled('notifications'), false);
});

test('one notification cue per quiet window avoids overlapping/repetitive order and shipment alerts', () => {
  const { controller, setTime } = createHarness();
  controller.preload();
  controller.unlock();
  assert.equal(controller.play('newOrder'), true);
  setTime(1500);
  assert.equal(controller.play('shipmentUpdate'), false);
  setTime(2100);
  assert.equal(controller.play('shipmentUpdate'), true);
});

test('refreshes stored preferences and handles rejected browser playback without leaving an active cue', async () => {
  const { controller, storage, errors, setTime } = createHarness({ rejectPlay: true });
  controller.preload();
  controller.unlock();
  storage.setItem(SANAD_SOUND_PREFERENCES.ui, 'false');
  assert.equal(controller.refreshPreferences().ui, false);
  assert.equal(controller.play('error'), false);
  storage.setItem(SANAD_SOUND_PREFERENCES.ui, 'true');
  controller.refreshPreferences();
  setTime(2000);
  assert.equal(controller.play('error'), true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(controller.activeKey, null);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].cue, 'error');
});
