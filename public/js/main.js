// 画面の切り替え（ホーム → 準備 → 対戦）。

import { ask, cardFace, crownIcon, h, setSetting, settings, sheet, store, svg } from './dom.js';
import { openRules } from './rules.js';
import { forgetLocal, savedLocal, startLocal } from './local.js';
import { LEVELS, LOCAL_RULES, cleanRules, localRule } from './engine/options.js';
import { connect, createRoom, forgetOnline, joinRoom, onlineAvailable, savedOnline } from './online.js';
import { createTable } from './table.js';
import { qrcode } from './vendor/qrcode.js';

const app = document.getElementById('app');
const CPU_NAMES = ['CPU あずき', 'CPU きなこ', 'CPU よもぎ', 'CPU みたらし'];
let online = false;

const btn = (label, onclick, cls = 'plain', more = {}) => h('button', { type: 'button', class: `btn ${cls}`, onclick, ...more }, label);
const page = (cls, ...children) => { app.replaceChildren(h('main', { class: `page ${cls}` }, children)); window.scrollTo(0, 0); };
const levelPicker = (value, onpick, id = 'cpu') => h('div', { class: 'seg' }, LEVELS.map((l) => h('label', {},
  h('input', { type: 'radio', name: id, id: `${id}-${l.id}`, checked: l.id === value, onchange: () => onpick(l.id) }), h('span', {}, l.title))));
const back = (to = home) => h('header', { class: 'bar' }, h('button', { type: 'button', class: 'icon', onclick: to }, '戻る'));

// ---- ホーム ----

function home() {
  const local = savedLocal();
  const room = online ? savedOnline() : null;
  page('home',
    h('div', { class: 'hero' },
      h('h1', { 'aria-label': '大富豪' }, ['大', '富', '豪'].map((c) => h('span', { 'aria-hidden': 'true' }, c))),
      h('div', { class: 'fan', 'aria-hidden': 'true' }, ['S3', 'H8', 'D13', 'C15', 'X1'].map((c) => cardFace(c)))),
    h('p', { class: 'lead' }, '公式ルールの審判つき。出せるカードも、起きたことの意味も、その場で教えます。'),
    h('div', { class: 'menu' },
      room ? btn(`部屋 ${room.code} に戻る`, () => enterRoom(room), 'main big') : null,
      local ? btn('続きから遊ぶ', () => play({ saved: local }), 'main big') : null,
      btn('この端末で遊ぶ', localSetup, local || room ? 'plain big' : 'main big'),
      online ? btn('それぞれの端末で遊ぶ', () => onlineSetup(), 'plain big') : null,
      btn('ルールを読む', () => openRules(), 'plain big'),
      btn('設定', openSettings, 'text')),
    h('p', { class: 'fine' }, '日本大富豪連盟の公式ルールブックをもとにした個人制作のアプリです（非公認）。'));
}

function openSettings() {
  const row = (label, note, options, key) => h('fieldset', {}, h('legend', {}, label), h('p', { class: 'sub' }, note),
    h('div', { class: 'seg' }, options.map(([text, value]) => h('label', {}, h('input', { type: 'radio', name: key, id: `set-${key}-${value}`, checked: settings[key] === value, onchange: () => setSetting(key, value) }), h('span', {}, text)))));
  return sheet((close) => [
    h('header', {}, h('h2', {}, '設定'), btn('閉じる', () => close(), 'small')),
    h('div', { class: 'form' },
      row('手助け', '出せるカードを目立たせ、「おすすめ」ボタンを出します。', [['あり', true], ['なし', false]], 'guide'),
      row('マークの色', '4色にすると、縛りのときに見分けやすくなります。', [['2色', false], ['4色', true]], 'fourColor'),
      h('fieldset', {}, h('legend', {}, 'CPUの強さ'), h('p', { class: 'sub' }, 'この端末で遊ぶときの強さです。対戦の途中で変えると、次の手から変わります。'),
        levelPicker(settings.cpu, (v) => setSetting('cpu', v), 'set-cpu')),
      row('CPUの速さ', 'この端末で遊ぶときの、CPUが出す間隔です。', [['ゆっくり', 'slow'], ['ふつう', 'normal'], ['はやい', 'fast']], 'speed')),
  ]);
}

/** 使うルールを選ぶ。決めずに閉じたら undefined。 */
function pickRules(current) {
  const chosen = new Set(current);
  return sheet((close) => {
    const status = h('p', { class: 'sub', 'aria-live': 'polite' });
    const boxes = LOCAL_RULES.map((r) => h('input', { type: 'checkbox', id: `rule-pick-${r.id}`, checked: chosen.has(r.id), onchange: (e) => { if (e.target.checked) chosen.add(r.id); else chosen.delete(r.id); draw(); } }));
    const draw = () => { status.textContent = chosen.size ? `公式ルールに、ローカルルールを${chosen.size}つ加えます。` : '公式ルールだけで遊びます。'; };
    draw();
    return [
      h('header', {}, h('h2', {}, 'ルールを選ぶ'), btn('やめる', () => close(), 'small')),
      h('p', { class: 'pick-lead' }, '公式ルールはいつも有効です。初めての人は、そのままで遊ぶのがおすすめです。慣れてきたら、1つずつ加えてみてください。'),
      h('ul', { class: 'pick' }, LOCAL_RULES.map((r, i) => h('li', {}, h('label', { for: `rule-pick-${r.id}` }, boxes[i], h('span', {}, h('b', {}, r.title), r.text, h('small', {}, r.note)))))),
      h('div', { class: 'pick-done' }, status,
        btn('すべて外す', () => { chosen.clear(); boxes.forEach((b) => { b.checked = false; }); draw(); }),
        btn('これで決める', () => close(cleanRules([...chosen])), 'main')),
    ];
  });
}
const rulesText = (rules) => (rules.length ? `公式ルール＋${rules.map((id) => localRule(id).title.replace(/（.*/, '')).join('・')}` : '公式ルール');

async function openMenu(quitLabel, quitNote, rules) {
  for (;;) {
    const choice = await ask('メニュー', null, [['ゲームに戻る', 'back', 'main'], ['ルール', 'rules'], ['設定', 'settings'], [quitLabel, 'quit']]);
    if (choice === 'rules') await openRules(rules?.length ? 'local' : undefined, rules);
    else if (choice === 'settings') await openSettings();
    else if (choice !== 'quit') return 'back';
    else if (await ask(quitLabel, quitNote, [['やめない', false, 'main'], [quitLabel, true]])) return 'quit';
  }
}

// ---- この端末で遊ぶ ----

function localSetup() {
  const saved = store.get('seats');
  const seats = Array.from({ length: 5 }, (_, i) => ({ cpu: saved?.[i]?.cpu ?? i > 0, name: String(saved?.[i]?.name ?? (i ? `プレイヤー${i + 1}` : 'あなた')).slice(0, 10) }));
  let count = 4;
  let rules = cleanRules(store.get('rules'));
  const ruleLine = h('p', { class: 'chosen' }, rulesText(rules));
  const levelNote = h('p', { class: 'sub' });
  const cpuBox = h('fieldset', {}, h('legend', {}, 'CPUの強さ'), levelPicker(settings.cpu, (v) => { setSetting('cpu', v); draw(); }), levelNote);
  const changeRules = async () => {
    const next = await pickRules(rules);
    if (!next) return;
    rules = next;
    store.set('rules', rules);
    ruleLine.textContent = rulesText(rules);
  };
  const list = h('ol', { class: 'seats-form' });
  const problem = h('p', { class: 'problem', role: 'alert' });

  function draw() {
    cpuBox.hidden = !seats.slice(0, count).some((s) => s.cpu);
    levelNote.textContent = LEVELS.find((l) => l.id === settings.cpu)?.text ?? '';
    list.replaceChildren(...seats.slice(0, count).map((s, i) => h('li', {},
      h('div', { class: 'seg' }, [['人', false], ['CPU', true]].map(([text, cpu]) => h('label', {},
        h('input', { type: 'radio', name: `seat-${i}`, id: `seat-${i}-${cpu ? 'cpu' : 'human'}`, checked: s.cpu === cpu, onchange: () => { s.cpu = cpu; draw(); } }), h('span', {}, text)))),
      s.cpu ? h('p', {}, CPU_NAMES[seats.slice(0, i).filter((x) => x.cpu).length] ?? 'CPU')
        : h('input', { type: 'text', id: `name-${i}`, 'aria-label': `${i + 1}人目の名前`, value: s.name, maxlength: 10, autocomplete: 'off', oninput: (e) => { s.name = e.target.value; } }))));
  }
  function start() {
    let cpus = 0;
    const players = seats.slice(0, count).map((s) => ({ cpu: s.cpu, name: s.cpu ? CPU_NAMES[cpus++] ?? 'CPU' : s.name.trim() }));
    if (players.every((p) => p.cpu)) { problem.textContent = '人が1人以上必要です。'; return; }
    if (players.some((p) => !p.name)) { problem.textContent = '名前を入力してください。'; return; }
    if (new Set(players.map((p) => p.name)).size < players.length) { problem.textContent = '同じ名前があります。別の名前にしてください。'; return; }
    store.set('seats', seats);
    forgetLocal();
    play({ players, rules });
  }
  draw();
  page('setup', back(), h('h1', {}, 'この端末で遊ぶ'),
    h('p', {}, '1人でCPUと練習できます。2人以上なら、番が来た人に端末を渡しながら遊びます。通信は使いません。'),
    h('fieldset', {}, h('legend', {}, '人数（公式は4人）'),
      h('div', { class: 'seg' }, [3, 4, 5].map((n) => h('label', {}, h('input', { type: 'radio', name: 'count', id: `count-${n}`, checked: n === count, onchange: () => { count = n; draw(); } }), h('span', {}, `${n}人`))))),
    h('fieldset', {}, h('legend', {}, '席（上から順に番が回ります）'), list), cpuBox,
    h('fieldset', {}, h('legend', {}, 'ルール'), h('div', { class: 'choice' }, ruleLine, btn('変える', changeRules, 'small'))), problem,
    btn('はじめる', start, 'main big'));
}
const play = (options) => startLocal(app, options, { onQuit: home, openMenu: (rules) => openMenu('ホームへ戻る', '途中の状態は、この端末に保存されます。「続きから遊ぶ」で再開できます。', rules) });

// ---- それぞれの端末で遊ぶ ----

function onlineSetup(code = '') {
  const name = h('input', { type: 'text', id: 'my-name', maxlength: 10, autocomplete: 'nickname', value: store.get('name', ''), placeholder: '例：あき' });
  const room = h('input', { type: 'text', id: 'room-code', maxlength: 12, autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', value: code, placeholder: '8文字' });
  const problem = h('p', { class: 'problem', role: 'alert' });
  let busy = false;
  const go = (fn) => async () => {
    if (busy) return;
    if (!name.value.trim()) { problem.textContent = '名前を入力してください。'; name.focus(); return; }
    busy = true;
    problem.textContent = '';
    try {
      store.set('name', name.value.trim());
      const data = await fn(name.value.trim());
      enterRoom(data);
    } catch (e) { problem.textContent = e.message; } finally { busy = false; }
  };
  const join = [h('label', { for: 'room-code' }, '部屋番号'), room, btn('この部屋に入る', go((n) => joinRoom(room.value.trim(), n)), code ? 'main big' : 'plain big')];
  const create = [btn('新しい部屋を作る', go(createRoom), code ? 'plain big' : 'main big')];
  page('setup', back(), h('h1', {}, 'それぞれの端末で遊ぶ'),
    h('p', {}, '1人が部屋を作り、ほかの人は部屋番号かQRコードで入ります。本名は使わず、あだ名をおすすめします。'),
    h('div', { class: 'group' }, h('label', { for: 'my-name' }, 'あなたの名前（10文字まで）'), name), problem,
    h('div', { class: 'group' }, code ? join : create), h('div', { class: 'group' }, code ? create : join));
}

const ENDINGS = {
  removed: ['部屋から出ました', '部屋の主が席を外したか、自分で部屋を出ました。'],
  replaced: ['別の画面で開かれました', '同じ席が、別のタブや画面で開かれています。この画面で続けるには、ホームから部屋に戻ってください。'],
  closed: ['部屋が閉じました', '3時間操作がなかったか、全員が部屋を出ました。'],
  lost: ['部屋につながりません', '電波の状態を確かめてください。部屋がすでに閉じていることもあります。'],
};

function enterRoom(ticket) {
  let table = null;
  let state = null;
  let offline = false;
  let link = null;
  let leaving = false;

  page('setup', h('p', { class: 'wait' }, '部屋につないでいます…'));
  link = connect(ticket, {
    onState(msg) { state = msg; draw(); },
    onError(msg) { if (!msg.stale) ask('できませんでした', msg.article ? `${msg.message}（${msg.article}）` : msg.message, [['わかった', true, 'main']]); },
    onStatus(s) { offline = s === 'offline'; if (state) draw(); },
    onEnd(why) {
      table?.destroy();
      if (why === 'removed' || why === 'closed') forgetOnline();
      home();
      if (!leaving) ask(...ENDINGS[why], [['わかった', true, 'main']]);
    },
  });
  const leave = () => { leaving = true; link.send({ t: 'leave' }); setTimeout(() => { link.stop(); forgetOnline(); table?.destroy(); home(); }, 400); };

  function draw() {
    const { room, view } = state;
    if (!view) { lobby(); return; }
    table ??= createTable(app, {
      act: (a) => link.send({ t: 'act', seq: state.view.seq, a }),
      menu: async () => { if (await openMenu('部屋を出る', '途中で出ると、あなたの席はCPUが引き継ぎ、もう戻れません。', state.view.rules) === 'quit') leave(); },
      takeover: (p) => link.send({ t: 'takeover', id: state.room.players[p].id }),
    });
    table.show({ view, names: room.players.map((p) => p.name), seats: room.players, canNext: room.host === room.you, notice: offline ? '通信が切れました。つなぎ直しています…' : null });
  }

  function lobby() {
    const { room } = state;
    const isHost = room.host === room.you;
    const url = `${location.origin}${location.pathname}#join=${room.code}`;
    const enough = room.players.length >= 3;
    // 描き直しても、見ていた位置と操作していた場所を保つ
    const again = !!app.querySelector('.lobby');
    const top = window.scrollY;
    const focused = document.activeElement?.id;
    page('setup lobby',
      h('header', { class: 'bar' }, h('button', { type: 'button', class: 'icon', onclick: leave }, '部屋を出る')),
      offline ? h('p', { class: 'notice', role: 'alert' }, '通信が切れました。つなぎ直しています…') : null,
      h('h1', {}, '部屋番号'),
      h('p', { class: 'code' }, `${room.code.slice(0, 4)} ${room.code.slice(4)}`),
      h('div', { class: 'invite' }, qr(url), h('div', {}, h('p', {}, '一緒に遊ぶ人に、カメラでQRコードを読んでもらうか、リンクを送ってください。'), btn('リンクを送る', () => share(url)))),
      h('p', { class: 'sub' }, '部屋番号を知っている人はだれでも入れます。遊ぶ人以外には教えないでください。'),
      h('h2', {}, `集まった人（${room.players.length}人）`),
      h('ul', { class: 'people' }, room.players.map((p) => h('li', {}, p.id === room.host ? crownIcon() : null, h('b', {}, p.name),
        h('span', {}, p.id === room.you ? 'あなた' : p.online ? '' : '切断中'),
        isHost && p.id !== room.you ? btn('外す', () => link.send({ t: 'remove', id: p.id }), 'small') : null))),
      h('h2', {}, 'ルール'),
      h('div', { class: 'choice' }, h('p', { class: 'chosen' }, rulesText(room.rules)), isHost
        ? btn('変える', async () => { const rules = await pickRules(state.room.rules); if (rules) link.send({ t: 'setup', rules }); }, 'small', { id: 'change-rules' })
        : room.rules.length ? btn('説明を見る', () => openRules('local', room.rules), 'small', { id: 'read-rules' }) : null),
      isHost && room.players.some((p) => p.cpu) ? h('fieldset', {}, h('legend', {}, 'CPUの強さ'), levelPicker(room.cpu, (cpu) => link.send({ t: 'setup', cpu }), 'room-cpu')) : null,
      isHost ? h('div', { class: 'menu' },
        btn('CPUを加える', () => link.send({ t: 'addCpu' }), 'plain big', { disabled: room.players.length >= 5 }),
        btn(enough ? `${room.players.length}人ではじめる` : '3人以上ではじめられます', () => link.send({ t: 'start' }), 'main big', { disabled: !enough }),
        h('p', { class: 'sub' }, '公式は4人です。席順はくじ引きで決まり、始まると新しい人は入れません。'))
        : h('p', { class: 'wait' }, '部屋の主が始めるのを待っています。'));
    if (again) {
      window.scrollTo(0, top);
      if (focused) document.getElementById(focused)?.focus({ preventScroll: true });
    }
  }
}

async function share(url) {
  try {
    if (navigator.share) { await navigator.share({ title: 'はじめての大富豪', text: '大富豪で遊びましょう', url }); return; }
  } catch (e) { if (e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(url); await ask('リンクをコピーしました', 'メッセージなどに貼り付けて送ってください。', [['わかった', true, 'main']]); } catch { await ask('このリンクを送ってください', h('p', { class: 'url' }, url), [['わかった', true, 'main']]); }
}

function qr(text) {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
  const el = svg(`-4 -4 ${n + 8} ${n + 8}`, d, 'qr');
  el.removeAttribute('aria-hidden');
  el.setAttribute('role', 'img');
  el.setAttribute('aria-label', '部屋に入るためのQRコード');
  return el;
}

// ---- 起動 ----

async function boot() {
  home();
  online = await onlineAvailable();
  const invited = /^#join=([A-Za-z0-9-]{8,12})$/.exec(location.hash)?.[1];
  if (location.hash) history.replaceState(null, '', location.pathname); // 部屋番号を画面のURLに残さない
  if (!online) return;
  const saved = savedOnline();
  if (invited && saved?.code === invited.toUpperCase()) enterRoom(saved);
  else if (invited) onlineSetup(invited);
  else if (app.querySelector('.home')) home();
}
boot();
if ('serviceWorker' in navigator && window.top === window) navigator.serviceWorker.register('sw.js').catch(() => { /* なくても遊べる */ });
