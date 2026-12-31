// 審判の記録（log）を、初めての人に伝わる言葉へ直す。

import { cardLabel, rankLabel, rankAt } from './engine/cards.js';
import { effectsOf, foulReasons, lockLabel, newLock, onlyFoulFinishes, strengthOf, typeName } from './engine/plays.js';

/** 呼びかけ用の名前。CPU と「あなた」には「さん」を付けない。 */
export const san = (name) => (name === 'あなた' || name.startsWith('CPU') ? name : `${name}さん`);

export const FOUL_TEXT = {
  two: '2を含む手', three: '強さが逆のときに3を含む手', joker: 'ジョーカーを含む手', eight: '8切りになる手', spade3: '♠3の1枚',
};
const CLEAR = {
  eight: { title: '8切り', text: '8だけの出し方なので、場がすぐに流れました。', art: '第44〜46条', rule: 'eight' },
  run8: { title: '階段の8切り', text: '8を含む階段なので、場がすぐに流れました。', art: 'ローカルルール', rule: 'run8' },
  skip: { title: '5飛ばし', text: 'ほかの全員の番を飛ばしたので、場が流れました。', art: 'ローカルルール', rule: 'skip5' },
  spade3: { title: 'スペ3返し', text: '1枚のジョーカーを♠3で返し、場が流れました。', art: '第39〜42条', rule: 'spade3' },
  six: { title: 'シックスカード', text: 'これより強い6枚はないので、場が流れました。', art: '第22条の2', rule: 'joker' },
  jokerPair: { title: 'ジョーカー2枚', text: 'これより強いペアはないので、場が流れました。', art: '第17条', rule: 'joker' },
  topRun: { title: '最強の階段', text: 'ジョーカーが一番上の階段より強いものはないので、場が流れました。', art: '第38条の2', rule: 'joker' },
  pass: { title: '場が流れました', text: '最後に出した人以外、全員がパスしました。', art: '第17条', rule: 'pass', minor: true },
};
export const clearTitle = (why) => CLEAR[why].title;

/** 特別な出来事なら { title, text, art, rule } を返す。ふつうの出し・パスは null。 */
export function announce(e, names) {
  const who = san(names[e.p] ?? '');
  switch (e.t) {
    case 'clear': {
      const after = e.back ? '11バックは終わりです。' : '';
      return { ...CLEAR[e.why], text: e.why === 'pass' ? `${after}次は${who}から` : `${CLEAR[e.why].text}${after}次は${who}からです。` };
    }
    case 'back': return { title: '11バック', text: e.on ? '場が流れるまで、数字の強さが逆になります。3がいちばん強く、2がいちばん弱くなります。' : '革命中なので、場が流れるまで、ふつうの強さに戻ります。', art: 'ローカルルール', rule: 'back11' };
    case 'skip': return { title: '5飛ばし', text: `${e.ps.map((p) => san(names[p])).join('と')}の番を飛ばしました。`, art: 'ローカルルール', rule: 'skip5' };
    case 'hand': return { title: '7渡し', text: `${who}が、${san(names[e.to])}に${e.count}枚渡しました。`, art: 'ローカルルール', rule: 'give7' };
    case 'drop': return { title: '10捨て', text: `${who}が ${e.cards.map(cardLabel).join('・')} を捨てました。`, art: 'ローカルルール', rule: 'drop10' };
    case 'lock': return e.half ? { title: `${lockLabel(e.suits)} 片縛り`, text: `マークの一部が続いたので、場が流れるまで${lockLabel(e.suits)}を含む組しか出せません。`, art: 'ローカルルール', rule: 'halfLock' } : { title: `${lockLabel(e.suits)} 縛り`, text: `同じマークが続いたので、場が流れるまで${lockLabel(e.suits)}しか出せません。`, art: '第54・55条', rule: 'lock' };
    case 'revolution': return e.on
      ? { title: '革命', text: '数字の強さが逆になりました。3がいちばん強く、2がいちばん弱くなります。', art: '第48〜51条', rule: 'revolution' }
      : { title: '革命返し', text: '強さが元に戻りました。', art: '第52条', rule: 'revolution' };
    case 'finish': return { title: '上がり', text: `${who}が手札を出し切りました。`, art: '第12条', rule: 'rank' };
    case 'foul': return { title: '反則上がり', text: `${who}は${e.reasons.map((r) => FOUL_TEXT[r]).join('・')}で終えたので、上がりになりません。`, art: '第59〜62条', rule: 'foul' };
    case 'fallen': return { title: '都落ち', text: `前回1位の${who}より先に、ほかの人が上がりました。${who}はここで抜けます。`, art: '第65条の2', rule: 'fall' };
    case 'start': return e.why === 'spade'
      ? { title: 'ゲーム開始', text: `♠の席の${who}から`, art: '第13条', rule: 'flow', minor: true }
      : { title: 'ゲーム開始', text: `前回最下位の${who}から`, art: '第13条', rule: 'flow', minor: true };
    default: return null;
  }
}

/** 札譜の1行。 */
export function logLine(e, names) {
  if (e.t === 'pass') return `${names[e.p]}：パス`;
  const a = announce(e, names);
  if (!a) return null;
  if (e.t === 'hand') return `― ${a.title}：${names[e.p]}から${names[e.to]}へ${e.count}枚`;
  if (e.t === 'drop') return `― ${a.title}：${e.cards.map(cardLabel).join(' ')}`;
  return `― ${a.title}`;
}

/** 選んだ手を出すと何が起きるか。good / warn の配列。 */
export function forecast(play, ctx, hand) {
  const out = [];
  const rest = hand.filter((c) => !play.cards.includes(c));
  const effects = effectsOf(play, ctx);
  if (play.jokers && play.type === 'run') out.push(['good', `${play.slots.map((s) => rankLabel(s.rank)).join('-')} の階段として扱います。`]);
  if (effects.revolution) out.push(['good', ctx.revolution ? 'もう一度革命になり、今とは逆の強さになります。' : '革命が起き、数字の強さが逆になります。']);
  if (effects.back) out.push(['good', `11バックで、場が流れるまで${ctx.revolution ? 'ふつうの強さに戻ります' : '数字の強さが逆になります'}。`]);
  if (effects.skip) out.push(['good', `5飛ばしで、次の${effects.skip}人の番を飛ばします。`]);
  if (effects.clear) out.push(['good', `${CLEAR[effects.clear].title}で場が流れ${rest.length ? '、続けてもう一度出せます' : 'ます'}。`]);
  else if (!ctx.lock) {
    const lock = newLock(play, ctx.field, ctx.rules);
    if (lock) out.push(['good', `${lockLabel(lock)}で${lock.length < play.suits.length ? '片縛り' : '縛り'}になります。`]);
  }
  if (effects.step && rest.length) {
    const count = Math.min(play.count, rest.length);
    out.push(['good', effects.step === 'give7' ? `出したあと、${count}枚まで次の人に渡せます。` : `出したあと、${count}枚まで捨てられます。`]);
  }
  if (!rest.length) {
    const fouls = foulReasons(play, ctx.revolution, ctx.rules);
    out.push(fouls.length ? ['warn', `反則上がりになります（${fouls.map((r) => FOUL_TEXT[r]).join('・')}）。`] : ['good', 'これで上がりです。']);
  } else if (!effects.step && onlyFoulFinishes(rest, effects.revolution ? !ctx.base : ctx.base, ctx.players, ctx.rules)) {
    out.push(['warn', 'これを出すと、残りの手札では正しく上がれません。']);
  }
  return out;
}
export const playName = (play, revolution) => (play.type === 'run'
  ? `${rankLabel(rankAt(strengthOf(play, revolution), revolution))}からの${typeName(play)}`
  : `${rankLabel(play.rank)}を${play.count}枚`);
