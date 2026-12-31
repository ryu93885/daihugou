// 対戦画面。渡された view（その人に見えてよい情報）だけをもとに描く。

import { SUITS, SUIT_MARKS, isJoker, power, rankAt, rankLabel, rankOf } from './engine/cards.js';
import { checkPlay, describeNeed, foulReasons, legalPlays, strengthOf } from './engine/plays.js';
import { RANKS, GAMES_PER_SET, contextOfView } from './engine/match.js';
import { chooseAction } from './engine/cpu.js';
import { ask, cardFace, crownIcon, h, playCards, settings, sheet, suitChip, suitIcon } from './dom.js';
import { FOUL_TEXT, announce, clearTitle, forecast, logLine, playName, san } from './explain.js';
import { openRules } from './rules.js';

const BANNER_MS = 2800;
const SEAT_MARK = [...SUITS, null]; // 5人目は無印の席

/**
 * api.act(action)  … 操作を審判へ送る
 * api.menu()       … メニューを開く
 * api.reveal() / api.cover() … 1台を回すとき、手札を見る・伏せる
 * api.takeover(p)  … 切断中の人を CPU に代える
 */
export function createTable(host, api) {
  let model = null;
  let selected = [];
  let seen = { game: '', i: -1 };
  let banners = [];
  let bannerTimer = 0;
  let flowed = null; // 流れた直後だけ見せる札
  let flowTimer = 0;
  let holding = false; // 最後の一手を見せてから結果に切り替える
  let holdTimer = 0;

  const root = h('main', { class: 'table' });
  const banner = h('div', { class: 'banner', role: 'status', 'aria-live': 'polite' });
  host.replaceChildren(root, banner);

  /** next: { view, names, seats:[{online,auto,goneFor}], canNext, cover:{name}|null, canCover, notice } */
  function show(next) {
    const { view } = next;
    const game = `${view.setNo}-${view.gameNo}`;
    const first = !model;
    if (game !== seen.game) { seen = { game, i: -1 }; selected = []; flowed = null; }
    const fresh = view.log.filter((e) => e.i > seen.i);
    seen.i = view.log.at(-1)?.i ?? seen.i;
    model = next;
    selected = selected.filter((c) => view.hand?.includes(c));
    if (view.phase === 'exchange' && view.exchange.duty?.role === 'lo' && !view.exchange.mine && !selected.length && view.hand) {
      selected = strongest(view);
    }
    if (first || !view.ranking) { holding = false; clearTimeout(holdTimer); } else if (fresh.length) {
      holding = true;
      holdTimer = setTimeout(() => { holding = false; clearBanners(); render(); }, 2800);
    }
    if (!first) notify(fresh);
    render();
  }

  function notify(events) {
    const { names } = model;
    const cleared = events.findLast((e) => e.t === 'clear');
    if (events.some((e) => e.t === 'play')) flowed = null;
    if (cleared) {
      const last = model.view.log.findLast((e) => e.t === 'play' && e.i < cleared.i);
      const after = model.view.log.some((e) => e.t === 'play' && e.i > cleared.i);
      if (last && !after) {
        flowed = { play: last.play, why: cleared.why };
        clearTimeout(flowTimer);
        flowTimer = setTimeout(() => { flowed = null; render(); }, 2600);
      }
    }
    const items = events.map((e) => announce(e, names)).filter(Boolean);
    const major = items.filter((x) => !x.minor);
    // 新しい出来事が起きたら前の知らせは打ち切り、画面の場面と食い違わないようにする
    if (major.length) { clearBanners(); banners = major; nextBanner(); }
    else if (items.length && !bannerTimer) { banners = items; nextBanner(); }
  }
  function clearBanners() { banners = []; clearTimeout(bannerTimer); bannerTimer = 0; banner.replaceChildren(); }
  function nextBanner() {
    const item = banners.shift();
    if (!item) { bannerTimer = 0; banner.replaceChildren(); return; }
    banner.replaceChildren(h('button', { type: 'button', class: item.minor ? 'minor' : '', onclick: () => openRules(item.rule, model?.view.rules) },
      h('strong', {}, item.title), h('span', {}, item.text), h('small', {}, `${item.art}・くわしく`)));
    bannerTimer = setTimeout(nextBanner, item.minor ? 1500 : BANNER_MS);
  }

  // ---- 全体 ----

  function render() {
    if (!model || !root.isConnected) return;
    const { view } = model;
    document.body.classList.toggle('revolution', view.reversed);
    const over = !!view.ranking && !holding;
    root.className = `table ${over ? 'is-over' : ''}`;
    root.replaceChildren(...[
      topBar(view),
      model.notice ? h('p', { class: 'notice', role: 'alert' }, model.notice) : null,
      over ? null : seatsRow(view),
      ...(over ? [results(view)] : [field(view), model.cover ? handoff() : bottom(view)]),
    ].filter(Boolean));
  }

  function topBar(view) {
    return h('header', { class: 'bar' },
      h('button', { type: 'button', class: 'icon', onclick: api.menu }, 'メニュー'),
      h('p', {}, `第${view.setNo}セット ${view.gameNo}/${GAMES_PER_SET}ゲーム`, view.rules.length ? h('small', {}, `公式＋ローカル${view.rules.length}つ`) : null),
      h('button', { type: 'button', class: 'icon', onclick: () => openRules(view.rules.length ? 'local' : undefined, view.rules) }, 'ルール'));
  }

  const className = (view, p) => {
    const i = view.lastRanking?.indexOf(p) ?? -1;
    return i < 0 ? '' : RANKS[view.n].names[i];
  };
  function status(view, p) {
    if (view.finished.includes(p)) return [`${view.finished.indexOf(p) + 1}位で上がり`, 'done'];
    if (view.fouls.includes(p)) return ['反則上がり', 'bad'];
    if (view.fallen === p) return ['都落ち', 'bad'];
    const seat = model.seats?.[p];
    if (seat && !seat.online) return [seat.auto ? 'CPUが代打ち' : '切断中', 'bad'];
    if (view.phase === 'exchange') {
      if (!view.exchange.players.includes(p)) return ['交換なし', ''];
      return view.exchange.done[p] ? ['用意できた', 'done'] : ['選んでいる', ''];
    }
    if (view.turn === p) return [view.step ? '選んでいる' : '出す番', 'turn'];
    return view.passed[p] ? ['パス', 'pass'] : ['', ''];
  }

  function seatsRow(view) {
    const start = view.me ?? view.spade;
    const order = [...Array(view.n).keys()].map((i) => (start + i) % view.n).filter((p) => p !== view.me);
    const narrow = order.length > 3;
    return h('section', { class: `seats n${order.length}`, 'aria-label': '席（左から順に番が回ります）' }, order.map((p) => {
      const [text, kind] = status(view, p);
      const seat = model.seats?.[p];
      const mark = SEAT_MARK[(p - view.spade + view.n) % view.n];
      return h('div', { class: `seat ${kind}` },
        h('p', { class: 'who' }, mark && !narrow ? suitIcon(mark) : null, h('b', {}, model.names[p])),
        h('p', { class: 'count' }, narrow ? mark && suitIcon(mark) : h('span', { class: 'back', 'aria-hidden': 'true' }), h('span', {}, h('b', {}, view.counts[p]), '枚'), h('span', { class: 'class' }, className(view, p))),
        h('p', { class: 'state' }, text),
        api.takeover && seat && !seat.online && !seat.auto && !view.ranking
          ? h('button', { type: 'button', class: 'btn small', onclick: () => api.takeover(p) }, 'CPUに代える') : null);
    }));
  }

  // ---- 場 ----

  /** 弱い順に並べた強さの表。場より弱い数字は薄くする。 */
  function powerBar(view) {
    const top = view.pile.at(-1)?.play;
    const floor = top ? strengthOf(top, view.reversed) : 0;
    const cells = [];
    for (let p = 3; p <= 16; p++) {
      const rank = rankAt(p, view.reversed);
      cells.push(h('li', { class: p <= floor ? 'low' : '' }, rank === 16 ? 'JK' : rankLabel(rank)));
    }
    return h('div', { class: 'power' }, h('span', {}, '弱'),
      h('ol', { 'aria-label': view.reversed ? '今は逆の強さ。右ほど強い' : '強さ。右ほど強い' }, cells), h('span', {}, '強'));
  }

  function field(view) {
    const top = view.pile.at(-1);
    let center;
    if (view.phase === 'exchange') center = h('p', { class: 'empty' }, 'カード交換', h('small', {}, '全員が決めたら、同時に交換します'));
    else if (top) center = h('div', { class: 'pile' }, playCards(top.play), h('p', {}, `${model.names[top.by]}：${playName(top.play, view.reversed)}`));
    else if (flowed) center = h('div', { class: 'pile flowed' }, playCards(flowed.play), h('p', {}, `${clearTitle(flowed.why)}${flowed.why === 'pass' ? '' : 'で流れました'}`));
    else center = h('p', { class: 'empty' }, '場は空です', h('small', {}, view.turn === null ? '' : `${san(model.names[view.turn])}が好きな出し方で始めます`));

    const trick = view.log.filter((e) => e.i >= view.trickStart && (e.t === 'play' || e.t === 'pass'));
    return h('section', { class: 'field', 'aria-label': '場' },
      powerBar(view),
      h('div', { class: 'tags' },
        view.revolution ? h('button', { type: 'button', class: 'tag rev', onclick: () => openRules('revolution', view.rules) }, '革命中') : null,
        view.back ? h('button', { type: 'button', class: 'tag rev', onclick: () => openRules('back11', view.rules) }, '11バック中') : null,
        view.lock ? h('button', { type: 'button', class: 'tag lock', onclick: () => openRules('lock', view.rules) }, suitChip(view.lock), top?.play.type === 'set' && view.lock.length < top.play.count ? '片縛り' : '縛り') : null),
      center,
      trick.length > 1 ? h('ol', { class: 'trail', 'aria-label': 'この場の流れ' }, trick.map((e) => h('li', {}, `${model.names[e.p]} `, e.t === 'pass' ? 'パス' : miniPlay(e.play)))) : null);
  }
  const miniPlay = (play) => h('b', {}, play.cards.map((c) => (isJoker(c) ? 'JK' : SUIT_MARKS[c[0]] + rankLabel(rankOf(c)))).join(' '));

  // ---- 自分の手札 ----

  function strongest(view) {
    return [...view.hand].sort((a, b) => power(rankOf(b), false) - power(rankOf(a), false)).slice(0, view.exchange.duty.count);
  }

  function toggle(card) {
    const { view } = model;
    const duty = view.exchange?.duty;
    if (selected.includes(card)) selected = selected.filter((c) => c !== card);
    else if (duty && selected.length >= duty.count) {
      // 交換では枚数が決まっているので、同じ強さの札か、先に選んだ札と入れ替える
      const same = selected.find((c) => rankOf(c) === rankOf(card)) ?? selected[0];
      selected = [...selected.filter((c) => c !== same), card];
    } else if (view.step && view.turn === view.me && selected.length >= view.step.count) selected = [...selected.slice(1), card];
    else selected = [...selected, card];
    render();
  }

  function bottom(view) {
    if (view.me === null) return h('section', { class: 'mine' });
    const [text, kind] = status(view, view.me);
    const mark = SEAT_MARK[(view.me - view.spade + view.n) % view.n];
    const out = view.finished.includes(view.me) || view.fouls.includes(view.me) || view.fallen === view.me;
    const ctx = contextOfView(view);
    const myTurn = view.turn === view.me;
    const plays = view.phase === 'play' && !view.passed[view.me] && !view.step ? legalPlays(view.hand, ctx) : [];
    const playable = new Set(plays.flatMap((p) => p.cards));
    if (view.hand.filter(isJoker).length === 2 && [...playable].some(isJoker)) view.hand.filter(isJoker).forEach((c) => playable.add(c));
    const duty = view.exchange?.duty;
    const dim = (card) => settings.guide && (duty ? duty.role === 'lo' && !canGive(view, card) : myTurn && !view.step && !playable.has(card));

    return h('section', { class: `mine ${kind}` },
      h('div', { class: 'me' },
        h('p', { class: 'who' }, mark ? suitIcon(mark) : null, h('b', {}, model.names[view.me]), h('small', {}, className(view, view.me))),
        h('p', { class: 'state' }, out ? text : myTurn ? 'あなたの番です' : text),
        model.canCover ? h('button', { type: 'button', class: 'btn small', onclick: api.cover }, '手札を伏せる') : null),
      h('div', { class: 'guide', 'aria-live': 'polite' }, out ? h('p', {}, 'このゲームはここまでです。ほかの人の順位が決まるのを待ちましょう。') : guide(view, ctx, plays, myTurn)),
      h('div', { class: `hand c${Math.ceil(view.hand.length / 2)}`, role: 'group', 'aria-label': '手札（右ほど強い）' }, view.hand.map((card) => cardFace(card, {
        tag: 'button', class: `${selected.includes(card) ? 'on' : ''} ${dim(card) ? 'dim' : ''}`,
        'aria-pressed': String(selected.includes(card)), onclick: () => toggle(card),
      }))),
      out ? null : buttons(view, ctx, plays, myTurn));
  }

  const canGive = (view, card) => {
    const floor = Math.min(...strongest(view).map((c) => rankOf(c)));
    return rankOf(card) >= floor;
  };

  function guide(view, ctx, plays, myTurn) {
    const lines = [];
    const line = (kind, text) => lines.push(h('p', { class: kind }, text));
    if (view.phase === 'exchange') {
      const { duty, mine } = view.exchange;
      if (!duty) line('', '平民はカード交換をしません。ほかの人を待ちましょう。');
      else if (mine) line('', 'ほかの人が決めるのを待っています。全員そろうと同時に交換します。');
      else if (duty.role === 'lo') {
        line('', `${san(model.names[duty.partner])}へ、いちばん強いカードから${duty.count}枚を渡します。`);
        line('sub', '自動で選びました。同じ強さなら、マークは選び直せます。');
      } else line('', `${san(model.names[duty.partner])}へ、好きなカードを${duty.count}枚渡します。`);
      return lines;
    }
    if (view.step && myTurn) {
      const { kind, count, to } = view.step;
      line('', kind === 'give7' ? `7渡し：${san(model.names[to])}に、${count}枚まで渡せます。` : `10捨て：いらないカードを${count}枚まで捨てられます。`);
      if (selected.length === view.hand.length) line(view.pile.at(-1).play.jokers ? 'warn' : 'good', view.pile.at(-1).play.jokers ? '手札がなくなると、反則上がりになります（ジョーカーを含む手）。' : 'これで手札がなくなり、上がりです。');
      else line('sub', kind === 'give7' ? '渡さなくてもかまいません。' : '捨てなくてもかまいません。');
      return lines;
    }
    if (selected.length) {
      const res = checkPlay(selected, ctx);
      if (res.ok || res.code === 'declare') {
        if (res.ok) forecast(res.play, ctx, view.hand).forEach(([kind, text]) => line(kind, text));
        else line('', 'このまま出すと、「同じ数字3枚」か「階段」かを選べます。');
        if (!lines.length) line('good', `${playName(res.play, view.reversed)}${res.play.type === 'run' ? 'を' : ''}出せます。`);
      } else line('warn', `${res.message}${res.article ? `（${res.article}）` : ''}`);
      if (!myTurn) line('sub', `今は${san(model.names[view.turn])}の番です。`);
      return lines;
    }
    if (myTurn) {
      line('', describeNeed(ctx));
      if (!plays.length) line('sub', '出せるカードがありません。パスしましょう。');
    } else if (view.passed[view.me]) line('', 'パスしたので、場が流れるまで出せません。');
    else line('', view.turn === null ? '' : `${san(model.names[view.turn])}の番です。`);
    const names = (cards) => cards.map((c) => (isJoker(c) ? 'ジョーカー' : SUIT_MARKS[c[0]] + rankLabel(rankOf(c)))).join('・');
    const got = view.handed.filter((t) => t.to === view.me && t.i >= view.prevTrickStart);
    if (got.length) line('sub', `7渡しで ${names(got.flatMap((t) => t.cards))} をもらいました。`);
    const myPlayed = view.log.some((e) => e.t === 'play' && e.p === view.me) || view.log[0]?.i > 0;
    if (view.traded.length && !myPlayed) {
      const text = (dir) => names(view.traded.filter((t) => t[dir] === view.me).flatMap((t) => t.cards));
      line('sub', `交換で ${text('from')} を渡し、${text('to')} をもらいました。`);
    }
    return lines;
  }

  function buttons(view, ctx, plays, myTurn) {
    if (view.phase === 'exchange') {
      const { duty, mine } = view.exchange;
      if (!duty || mine) return h('div', { class: 'actions' });
      return h('div', { class: 'actions' }, h('button', {
        type: 'button', class: 'btn main', disabled: selected.length !== duty.count, onclick: () => send({ type: 'give', cards: selected }),
      }, `この${duty.count}枚を渡す`));
    }
    if (view.step && myTurn) {
      const [no, yes] = view.step.kind === 'give7' ? ['渡さない', '渡す'] : ['捨てない', '捨てる'];
      return h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn plain', onclick: () => finishStep([]) }, no),
        settings.guide ? h('button', { type: 'button', class: 'btn plain', onclick: suggest }, 'おすすめ') : null,
        h('button', { type: 'button', class: 'btn main', disabled: !selected.length, onclick: () => finishStep(selected) }, selected.length ? `この${selected.length}枚を${yes}` : yes));
    }
    const ready = myTurn && ['declare', undefined].includes(checkPlay(selected, ctx).code);
    return h('div', { class: 'actions' },
      h('button', { type: 'button', class: `btn ${myTurn && !plays.length ? 'main' : 'plain'}`, disabled: !myTurn || !ctx.field, onclick: () => send({ type: 'pass' }) }, 'パス'),
      settings.guide ? h('button', { type: 'button', class: 'btn plain', disabled: !myTurn, onclick: suggest }, 'おすすめ') : null,
      h('button', { type: 'button', class: 'btn main', disabled: !ready, onclick: submit }, '出す'));
  }

  function suggest() {
    const a = chooseAction(model.view);
    if (a?.type === 'step' && !a.cards.length) ask(`おすすめは「${model.view.step.kind === 'give7' ? '渡さない' : '捨てない'}」です`, '残しておいたほうが、このあと出しやすくなります。', [['わかった', true, 'main']]);
    else if (a?.type === 'play' || a?.type === 'step') { selected = a.cards; render(); } else {
      ask('おすすめは「パス」です', '強いカードは、あとで使うために取っておくのも作戦です。', [['わかった', true, 'main']]);
    }
  }

  async function finishStep(cards) {
    const { view } = model;
    if (cards.length === view.hand.length && view.pile.at(-1).play.jokers) {
      const go = await ask('反則上がりになります', '最後に出した手がジョーカーを含むので、手札がなくなっても上がりと認められません（第60〜62条）。', [['やめておく', false, 'main'], ['それでもよい', true]]);
      if (!go || model.view !== view) return;
    }
    send({ type: 'step', cards });
  }

  async function submit() {
    const { view } = model;
    const ctx = contextOfView(view);
    let as;
    let res = checkPlay(selected, ctx);
    if (res.code === 'declare') {
      as = await ask('どちらの形で出しますか？', '数字1枚とジョーカー2枚は、2通りの読み方ができます（第21条）。', [
        [`${rankLabel(rankOf(selected.find((c) => !isJoker(c))))}の3枚`, 'set', 'main'], ['階段', 'run', 'main'], ['やめる', undefined]]);
      if (!as) return;
      res = checkPlay(selected, ctx, as);
    }
    if (!res.ok) return;
    const fouls = selected.length === view.hand.length ? foulReasons(res.play, view.reversed, view.rules) : [];
    if (fouls.length) {
      const go = await ask('反則上がりになります', [
        `最後の手が「${fouls.map((r) => FOUL_TEXT[r]).join('・')}」なので、上がりと認められません。順位は下から決まります（第60〜62条）。`,
        ctx.field ? 'パスすることもできます。' : '場が空なのでパスはできません（第16条）。'],
      [['やめておく', false, 'main'], ['それでも出す', true]]);
      if (!go) return;
    }
    if (model.view !== view) return; // 確認しているあいだに状況が変わった
    send({ type: 'play', cards: selected, as });
  }

  function send(action) {
    selected = [];
    api.act(action);
  }

  // ---- 1台を回すとき ----

  function handoff() {
    const { cover } = model;
    return h('section', { class: 'handoff' },
      h('p', {}, `端末を${san(cover.name)}に渡してください`),
      h('p', { class: 'sub' }, 'ほかの人は画面を見ないようにしましょう。'),
      h('button', { type: 'button', class: 'btn main big', onclick: api.reveal }, `${san(cover.name)}の手札を見る`));
  }

  // ---- 結果 ----

  function results(view) {
    const { names, points } = RANKS[view.n];
    const { gained, fouls, fallen } = view.results.at(-1);
    const final = view.phase === 'setEnd';
    const who = (p) => h('b', {}, model.names[p]);
    return h('section', { class: 'results' },
      h('h1', {}, final ? 'セット終了' : `${view.gameNo}ゲーム目の結果`),
      final ? h('ol', { class: 'podium' }, view.standings.map((p, i) => h('li', { class: i ? '' : 'first' }, h('span', {}, `${i + 1}位`), who(p), h('span', {}, `合計 ${view.scores[p]}点`)))) : null,
      final ? h('h2', {}, `${view.gameNo}ゲーム目の順位`) : null,
      h('ol', { class: 'ranking' }, view.ranking.map((p, i) => h('li', { class: i ? '' : 'first' },
        h('span', { class: 'title' }, i ? null : crownIcon(), names[i]), who(p),
        h('span', { class: 'why' }, fouls.includes(p) ? '反則上がり' : fallen === p ? '都落ち' : ''),
        h('span', { class: 'pt' }, `+${gained[p]}点`, h('small', {}, gained[p] > points[i] ? '最終ゲームの2点を含む' : `合計 ${view.scores[p]}点`))))),
      final ? h('p', { class: 'sub' }, '同点のときは、最後のゲームの順位が上の人が上位です（第79条の2）。伏せてあったブラインドカードは次のとおりです。') : nextNote(view, names),
      final ? h('span', { class: 'cards blind' }, view.blind.map((c) => cardFace(c))) : null,
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn plain', onclick: () => record(view) }, '札譜（全記録）'),
        model.canNext ? h('button', { type: 'button', class: 'btn main', onclick: () => send({ type: 'next' }) }, final ? '次のセットへ' : '次のゲームへ')
          : h('p', { class: 'sub' }, '部屋の主が次へ進めるのを待っています。')));
  }
  function nextNote(view, names) {
    const last = view.n - 1;
    const count = view.n === 3 ? 1 : 2;
    return h('p', { class: 'sub' }, `次のゲームは、${names[last]}（${model.names[view.ranking[last]]}）が${names[0]}（${model.names[view.ranking[0]]}）へ、いちばん強いカードを${count}枚渡してから始まります。`);
  }
  function record(view) {
    sheet((close) => [
      h('header', {}, h('h2', {}, '札譜（このゲームの全記録）'), h('button', { type: 'button', class: 'btn small', onclick: () => close() }, '閉じる')),
      h('ol', { class: 'record' }, view.log.map((e) => (e.t === 'play' ? h('li', {}, `${model.names[e.p]}：`, miniPlay(e.play)) : h('li', { class: e.t === 'pass' ? 'muted' : 'event' }, logLine(e, model.names)))).filter((li) => li.textContent)),
    ]);
  }

  function destroy() {
    clearBanners();
    clearTimeout(flowTimer);
    clearTimeout(holdTimer);
    document.body.classList.remove('revolution');
    host.replaceChildren();
    model = null;
  }
  /** 読み終わるまで次の手を待ってほしい時間（ミリ秒）。 */
  const readingTime = () => (bannerTimer && !banner.querySelector('.minor') ? (banners.length + 1) * BANNER_MS - 400 : 0);
  return { show, destroy, readingTime };
}
