import { FilesetResolver, PoseLandmarker } from './vendor/mediapipe/vision_bundle.mjs';
import { GOOD, LEVELS, beatMap, buildChart, judge, planRaids, squatDetector, swingDetector } from './logic.js';

// MediaPipe Tasks Vision 1.0.1 and its lite pose model, shipped with the game so webcam mode needs no CDN
const WASM = new URL('vendor/mediapipe/wasm', location.href).href;
const MODEL = new URL('vendor/mediapipe/pose_landmarker_lite.task', location.href).href;

//TODOS:
//Make UI more opaque, more specifcally the swing and squat icons
//Fix the ger,ovoo and emeel so that they are not just floating around//

// GROUND puts the horses' hooves level with the bottom of the gers' doors
const W = 1600, H = 900, FIELD = 735, GROUND = 805;
const SLOW = 0.5, TOP_COMBO = 40;
let maxHp = 6; // set by the difficulty picked in the menu
const HURT = 0.7, SLASH = 0.26, HITSTOP = 0.09;
// A canvas filter that paints a sprite solid white, keeping its outline.
const WHITE = 'brightness(0) invert(1)';
const HIT_X = 150, NOTE_Y = 800, PX = 420;
const FLIGHT = { arrow: 1.0, shield: 0.8 };
const RIDER = [380, GROUND], IMPACT = [600, GROUND - 225];
// each horseman rides in at RIDE px/s to reach sword range on his strike, then tries to charge past at DASH
const ENEMY_SCALE = 1.05, MELEE_X = 720, RIDE = 210, DASH = 700, OFFSCREEN = W + 260;
const SWING_COOLDOWN = 0.35, SQUAT_COOLDOWN = 1.5, CAM_LAG = 0.3;
// cells of Rider_PA_Sheet and Khan_PA_Sheet (tools/pixel_sheets.py)
const CELL = { slash: [9, 10, 11, 12, 13, 14], hurt: [16, 17], fallen: 18 }, RIDER_SCALE = 1.2;
// [sheet, cell w, cell h, gallop cells]; the Change Skin button swaps to the Khan.
// Both gallop on frames 1-3; frames 4-5 swing the sword arm too much for riding.
const SKINS = { rider: ['Rider_PA_Sheet', 370, 320, [0, 1, 2]], khan: ['Khan_PA_Sheet', 370, 325, [0, 1, 2]] };
let skin = SKINS.rider;
const GOLD = '#e8c27a', RED = '#ff6b4a', BLUE = '#9fd3ff', PALE = '#cdb88f';

const $ = s => document.querySelector(s);
const ctx = $('canvas').getContext('2d');
const say = msg => ($('#status').textContent = msg);

// [file, crop x, y, w, h, k]: k scales the pixel art up to the size the painted art was drawn at.
const S = {
  spear: ['Spears', 9, 124, 335, 28, 2.83],
  spearBroken: ['Spears', 9, 71, 335, 53, 2.83],
  shield: ['Shield 1', 8, 34, 102, 99, 3.45],
  shieldCracked: ['Shield 2', 8, 27, 128, 126, 2.75],
  shieldShards: ['Shield Broken', 12, 27, 132, 126, 2.67],
  spark: ['Spark', 16, 10, 153, 153, 1.98],
  trail: ['Sword_Trail', 15, 38, 479, 288],
  squatIcon: ['Squat', 25, 39, 1161, 1215, 0.266],
  wrath: ['Khans_Wrath', 0, 19, 1234, 1235, 0.314],
  legend: ['Star', 0, 0, 1311, 1199, 0.279],
  noteStrike: ['Rhythm_note_type_1', 66, 53, 232, 232],
  flare: ['Rhythm_note_type_1', 66, 325, 231, 251],
  noteShield: ['Shield 1', 8, 34, 102, 99],
  noteArrow: ['Throwing knife', 5, 11, 110, 50],
  noteArrowWrath: ['Throwing knife 2', 16, 6, 79, 58],
  starEmpty: ['Stars', 16, 6, 78, 76, 1.78],
  starGold: ['Stars', 184, 88, 78, 76, 1.78],
  starBlue: ['Stars', 266, 88, 78, 76, 1.78],
  // blood streaks fly towards their heavy end
  bloodRight: ['Blood_3', 561, 17, 209, 71],
  bloodRightLow: ['Blood_3', 269, 123, 116, 89],
  bloodLeft: ['Blood_3', 530, 132, 178, 71],
  bloodLeftLow: ['Blood_3', 924, 8, 107, 93],
  bloodPool: ['Blood_2', 739, 100, 94, 36],
  bloodDrop: ['Blood_3', 74, 38, 23, 28],
  bloodSplat: ['Blood_2', 864, 86, 76, 55],
};
// Enemy_PA_Sheet cells (tools/pixel_sheets.py), anchored at their bottom-centre.
const enemyCell = k => ['Enemy_PA_Sheet', k * 386, 0, 386, 323];
const E = {
  ride: [0, 1, 2, 3].map(enemyCell),
  hit: [9, 10].map(enemyCell),
  falling: enemyCell(11),
  dead: enemyCell(12),
  // sword at side, raised, overhead, the slash, the follow-through
  attack: [4, 5, 6, 7, 8].map(enemyCell),
};
// [x, y, w, h] of each digit in Number.png
const DIGITS = [[19, 15, 58, 63], [83, 15, 40, 63], [127, 15, 54, 63], [185, 15, 54, 63], [247, 15, 54, 63], [309, 15, 58, 63],
  [167, 90, 59, 68], [226, 90, 57, 68], [300, 90, 58, 68], [366, 90, 59, 68]];

const FOLDERS = {
  Ground: ['Dirt', 'Tileable Groves'],
  UI: ['Squat', 'Khans_Wrath', 'Star', 'Heart_Full', 'Heart_Empty'],
  effects: ['Sword_Trail'],
  projectiles: ['Rhythm_note_type_1'],
  pixel: ['Background_Day.jpg', 'Background_Night.jpg', 'Rider_PA_Sheet', 'Khan_PA_Sheet', 'Enemy_PA_Sheet', 'Ger', 'Emeel', 'Ovoo', 'Number', 'Spears', 'Shield 1', 'Shield 2', 'Shield Broken', 'Spark', 'Stars',
    'Throwing knife', 'Throwing knife 2', 'Blood_2', 'Blood_3'],
};
const folderOf = Object.fromEntries(Object.entries(FOLDERS).flatMap(([dir, names]) => names.map(n => [n, dir])));
const assetPath = name => `assets/${folderOf[name] ? `${folderOf[name]}/` : ''}${name}${/\.\w+$/.test(name) ? '' : '.png'}`;
const IMG = {};
const files = new Set([...Object.values(S), ...Object.values(E).flatMap(v => (Array.isArray(v[0]) ? v : [v]))].map(s => s[0]).concat('Rider_PA_Sheet', 'Khan_PA_Sheet', 'Background_Day.jpg', 'Background_Night.jpg', 'Dirt', 'Tileable Groves', 'Ger', 'Emeel', 'Ovoo', 'Number', 'Heart_Full', 'Heart_Empty'));
const ac = new AudioContext();
// Sound effects in assets/sfx and the volume each plays at.
const CLIPS = { sword: 0.8, sword1: 0.8, sword2: 0.8, horsegalloping: 0.5, slash: 0.6, rock: 0.7, flesh: 1.5, gore: 0.6, ough: 0.7, grunt: 2.5, pain: 0.8, hurt: 0.9, splatter: 1, scream: 0.8, scream2: 0.8, scream3: 0.8, scream4: 0.8 };
const SFX = {};
// Several clips open with silence; start each at its first sound so hits land on the beat.
const onset = b => Math.max(0, b.getChannelData(0).findIndex(v => Math.abs(v) > 0.02) / b.sampleRate - 0.01);
try {
  await Promise.all([...files].map(name => new Promise((ok, fail) => {
    IMG[name] = Object.assign(new Image(), { onload: ok, onerror: () => fail(new Error(`Missing ${assetPath(name)}`)), src: assetPath(name) });
  })));
  await Promise.all(Object.keys(CLIPS).map(name => fetch(`assets/sfx/${name}.mp3`)
    .then(r => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`Missing assets/sfx/${name}.mp3`))))
    .then(data => ac.decodeAudioData(data))
    .then(buffer => (SFX[name] = { buffer, skip: onset(buffer) }))));
} catch (e) {
  say(e.message);
  throw e;
}
// Each level's background: the painting, the light the camp props are graded into, and a tint for the road.
const SCENES = {
  steppe: { image: 'Background_Day.jpg', haze: [200, 222, 236], sun: [1, 1, 1], mist: 0 },
  night: { image: 'Background_Night.jpg', haze: [26, 34, 80], sun: [0.3, 0.36, 0.66], mist: 0.3, road: '#46569a' },
};
let scene = 'steppe';

function strip(name, tint, overlap = 80, trim = 6) {
  const img = IMG[name], w = img.width - trim * 2, h = img.height - trim * 2;
  const tile = new OffscreenCanvas(w - overlap, h), fade = new OffscreenCanvas(overlap, h);
  const g = tile.getContext('2d'), f = fade.getContext('2d'), ramp = f.createLinearGradient(0, 0, overlap, 0);
  g.drawImage(img, trim, trim, w, h, 0, 0, w, h);
  f.drawImage(img, trim + w - overlap, trim, overlap, h, 0, 0, overlap, h);
  ramp.addColorStop(0, '#000');
  ramp.addColorStop(1, 'transparent');
  f.globalCompositeOperation = 'destination-in';
  f.fillStyle = ramp;
  f.fillRect(0, 0, overlap, h);
  g.drawImage(fade, 0, 0);
  if (tint) {
    g.globalCompositeOperation = 'multiply';
    g.fillStyle = tint;
    g.fillRect(0, 0, w, h);
  }
  return ctx.createPattern(tile, 'repeat-x');
}
const ROADS = Object.fromEntries(Object.entries(SCENES).map(([k, look]) => [k, strip('Tileable Groves', look.road)]));
const DIRT = ctx.createPattern(IMG.Dirt, 'repeat');

const master = ac.createGain(), muffle = ac.createBiquadFilter(), musicGain = ac.createGain();
master.gain.value = 0.5;
muffle.frequency.value = 20000;
muffle.connect(master).connect(ac.destination);
musicGain.connect(muffle);
let music = null, gallop = null, heard = 0;

function audioClock() {
  const { contextTime, performanceTime } = ac.getOutputTimestamp();
  return performanceTime ? Math.min(ac.currentTime, contextTime + (performance.now() - performanceTime) / 1000) : ac.currentTime;
}

const songTime = () => game.t + Math.max(0, audioClock() - heard) * game.slow;

// The level being played: its song, the song's loudness outline for the HUD, and its beat map.
let level = LEVELS.wolf, song = null, peaks = [], beat = beatMap(level);
const songs = {};
const outline = buffer => Array.from({ length: 80 }, (_, i) => {
  const d = buffer.getChannelData(0), from = Math.floor((i * d.length) / 80), to = Math.floor(((i + 1) * d.length) / 80);
  let sum = 0;
  for (let j = from; j < to; j += 97) sum += Math.abs(d[j]);
  return sum / Math.ceil((to - from) / 97);
}).map((p, _, all) => p / Math.max(...all));

// The tutorial's music: a kick and a snare on alternating beats, hats on the eighths and a low drone.
function drumLoop({ bpm, downbeat, chart, firstBar }) {
  const sr = ac.sampleRate, len = 60 / bpm, seconds = downbeat + (firstBar + chart.length + 1) * 4 * len;
  const buffer = ac.createBuffer(1, Math.ceil(seconds * sr), sr), d = buffer.getChannelData(0);
  const hit = (at, dur, f) => {
    for (let i = 0, o = Math.round(at * sr); i < dur * sr && o + i < d.length; i++) d[o + i] += f(i / sr);
  };
  let noise = 0;
  for (let b = 0; downbeat + b * len < seconds - len; b++) {
    const t = downbeat + b * len;
    if (b % 2 === 0) hit(t, 0.35, x => 0.9 * Math.sin(2 * Math.PI * (45 * x + 60 * (1 - Math.exp(-x * 25)))) * Math.exp(-x * 9));
    else hit(t, 0.2, x => 0.35 * (Math.random() * 2 - 1) * Math.exp(-x * 18));
    for (const h of [0, 0.5]) hit(t + h * len, 0.05, () => 0.12 * ((noise = Math.random() * 2 - 1) - noise * 0.6));
  }
  for (let i = 0; i < d.length; i++) {
    const x = i / sr, swell = Math.min(1, x / 2, (seconds - x) / 2);
    d[i] += swell * 0.06 * (Math.sin(2 * Math.PI * 55 * x) + 0.6 * Math.sin(2 * Math.PI * 82.5 * x) + 0.3 * Math.sin(2 * Math.PI * 110 * x));
  }
  return buffer;
}

async function load(id) {
  const next = LEVELS[id];
  songs[id] ??= next.file
    ? fetch(`assets/audio/${next.file}`)
      .then(r => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`Missing assets/audio/${next.file}`))))
      .then(data => ac.decodeAudioData(data))
    : Promise.resolve(drumLoop(next));
  const buffer = await songs[id];
  [level, song, peaks, beat] = [{ ...next, next: NEXT[id] }, buffer, outline(buffer), beatMap(next)];
  game = newGame();
  setScene(next.scene);
}

// tutorial → Wolf Totem → Khar Khulz
const NEXT = { tutorial: 'wolf', wolf: 'khar' };
async function advance() {
  state = 'loading';
  await load(level.next);
  state = 'ready';
}

const NOISE = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
NOISE.getChannelData(0).forEach((_, i, d) => (d[i] = Math.random() * 2 - 1));

function voice(src, when, dur, vol, dest = muffle, attack = 0.004, via = src) {
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, when);
  g.gain.exponentialRampToValueAtTime(vol, when + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, when + attack + dur);
  via.connect(g).connect(dest);
  src.start(when);
  src.stop(when + attack + dur + 0.05);
  return src;
}
function tone(type, freq, when, dur, vol, dest, attack) {
  const o = ac.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, when);
  return voice(o, when, dur, vol, dest, attack);
}
function hiss(type, freq, when, dur, vol) {
  const s = ac.createBufferSource(), f = ac.createBiquadFilter();
  Object.assign(s, { buffer: NOISE, loop: true });
  f.type = type;
  f.frequency.value = freq;
  s.connect(f);
  voice(s, when, dur, vol, muffle, 0.002, f);
}

const sfx = {
  whoosh: () => hiss('bandpass', 1200, ac.currentTime, 0.12, 0.2),
  arrow: (w = ac.currentTime) => (tone('square', 1320, w, 0.1, 0.08), tone('square', 1990, w, 0.08, 0.05), hiss('highpass', 5000, w, 0.06, 0.25)),
  shield: (w = ac.currentTime) => (hiss('lowpass', 1100, w, 0.3, 0.7), tone('triangle', 120, w, 0.2, 0.4)),
  strike: (w = ac.currentTime) => (tone('sine', 1568, w, 0.4, 0.25), tone('sine', 2349, w, 0.25, 0.12)),
  perfect: () => tone('sine', 3136, ac.currentTime, 0.15, 0.08),
  gong: () => [98, 147, 233, 311].forEach((f, i) => tone('sine', f, ac.currentTime, 2.4 - i * 0.4, 0.35 / (i + 1), muffle, 0.01)),
};
// Plays one of the named clips, chosen at random.
function clip(...names) {
  const name = names[Math.floor(Math.random() * names.length)];
  const s = Object.assign(ac.createBufferSource(), { buffer: SFX[name].buffer }), g = ac.createGain();
  g.gain.value = CLIPS[name];
  s.connect(g).connect(muffle);
  s.start(ac.currentTime, SFX[name].skip);
  return s;
}

let pose = null, video = null, body = null, camSquat = false, keySquat = false, lastTs = 0;
const swing = swingDetector(), squat = squatDetector();

async function startCamera() {
  const fileset = await FilesetResolver.forVisionTasks(WASM);
  const options = delegate => ({ baseOptions: { modelAssetPath: MODEL, delegate }, runningMode: 'VIDEO', numPoses: 1 });
  pose = await PoseLandmarker.createFromOptions(fileset, options('GPU')).catch(() => PoseLandmarker.createFromOptions(fileset, options('CPU')));
  say('Allow camera access…');
  video = Object.assign(document.createElement('video'), { muted: true, playsInline: true });
  video.srcObject = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: 'user' } });
  await video.play();
  video.requestVideoFrameCallback(track);
}

function track(now, meta) {
  video.requestVideoFrameCallback(track);
  const ts = (lastTs = Math.max(lastTs + 1, meta.captureTime ?? now));
  const found = pose.detectForVideo(video, ts);
  body = found.landmarks[0] ?? null;
  camSquat = squat(body, found.worldLandmarks[0] ?? null, ts / 1000);
  const at = body && swing(body, ts / 1000, video.videoWidth / video.videoHeight);
  if (at) slash(Math.min(CAM_LAG, Math.max(0, performance.now() / 1000 - at)));
}

let state = 'menu', mode = null, overAt = 0;
// ?trailer plays the scripted trailer at the end of this file instead of the menu
const TRAILER = new URLSearchParams(location.search).has('trailer');
let reelStart = null;
const newGame = (notes = buildChart(level)) => ({
  t: 0, notes, raids: planRaids(notes), score: 0, combo: 0, best: 0, hp: maxHp, perfect: 0, good: 0, miss: 0,
  swings: 0, squatTime: 0, slow: level.pace, hurt: 0, slash: 0, shake: 0, flash: 0, fx: [],
  seen: 0, stop: 0, impact: 0, victim: null,
  squatting: false, squatFresh: true, swingReadyAt: 0, squatReadyAt: 0, corpses: [], kills: 0,
});
let game = newGame();
const multiplier = combo => (combo >= TOP_COMBO ? 8 : 1 + Math.floor(combo / 10));

// at joins the song part way, as the trailer's cuts do: everything before it is over.
function begin(at = 0) {
  game = newGame();
  game.t = at;
  for (const n of game.notes) if (n.t < at + 0.3) n.done = true;
  for (const r of game.raids) if (r.strike.t < at + 0.3) r.slain = true;
  state = 'play';
  music?.disconnect();
  music = Object.assign(ac.createBufferSource(), { buffer: song });
  music.connect(musicGain);
  musicGain.gain.cancelScheduledValues(ac.currentTime);
  musicGain.gain.setValueAtTime(1, ac.currentTime);
  music.start((heard = ac.currentTime), at);
  // the clip fades out after 4 s, so only its first 4 s are used
  gallop = Object.assign(clip('horsegalloping'), { loop: true, loopEnd: 4 });
}

function end() {
  state = 'over';
  overAt = clock;
  game.slow = 1;
  muffle.frequency.setTargetAtTime(20000, ac.currentTime, 0.05);
  gallop.stop();
  for (const r of game.raids) r.gallop?.stop();
  if (level.practice) {
    tutored = true;
    try {
      localStorage.setItem('tutored', '1');
    } catch {}
  }
  if (game.hp > 0) return sfx.gong();
  clip('scream');
  music.playbackRate.setTargetAtTime(0.05, ac.currentTime, 0.5);
  musicGain.gain.setTargetAtTime(0, ac.currentTime + 0.4, 0.4);
}

// Stretched with the level's pace, so a volley is still too quick to slash without squatting.
const swingCooldown = () => SWING_COOLDOWN / level.pace;
function slash(lag = 0) {
  if (state === 'over' && clock - overAt > 2 && game.hp > 0 && level.next) return sfx.whoosh(), advance();
  if (state === 'ready' || (state === 'over' && clock - overAt > 2)) return sfx.whoosh(), begin();
  if (state !== 'play' || clock < game.swingReadyAt) return;
  game.swingReadyAt = clock + swingCooldown();
  game.slash = SLASH;
  clip('sword', 'sword1', 'sword2');
  game.swings++;
  const n = judge(game.notes, songTime() - lag * game.slow);
  if (n) hit(n);
}

function hit(n) {
  const perfect = n.grade === 'perfect', [x, y] = IMPACT;
  game[n.grade]++;
  if (n.type === 'strike') slay(n.raid);
  game.combo++;
  game.best = Math.max(game.best, game.combo);
  game.score += (perfect ? 300 : 100) * multiplier(game.combo);
  sfx[n.type]();
  clip({ arrow: 'slash', shield: 'rock', strike: 'flesh' }[n.type]);
  if (perfect) sfx.perfect();
  if (game.combo === TOP_COMBO) {
    sfx.gong();
    game.flash = 0.6;
    popup('8× COMBO!', W / 2, 330, 72, BLUE);
  }
  fx(S.spark, x, y, { scale: 0.4, grow: 1.2, life: 0.3, rot: Math.random() * 6 });
  if (n.type === 'arrow') fx(S.spearBroken, x, y, { scale: 0.2, vx: 350, vy: -450, g: 1500, vr: 7, life: 0.9 });
  if (n.type === 'shield') {
    fx(S.shieldCracked, x, y, { scale: 0.24, life: 0.15 });
    fx(S.shieldShards, x, y, { scale: 0.24, vx: 250, vy: -350, g: 1300, vr: 4, life: 0.9 });
  }
  if (n.type === 'strike') fx(S.flare, x, y, { scale: 0.35, grow: 1.5, life: 0.4 });
  fx(S.flare, HIT_X, NOTE_Y, { scale: perfect ? 0.5 : 0.35, grow: 1, life: 0.35 });
  popup(perfect ? 'PERFECT!' : 'GOOD', HIT_X + 20, NOTE_Y - 70, 30, perfect ? BLUE : GOLD, true);
}

// Every hit lands hard: the world freezes for a beat with the victim flashed white, the screen
// cuts to two black-and-white frames and shakes, and the victim is knocked back the way the blow went.
function impact(victim) {
  Object.assign(game, { stop: HITSTOP, impact: 2, shake: 6, victim });
}

// Blood sprays the way the blow travelled (dir 1 = right, -1 = left); the drops splat on the ground and fade.
function bleed(x, y, dir) {
  fx(dir > 0 ? S.bloodRight : S.bloodLeft, x + 40 * dir, y, { scale: 0.8, vx: 300 * dir, vy: -80, g: 900, life: 0.5 });
  fx(dir > 0 ? S.bloodRightLow : S.bloodLeftLow, x + 20 * dir, y + 40, { scale: 0.8, vx: 200 * dir, vy: 60, g: 900, life: 0.5 });
  for (let i = 0; i < 6; i++) {
    fx(S.bloodDrop, x, y + Math.random() * 40, { scale: 1.2, vx: dir * (150 + Math.random() * 350), vy: -300 + Math.random() * 250, g: 1400, life: 3, land: S.bloodSplat });
  }
}

function slay(raid) {
  const { x } = rider(raid, game.t), corpse = { x, age: 0, kick: 500 };
  game.corpses.push(corpse);
  impact(corpse);
  bleed(x, GROUND - 200, 1);
  raid.slain = true;
  game.kills++;
  game.score += 500 * multiplier(game.combo);
  clip('gore');
  clip('ough', 'grunt');
  raid.gallop?.stop();
  if (Math.random() < 0.1) clip('scream', 'scream2', 'scream3', 'scream4');
  popup('SLAIN!', W / 2, 330, 56, GOLD);
}

function damage() {
  game.hp--;
  game.hurt = HURT;
  impact('rider');
  bleed(RIDER[0] - 20, GROUND - 210, -1);
  clip('pain', 'hurt');
  clip('splatter');
}

function miss(n) {
  n.done = true;
  n.grade = 'miss';
  game.miss++;
  game.combo = 0;
  popup('MISS', HIT_X + 20, NOTE_Y - 70, 30, RED, true);
  if (n.type === 'strike') n.raid.struck = game.t;
  if (!level.practice) damage();
}

// The trailer's rider never misses: he cuts each note on its beat and squats through Khan's Wrath.
function autoplay() {
  keySquat = game.notes.some(n => n.dense && !n.done && n.t - game.t < 1.2);
  const next = game.notes.find(n => !n.done);
  if (next && game.t >= next.t) (game.swingReadyAt = 0), slash();
}

function update(dt) {
  if (TRAILER) autoplay();
  // A squat tried during the cooldown doesn't kick in when it ends: stand up and squat again.
  const wants = camSquat || keySquat, now = audioClock();
  if (!wants) game.squatFresh = true;
  if (game.squatting && !wants) {
    game.squatting = false;
    game.squatReadyAt = clock + SQUAT_COOLDOWN;
  } else if (!game.squatting && wants && game.squatFresh) {
    if (clock >= game.squatReadyAt) game.squatting = true;
    else game.squatFresh = false;
  }
  const squatting = game.squatting;
  if (now > heard) {
    game.t += (now - heard) * game.slow;
    heard = now;
  }
  game.slow += (level.pace * (squatting ? SLOW : 1) - game.slow) * Math.min(1, dt * 6);
  music.playbackRate.value = gallop.playbackRate.value = game.slow;
  if (squatting) game.squatTime += dt;
  // each enemy rider gallops in as it comes on screen
  for (const raid of game.raids) if (!raid.gallop && rider(raid, game.t)) (raid.gallop = clip('horsegalloping')).stop(ac.currentTime + 4);
  muffle.frequency.setTargetAtTime(1500 * 13 ** ((game.slow / level.pace - SLOW) / (1 - SLOW)), ac.currentTime, 0.05);
  const late = GOOD + (mode === 'cam' ? CAM_LAG * game.slow : 0);
  for (const n of game.notes) if (!n.done && game.t > n.t + late) miss(n);
  if (game.hp <= 0 || game.t >= song.duration) end();
}

const fx = (sprite, x, y, o) => game.fx.push({ sprite, x, y, vx: 0, vy: 0, g: 0, rot: 0, vr: 0, grow: 0, scale: 1, age: 0, life: 0.5, ...o });
function popup(text, x, y, size, color, judgement = false) {
  if (judgement) game.fx = game.fx.filter(f => !f.judgement);
  fx(null, x, y, { text, size, color, judgement, vy: -50, life: 0.8 });
}

function spr([name, sx, sy, sw, sh, k = 1], x, y, scale, { rot = 0, alpha = 1, ay = 0.5, flip = false } = {}) {
  const w = sw * scale * k, h = sh * scale * k;
  ctx.save();
  ctx.imageSmoothingEnabled = folderOf[name] !== 'pixel';
  ctx.globalAlpha *= alpha;
  ctx.translate(x, y);
  ctx.rotate(rot);
  if (flip) ctx.scale(-1, 1);
  ctx.drawImage(IMG[name], sx, sy, sw, sh, -w / 2, -h * ay, w, h);
  ctx.restore();
}

function text(str, x, y, size, color = GOLD, align = 'left') {
  ctx.font = `700 ${size}px 'Pixelify Sans', monospace`;
  ctx.textAlign = align;
  ctx.fillStyle = color;
  ctx.shadowColor = 'rgba(0,0,0,.85)';
  ctx.shadowBlur = 6;
  ctx.fillText(str, x, y);
  ctx.shadowBlur = 0;
}

function panel(x, y, w, h) {
  ctx.fillStyle = 'rgba(12,10,8,.72)';
  ctx.strokeStyle = 'rgba(232,194,122,.45)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 12);
  ctx.fill();
  ctx.stroke();
}

function number(n, x, y, h) {
  for (const d of String(n)) {
    const [sx, sy, sw, sh] = DIGITS[d];
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(IMG.Number, sx, sy, sw, sh, x, y, (sw * h) / sh, h);
    ctx.imageSmoothingEnabled = true;
    x += (sw * h) / sh + 3;
  }
}

const fill = style => ((ctx.fillStyle = style), ctx.fillRect(0, 0, W, H));
const clockText = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function panorama(speed) {
  const img = IMG[SCENES[scene].image], h = FIELD + 10, w = (img.width * h) / img.height, off = (scroll * speed) % (2 * w);
  for (let i = 0, x = -off; x < W; i++, x += w) {
    if (x + w < 0) continue;
    ctx.save();
    ctx.translate(i % 2 ? x + w : x, 0);
    ctx.scale(i % 2 ? -1 : 1, 1);
    ctx.drawImage(img, 0, 0, w, h);
    ctx.restore();
  }
}

// Camp props are painted as crisp, fully lit cut-outs; left as they are they read as stickers. Bake
// each one down to its on-screen size, grade it into the scene's light and set it into the grass with
// a contact shadow.
function bake(name, height, flip, { haze, sun, mist }) {
  const img = IMG[name], full = new OffscreenCanvas(img.width, img.height), f = full.getContext('2d');
  f.drawImage(img, 0, 0);
  const a = f.getImageData(0, 0, img.width, img.height).data;
  let [x0, y0, x1, y1] = [img.width, img.height, 0, 0];
  for (let i = 3; i < a.length; i += 4) {
    if (a[i] < 24) continue;
    const x = ((i - 3) / 4) % img.width, y = Math.floor((i - 3) / 4 / img.width);
    [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
  }
  let src = full, sx = x0, sy = y0, sw = x1 - x0 + 1, sh = y1 - y0 + 1;
  const w = Math.round((sw * height) / sh), h = height;
  while (sh / 2 > h) {
    const half = new OffscreenCanvas(Math.ceil(sw / 2), Math.ceil(sh / 2));
    half.getContext('2d').drawImage(src, sx, sy, sw, sh, 0, 0, half.width, half.height);
    [src, sx, sy, sw, sh] = [half, 0, 0, half.width, half.height];
  }
  const pad = Math.round(w * 0.25), sink = Math.min(10, Math.max(2, Math.round(h * 0.06)));
  const out = new OffscreenCanvas(w + pad * 2, h + sink), g = out.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.save();
  if (flip) g.setTransform(-1, 0, 0, 1, out.width, 0);
  g.drawImage(src, sx, sy, sw, sh, pad, 0, w, h);
  g.restore();
  const px = g.getImageData(0, 0, out.width, out.height), d = px.data;
  for (let i = 0; i < d.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const v = d[i + c] * sun[c];
      d[i + c] = v + (haze[c] - v) * mist;
    }
  }
  g.putImageData(px, 0, 0);
  g.globalCompositeOperation = 'destination-out';
  const fade = g.createLinearGradient(0, h - sink * 2, 0, h);
  fade.addColorStop(0, 'rgba(0,0,0,0)');
  fade.addColorStop(1, 'rgba(0,0,0,.85)');
  g.fillStyle = fade;
  g.fillRect(0, h - sink * 2, out.width, sink * 3);
  g.globalCompositeOperation = 'destination-over';
  const shadow = g.createRadialGradient(0, 0, 0, 0, 0, 1);
  shadow.addColorStop(0, 'rgba(40,30,10,.6)');
  shadow.addColorStop(1, 'rgba(40,30,10,0)');
  g.setTransform(w * 0.62, 0, 0, sink * 1.6, out.width / 2 + w * 0.06, h - sink * 0.6);
  g.fillStyle = shadow;
  g.beginPath();
  g.arc(0, 0, 1, 0, 7);
  g.fill();
  return { img: out, ax: out.width / 2, ay: h - sink };
}

// The camps stand in the middle of the road band, so they scroll with it.
// Heights are whole multiples of each prop's art height (Ger 187, Emeel 182, Ovoo 199) so its pixels stay square.
const CAMP_LOOP = 5400, CAMP_GROUND = (FIELD + H) / 2;
const CAMP = [
  ['Ger', 400, 374], ['Emeel', 770, 182, true], ['Ger', 1100, 374, true],
  ['Ovoo', 2500, 398],
  ['Emeel', 3740, 182], ['Ger', 4100, 374, true],
];
const CAMPS = Object.fromEntries(Object.entries(SCENES).map(([k, look]) => [k, CAMP.map(([name, x, h, flip]) => ({ x, ...bake(name, h, flip, look) }))]));
function props() {
  const off = scroll % CAMP_LOOP;
  for (const { x: px, img, ax, ay } of CAMPS[scene]) {
    for (const x of [px - off, px - off + CAMP_LOOP]) {
      if (x > -img.width && x < W + img.width) ctx.drawImage(img, Math.round(x - ax), Math.round(CAMP_GROUND - ay));
    }
  }
}

function band(p, scale, offset, y, h) {
  p.setTransform(new DOMMatrix([scale, 0, 0, scale, -offset, y]));
  ctx.fillStyle = p;
  ctx.fillRect(0, y, W, h);
}

function drawWorld() {
  panorama(0.08);
  band(ROADS[scene], 0.72, scroll, FIELD, H - FIELD);
  props();
}

// How far through the current eighth note the song is, for the horses' gallop; a steady canter in the menus.
const eighth = () => (((state === 'play' ? beat.of(game.seen) * 2 : clock / 0.35) % 1) + 1) % 1;

// Where a raid's horseman is at song time T (null while off screen or once cut down).
function rider(raid, T) {
  const left = raid.strike.t - T, x = MELEE_X + (left > 0 ? left * RIDE : left * DASH);
  return !raid.slain && x < OFFSCREEN && x > -300 ? { x } : null;
}

function drawEnemies() {
  for (const c of game.corpses) if (c.age > 0.6) spr(S.bloodPool, c.x, GROUND - 4, 1.4, { alpha: Math.min(1, (c.age - 0.6) * 4) });
  for (const c of game.corpses) {
    ctx.filter = game.stop > 0 && game.victim === c ? WHITE : 'none';
    spr(c.age < 0.3 ? E.hit[c.age < 0.15 ? 0 : 1] : c.age < 0.9 ? E.falling : E.dead, c.x, GROUND, ENEMY_SCALE, { ay: 1, flip: true });
  }
  ctx.filter = 'none';
  const stride = eighth();
  const gallop = E.ride[Math.floor(stride * E.ride.length)];
  for (const raid of game.raids) {
    const at = rider(raid, game.seen);
    if (at) spr(swordArm(raid, game.seen) ?? gallop, at.x, GROUND, ENEMY_SCALE, { ay: 1, flip: true });
  }
}

// A charging rider raises his sword as he closes in and holds it overhead through your chance to cut
// him down. If you miss, he slashes you as he rides past, follows through and gallops on.
function swordArm(raid, T) {
  if (raid.struck !== undefined) return T - raid.struck < 0.18 ? E.attack[3] : T - raid.struck < 0.42 ? E.attack[4] : null;
  const left = raid.strike.t - T;
  return left < 0.12 ? E.attack[2] : left < 0.3 ? E.attack[1] : left < 0.5 ? E.attack[0] : null;
}

const arc = (p, [fx, fy], [tx, ty]) => [fx + (tx - fx) * p, fy + (ty - fy) * p - Math.sin(Math.min(1, p) * Math.PI) * 110];

function drawProjectiles() {
  for (const n of game.notes) {
    const left = n.t - game.seen;
    if (left > FLIGHT.arrow) break;
    if (n.done || n.type === 'strike' || left < -GOOD || left > FLIGHT[n.type]) continue;
    n.from ??= [rider(n.raid, n.t - FLIGHT[n.type]).x - 5, GROUND - 180];
    const p = 1 - left / FLIGHT[n.type], [x, y] = arc(p, n.from, IMPACT), [x2, y2] = arc(p + 0.01, n.from, IMPACT);
    if (n.type === 'arrow') spr(S.spear, x, y, 0.2, { rot: Math.atan2(y2 - y, x2 - x) });
    else spr(S.shield, x, y, 0.24, { rot: game.seen * 9 });
  }
}

function riderCell(cell, alpha, dx = 0, dy = 0) {
  const k = RIDER_SCALE;
  ctx.globalAlpha = alpha;
  ctx.filter = game.stop > 0 && game.victim === 'rider' ? WHITE : 'none';
  ctx.imageSmoothingEnabled = false;
  const [sheet, cw, ch] = skin;
  ctx.drawImage(IMG[sheet], cell * cw, 0, cw, ch, RIDER[0] + dx - (cw / 2) * k, RIDER[1] + dy - ch * k, cw * k, ch * k);
  ctx.imageSmoothingEnabled = true;
  ctx.filter = 'none';
  ctx.globalAlpha = 1;
}

function drawRider() {
  const knock = -60 * Math.max(0, game.hurt / HURT) ** 2, sinceSlash = SLASH - game.slash;
  if (state === 'over' && game.hp <= 0) return riderCell(CELL.fallen, 1);
  const stride = eighth();
  const cell = game.hurt > 0 ? CELL.hurt[game.hurt > HURT - 0.15 ? 0 : 1]
    : game.slash > 0 ? CELL.slash[Math.min(CELL.slash.length - 1, Math.floor((sinceSlash / SLASH) * CELL.slash.length))]
    : skin[3][Math.floor(stride * skin[3].length)];
  riderCell(cell, 1, knock, -5 * Math.sin(stride * 2 * Math.PI));
}

const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [24, 26], [25, 27], [26, 28]];

function meter(label, x, y, w, value, mark) {
  const bx = x + 64, bw = w - 64;
  text(label, x, y + 10, 12, PALE);
  ctx.fillStyle = '#2b251e';
  ctx.fillRect(bx, y, bw, 10);
  ctx.fillStyle = value >= mark ? RED : GOLD;
  ctx.fillRect(bx, y, bw * Math.min(1, Math.max(0, value)), 10);
  ctx.fillStyle = '#fff';
  ctx.fillRect(bx + bw * mark - 1, y - 3, 2, 16);
}

function drawCamera() {
  const x = 28, y = 196, w = 212;
  if (mode === 'keys') {
    panel(x - 8, y - 8, w + 16, 66);
    text('KEYBOARD', x + w / 2, y + 18, 16, GOLD, 'center');
    text('Space slash · hold S squat', x + w / 2, y + 44, 13, PALE, 'center');
  }
  if (mode !== 'cam') return;
  const h = video.videoWidth ? (w * video.videoHeight) / video.videoWidth : w * 0.75;
  panel(x - 8, y - 8, w + 16, h + 70);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.translate(x + w, y);
  ctx.scale(-1, 1);
  ctx.drawImage(video, 0, 0, w, h);
  if (body) {
    ctx.strokeStyle = camSquat ? BLUE : GOLD;
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (const [a, b] of BONES) {
      ctx.moveTo(body[a].x * w, body[a].y * h);
      ctx.lineTo(body[b].x * w, body[b].y * h);
    }
    ctx.stroke();
    // light up the side the sword is wound up on
    if (swing.ready) {
      ctx.fillStyle = 'rgba(232,194,122,.25)';
      ctx.fillRect(swing.ready > 0 ? w / 2 : 0, 0, w / 2, h);
    }
  }
  ctx.restore();
  if (!body) text('STEP INTO VIEW', x + w / 2, y + h / 2, 16, RED, 'center');
  const grip = swing.ready ? ['CUT ACROSS!', BLUE] : swing.together ? ['WIND UP TO A SIDE', GOLD] : ['BOTH HANDS ON THE HILT', PALE];
  text(grip[0], x + w / 2, y + h + 22, 13, grip[1], 'center');
  meter('SQUAT', x, y + h + 42, w, (squat.depth ?? 0) / 3, 1 / 3);
}

// A looping stick figure showing the slash: both hands on the hilt, wound up beside one shoulder, cut
// across to the other side, and back.
function drawSlashDemo(x, y) {
  panel(x, y, 210, 236);
  text('HOW TO SLASH', x + 105, y + 26, 16, GOLD, 'center');
  const cx = x + 105, cy = y + 140, p = (clock / 0.9) % 4, k = p % 2 < 1 ? 0 : Math.min(1, (p % 2) - 1) * 3;
  const t = Math.min(1, k), back = p >= 2, s = (1 - Math.cos(Math.PI * t)) / 2, u = back ? 1 - s : s;
  const gx = cx + 30 - 60 * u, gy = cy - 46 + 26 * Math.sin(Math.PI * u);
  const blade = a => [gx + 46 * Math.cos(a), gy + 46 * Math.sin(a)], angle = q => ((-60 + 300 * q) * Math.PI) / 180;
  ctx.lineCap = 'round';
  if (t > 0 && t < 1) {
    ctx.strokeStyle = 'rgba(150,190,230,.6)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    for (let i = 0; i <= 8; i++) {
      const q = Math.max(0, t - 0.5 + i / 16), v = (1 - Math.cos(Math.PI * q)) / 2, w = back ? 1 - v : v;
      const hx = cx + 30 - 60 * w, hy = cy - 46 + 26 * Math.sin(Math.PI * w), a = angle(w);
      ctx[i ? 'lineTo' : 'moveTo'](hx + 46 * Math.cos(a), hy + 46 * Math.sin(a));
    }
    ctx.stroke();
  }
  ctx.strokeStyle = '#e9e4da';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, cy - 62, 10, 0, 7);
  for (const [a, b, c, d] of [[cx, cy - 52, cx, cy], [cx - 14, cy - 44, cx + 14, cy - 44], [cx, cy, cx - 14, cy + 44], [cx, cy, cx + 14, cy + 44], [cx - 14, cy - 44, gx, gy], [cx + 14, cy - 44, gx, gy]])
    ctx.moveTo(a, b), ctx.lineTo(c, d);
  ctx.stroke();
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(gx, gy);
  ctx.lineTo(...blade(angle(u)));
  ctx.stroke();
  text(t > 0 && t < 1 ? '2  CUT ACROSS' : '1  WIND UP, HANDS TOGETHER', cx, y + 222, 12, t > 0 && t < 1 ? BLUE : PALE, 'center');
}

function cooldownIcon(sprite, x, y, wait, total, active, label) {
  const r = 38;
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, 7);
  ctx.fillStyle = 'rgba(12,10,8,.8)';
  ctx.fill();
  ctx.clip();
  spr(sprite, x, y, 60 / Math.max(sprite[3], sprite[4]), { alpha: wait > 0 ? 0.45 : 1 });
  if (wait > 0) {
    ctx.fillStyle = 'rgba(0,0,0,.6)';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * Math.min(1, wait / total));
    ctx.fill();
  }
  ctx.restore();
  ctx.lineWidth = active ? 4 : 2;
  ctx.strokeStyle = active ? GOLD : wait > 0 ? '#5f574b' : 'rgba(232,194,122,.7)';
  ctx.beginPath();
  ctx.arc(x, y, r, 0, 7);
  ctx.stroke();
  text(wait > 0 ? wait.toFixed(1) : label, x, y + r + 20, 14, wait > 0 ? PALE : GOLD, 'center');
}

function drawHud(wrath, slowAmt, pulse) {
  ctx.save();
  ctx.translate(W - 460, 0); // score panel sits on the right, camera on the left
  panel(20, 18, 420, 292);
  spr(S.legend, 72, 70, 0.25);
  text('SCORE', 135, 46, 20);
  number(game.score, 135, 56, 50);
  text('COMBO', 40, 152, 20);
  text('x', 40, 204, 40);
  number(game.combo, 72, 164, 46);
  for (let i = 0; i < 4; i++) spr(game.combo >= TOP_COMBO ? S.starBlue : game.combo >= (i + 1) * 10 ? S.starGold : S.starEmpty, 58 + i * 46, 240, 0.27);
  text('HP', 40, 290, 18);

  ctx.save();
  ctx.imageSmoothingEnabled = false;

  for (let i = 0; i < maxHp; i++) {
      const heart = i < game.hp
          ? IMG.Heart_Full
          : IMG.Heart_Empty;

      ctx.drawImage(heart, 84 + i * 33, 262, 33, 33);
  }

  ctx.restore();
  
  if (state === 'play' || state === 'ready') {
    cooldownIcon(S.trail, 70, 370, game.swingReadyAt - clock, swingCooldown(), game.slash > 0, 'SWING');
    cooldownIcon(S.squatIcon, 170, 370, game.squatReadyAt - clock, SQUAT_COOLDOWN, game.squatting, 'SQUAT');
  }
  ctx.restore();

  const mx = 520, mw = 560;
  panel(mx, 18, mw, 66);
  text(level.file ? `MUSIC: ${level.title}` : 'TUTORIAL · DRUM PRACTICE', mx + 20, 44, 16);
  text(`${clockText(game.t)} / ${clockText(song?.duration ?? 0)}`, mx + mw - 20, 44, 16, GOLD, 'right');
  peaks.forEach((peak, i) => {
    const h = 3 + 14 * peak ** 2;
    ctx.fillStyle = i / peaks.length < game.t / song.duration ? '#d8432c' : '#5f574b';
    ctx.fillRect(mx + 20 + (i * (mw - 40)) / peaks.length, 66 - h / 2, 3, h);
  });

  ctx.save();
  if (wrath) Object.assign(ctx, { shadowColor: '#ff3b1f', shadowBlur: 25 + 25 * pulse });
  else ctx.globalAlpha = 0.35;
  spr(S.wrath, 126, 84, 0.3);
  ctx.restore();
  text("KHAN'S WRATH", 126, 172, 18, wrath ? RED : '#8c7b66', 'center');
  drawCamera();

  const g = ctx.createLinearGradient(0, 752, 0, H);
  g.addColorStop(0, 'rgba(8,8,10,.3)');
  g.addColorStop(0.3, 'rgba(8,8,10,.85)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 752, W, H - 752);
  ctx.fillStyle = wrath ? 'rgba(220,70,40,.7)' : 'rgba(150,190,230,.6)';
  ctx.fillRect(40, 845, W - 80, 2);
  ctx.fillStyle = '#e9e4da';
  for (let b = Math.ceil(beat.of(game.t - HIT_X / PX)); ; b++) {
    const x = HIT_X + (beat.at(b) - game.t) * PX;
    if (x > W - 40) break;
    if (x < 40) continue;
    ctx.beginPath();
    ctx.arc(x, 846, b % 4 ? 3 : 5, 0, 7);
    ctx.fill();
  }
  spr(S.flare, HIT_X, NOTE_Y, 0.3 * (1 + 0.15 * pulse));
  for (const n of game.notes) {
    const x = HIT_X + (n.t - game.t) * PX;
    if (x > W + 60) break;
    if (n.done || x < -60) continue;
    const s = n.type === 'arrow' ? (n.dense ? S.noteArrowWrath : S.noteArrow) : n.type === 'shield' ? S.noteShield : S.noteStrike;
    spr(s, x, NOTE_Y, 62 / Math.max(s[3], s[4]));
  }
  const slow = slowAmt > 0.5;
  text(slow ? '‹‹  SLOW MOTION  ››' : level.pace < 1 ? 'PRACTICE SPEED' : 'NORMAL SPEED', W / 2, 882, 18, slow ? GOLD : '#9fc4e8', 'center');
}

// A lesson's text appears a bar before its first notes, so there is time to read it.
function drawLesson() {
  const bar = Math.floor(beat.of(game.t) / 4) + 1, lesson = level.lessons?.findLast(l => l.bar <= bar);
  if (!lesson) return;
  ctx.font = "700 19px 'Pixelify Sans', monospace";
  const lines = [];
  for (const word of (mode === 'cam' ? lesson.cam : lesson.keys).split(' ')) {
    const line = lines.length ? `${lines.at(-1)} ${word}` : word;
    if (lines.length && ctx.measureText(line).width <= 600) lines[lines.length - 1] = line;
    else lines.push(word);
  }
  panel(480, 96, 640, 58 + lines.length * 26);
  if (lesson.slash && mode === 'cam') drawSlashDemo(254, 96);
  text(lesson.title, W / 2, 132, 26, GOLD, 'center');
  lines.forEach((line, i) => text(line, W / 2, 166 + i * 26, 19, '#e9e4da', 'center'));
}

function drawPrompts(slowAmt, wrath) {
  if (state !== 'play') return;
  drawLesson();
  const countIn = game.notes[0].t - game.t;
  if (countIn > 0) {
    const beats = Math.ceil(countIn / beat.len(game.t));
    text(beats > 4 ? 'GET READY' : String(beats), W / 2, 340, beats > 4 ? 64 : 120, GOLD, 'center');
  }
  if (slowAmt < 0.5 && wrath) {
    ctx.globalAlpha = 0.85 + 0.15 * Math.sin(clock * 10);
    panel(580, 316, 440, 124);
    spr(S.squatIcon, 635, 386, 0.26);
    text("KHAN'S WRATH", 692, 356, 22, RED);
    text('SQUAT AND HOLD', 692, 404, 32, GOLD);
    ctx.globalAlpha = 1;
  }
}

function drawFx() {
  for (const f of game.fx) {
    const k = f.age / f.life;
    ctx.globalAlpha = 1 - k;
    if (f.sprite) spr(f.sprite, f.x, f.y, f.scale * (1 + f.grow * k), { rot: f.rot });
    else if (f.text) text(f.text, f.x, f.y, f.size, f.color, 'center');
    else {
      ctx.fillStyle = DIRT;
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, 7);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}

function drawScreens() {
  if (state === 'ready') {
    const cam = mode === 'cam';
    const tip = !cam ? 'Space to slash · hold S to squat'
      : !body ? 'Step into the camera view'
      : squat.bend === null ? 'Step back until your knees are visible'
      : 'Rider ready. Slash across to begin!';
    panel(450, 270, 700, 230);
    text(level.title, W / 2, 318, 22, PALE, 'center');
    text(cam ? 'SWING TO RIDE' : 'PRESS SPACE TO RIDE', W / 2, 378, 46, GOLD, 'center');
    text(tip, W / 2, 434, 24, cam && squat.bend === null ? RED : '#e9e4da', 'center');
    text('Slash on the beat · Squat to slow time · Esc for levels', W / 2, 472, 18, PALE, 'center');
    if (cam) drawSlashDemo(695, 520);
  }
  if (state === 'over') {
    const won = game.hp > 0, hits = game.perfect + game.good;
    const rows = [
      ['Score', game.score],
      ['Best combo', game.best],
      ['Perfect / Good / Miss', `${game.perfect} / ${game.good} / ${game.miss}`],
      ['Accuracy', `${Math.round((100 * hits) / Math.max(1, hits + game.miss))}%`],
      ['Swings', game.swings],
      ['Enemies slain', game.kills],
      ['Time squatting', `${game.squatTime.toFixed(1)} s`],
    ];
    panel(470, 150, 660, 520);
    text(level.practice ? 'TUTORIAL COMPLETE' : won ? 'YOU BECAME LEGEND' : 'FALLEN ON THE STEPPE', W / 2, 225, 46, won ? GOLD : RED, 'center');
    rows.forEach(([k, v], i) => {
      text(k, 540, 300 + i * 44, 24, PALE);
      text(String(v), 1060, 300 + i * 44, 24, '#fff', 'right');
    });
    const again = won && level.next ? `ride on to ${LEVELS[level.next].title}` : 'ride again';
    if (clock - overAt > 2) text(`${mode === 'cam' ? 'Swing' : 'Press Space'} to ${again} · Esc for levels`, W / 2, 636, 26, GOLD, 'center');
  }
}

function draw() {
  // Khan's Wrath: a volley of spears too quick to slash one by one, on screen now.
  const wrath = state === 'play' && game.notes.some(n => n.dense && !n.done && n.t - game.t < 2.5);
  const slowAmt = (1 - game.slow / level.pace) / (1 - SLOW);
  const pulse = 1 - (((beat.of(game.t) % 1) + 1) % 1);
  ctx.save();
  if (game.shake > 0.5) ctx.translate((Math.random() - 0.5) * game.shake, (Math.random() - 0.5) * game.shake);
  drawWorld();
  drawProjectiles();
  drawEnemies();
  drawRider();
  ctx.restore();
  if (slowAmt > 0.01) fill(`rgba(40,90,170,${0.22 * slowAmt})`);
  if (wrath) {
    const v = ctx.createRadialGradient(W / 2, H / 2, 250, W / 2, H / 2, 950);
    v.addColorStop(0, 'rgba(200,30,10,0)');
    v.addColorStop(1, `rgba(200,30,10,${0.3 + 0.3 * pulse})`);
    fill(v);
  }
  if (game.hurt > 0) fill(`rgba(190,20,10,${0.45 * (game.hurt / HURT) ** 2})`);
  if (game.flash > 0) fill(`rgba(255,235,200,${game.flash})`);
  drawHud(wrath, slowAmt, pulse);
  drawPrompts(slowAmt, wrath);
  drawFx();
  drawScreens();
  if (game.impact > 0) {
    ctx.filter = `grayscale(1) contrast(1000%)${game.impact-- === 1 ? ' invert(1)' : ''}`;
    ctx.drawImage(ctx.canvas, 0, 0);
    ctx.filter = 'none';
  }
  if (reelStart !== null) drawReel(clock - reelStart);
}

// The trailer's fades to black and captions, timed in seconds from its start.
const BLACK = [[0, 1], [1.2, 0], [11, 0], [11.6, 1], [12, 1], [12.6, 0], [24.4, 0], [25.2, 0.85]];
const CAPTIONS = [
  [0.5, 3.6, 'RIDE THE STEPPE', 76, 250],
  [4.4, 8, 'SLASH TO THE BEAT', 76, 250],
  [12.3, 14.8, 'THE KHAN RIDES AT NIGHT', 56, 250],
  [16.4, 20.4, 'SQUAT TO BEND TIME', 68, 250],
  [21, 24.3, 'BECOME LEGEND', 76, 250],
  [25, 31, 'RHYTHM OF THE HORDE', 112, 430],
  [25.8, 31, 'Slash to the beat · Squat to bend time', 34, 510],
  [26.6, 31, 'Play with your webcam or keyboard', 26, 575],
];
function drawReel(t) {
  const i = BLACK.findIndex(([at]) => at > t);
  const dark = i < 0 ? BLACK.at(-1)[1] : i === 0 ? BLACK[0][1]
    : BLACK[i - 1][1] + ((BLACK[i][1] - BLACK[i - 1][1]) * (t - BLACK[i - 1][0])) / (BLACK[i][0] - BLACK[i - 1][0]);
  if (dark > 0) fill(`rgba(0,0,0,${dark})`);
  for (const [from, to, str, size, y] of CAPTIONS) {
    if (t < from || t > to) continue;
    ctx.globalAlpha = Math.min(1, (t - from) / 0.35, (to - t) / 0.35);
    text(str, W / 2, y, size, GOLD, 'center');
  }
  ctx.globalAlpha = 1;
}

let last = performance.now(), clock = 0, scroll = 0, dust = 0;
// Moves the world on by dt: the road, effects, timers and corpses.
function step(dt) {
  game.seen = game.t;
  const pace = state === 'play' ? game.slow : state === 'over' && game.hp <= 0 ? 0 : 1;
  scroll += dt * 650 * pace;
  if ((dust += dt * pace) > 0.06) {
    dust = 0;
    fx(null, RIDER[0] - 110 + Math.random() * 60, GROUND - 12, { vx: -300 - Math.random() * 200, vy: -80 - Math.random() * 160, g: 700, r: 4 + Math.random() * 7 });
  }
  const fdt = dt * (state === 'play' ? game.slow : 1);
  game.fx = game.fx.filter(f => {
    f.age += fdt;
    f.vy += f.g * fdt;
    f.x += f.vx * fdt;
    f.y += f.vy * fdt;
    f.rot += f.vr * fdt;
    // a drop that reaches the ground becomes a splat that rides away with the road and fades
    if (f.land && f.y >= GROUND - 4) Object.assign(f, { sprite: f.land, land: null, y: GROUND - 4, vx: -650, vy: 0, g: 0, rot: 0, vr: 0, age: 0, life: 1.6 });
    return f.age < f.life;
  });
  game.hurt -= dt;
  game.slash -= dt;
  for (const c of game.corpses) {
    c.age += dt;
    c.x += (c.kick - 650 * pace) * dt;
    c.kick *= Math.exp(-8 * dt);
  }
  game.corpses = game.corpses.filter(c => c.x > -300);
}
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  clock += dt;
  if (state === 'play') update(dt);
  const frozen = state === 'play' && game.stop > 0;
  game.stop -= dt;
  if (!frozen) step(dt);
  game.flash -= dt;
  game.shake *= 0.88;
  draw();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

function toMenu() {
  state = 'menu';
  try {
    music?.stop();
    gallop?.stop();
    for (const r of game.raids) r.gallop?.stop();
  } catch {}
  game = newGame();
  game.slow = 1;
  muffle.frequency.setTargetAtTime(20000, ac.currentTime, 0.05);
  $('#menu').hidden = false;
  $('#cam').focus();
}

addEventListener('keydown', e => {
  if (state === 'menu' || e.repeat) return;
  if (e.code === 'Escape') return toMenu();
  if (e.code === 'Space') {
    e.preventDefault();
    slash();
  }
  if (e.code === 'KeyS' || e.code === 'ArrowDown') keySquat = true;
});
addEventListener('keyup', e => {
  if (e.code === 'KeyS' || e.code === 'ArrowDown') keySquat = false;
});
addEventListener('visibilitychange', () => (document.hidden ? ac.suspend() : ac.resume()));

const setScene = name => (scene = name);
$('#skin').onmousedown = e => e.preventDefault();
$('#skin').onclick = e => {
  skin = skin === SKINS.khan ? SKINS.rider : SKINS.khan;
  e.target.setAttribute('aria-pressed', skin === SKINS.khan);
};

// ponytail: "new player" means this browser has never finished the tutorial; tie it to accounts if logins ever exist
let chosen = 'tutorial', tutored = false;
try {
  tutored = !!localStorage.getItem('tutored');
} catch {}
function pick(id) {
  chosen = id;
  for (const b of document.querySelectorAll('#levels button')) b.setAttribute('aria-pressed', b.dataset.level === id);
  try {
    localStorage.setItem('level', id);
  } catch {}
}
for (const b of document.querySelectorAll('#levels button')) b.onclick = () => pick(b.dataset.level);
for (const b of document.querySelectorAll('#difficulty button')) {
  b.onclick = () => {
    maxHp = +b.dataset.hp;
    for (const o of document.querySelectorAll('#difficulty button')) o.setAttribute('aria-pressed', o === b);
  };
}
try {
  const saved = localStorage.getItem('level');
  if (LEVELS[saved] && tutored) chosen = saved;
} catch {}
pick(chosen);

const buttons = [$('#cam'), $('#keys')];
async function go(m) {
  ac.resume();
  buttons.forEach(b => (b.disabled = true));
  try {
    if (m === 'cam' && !pose) {
      say('Loading pose model…');
      await startCamera();
    }
    say('Loading song…');
    await load(chosen);
    mode = m;
    state = 'ready';
    $('#menu').hidden = true;
    say('');
  } catch (e) {
    say(m === 'cam' ? `Webcam unavailable (${e.message}). You can still play in keyboard mode.` : e.message);
  }
  buttons.forEach(b => (b.disabled = false));
}
$('#keys').onclick = () => go('keys');
$('#cam').onclick = () => go('cam');
buttons.forEach(b => (b.disabled = false));
say('');

// A 30 s trailer: Wolf Totem by day with the rider, then Khar Khulz by night with the Khan squatting
// through Khan's Wrath, then the title. It plays itself while the canvas and the game's sound are
// recorded, and the video downloads when it ends. Chrome writes it fragmented, with no length in its
// header: run tools/faststart.py on it so every player can show its length and seek.
const DAY = 154.6, NIGHT = 73;
async function trailer() {
  await load('khar');
  await load('wolf');
  if (ac.state !== 'running') {
    say('Click anywhere to record the trailer.');
    await new Promise(ok => addEventListener('pointerdown', ok, { once: true }));
    await ac.resume();
  }
  $('#menu').hidden = $('#skin').hidden = true;
  const sound = ac.createMediaStreamDestination();
  master.connect(sound);
  const type = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus'].find(t => MediaRecorder.isTypeSupported(t));
  const rec = new MediaRecorder(new MediaStream([...$('canvas').captureStream(60).getTracks(), ...sound.stream.getTracks()]), { mimeType: type, videoBitsPerSecond: 16e6 });
  const parts = [], until = s => new Promise(ok => setTimeout(ok, (reelStart + s - clock) * 1000));
  rec.ondataavailable = e => parts.push(e.data);
  rec.start();
  reelStart = clock;
  begin(DAY);
  await until(11.6);
  music.stop();
  gallop.stop();
  for (const r of game.raids) r.gallop?.stop();
  await load('khar');
  skin = SKINS.khan;
  begin(NIGHT);
  await until(25);
  sfx.gong();
  musicGain.gain.setTargetAtTime(0, ac.currentTime + 2.5, 0.6);
  await until(30);
  rec.stop();
  await new Promise(ok => (rec.onstop = ok));
  const file = `rhythm-of-the-horde-trailer.${type.startsWith('video/mp4') ? 'mp4' : 'webm'}`;
  Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob(parts, { type })), download: file }).click();
  say(`Trailer saved as ${file}.`);
}
if (TRAILER) trailer();
