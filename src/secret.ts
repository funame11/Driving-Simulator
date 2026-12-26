import { PLACES } from './lessons';

/** 合言葉つきのリンク（#open=…）を開いた端末にだけ出す場所。合言葉そのものは、ここに書かない */
const HIDDEN = 'route';
const HASH = '4c37ec14f476f6b310e9b8ce2b5540be4342d848be79551314d85b60f8f95653';
const KEY = 'driving-simulator:open';

const linked = () => /^#open=(.+)$/.exec(location.hash)?.[1];

async function matches(word: string) {
  // crypto.subtle は、https でない所では使えない
  const d = await crypto.subtle?.digest('SHA-256', new TextEncoder().encode(word));
  return !!d && [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('') === HASH;
}

/** 画面を作る前に呼ぶ。合言葉の合わない端末では、隠した場所を一覧から外す */
export async function applySecret() {
  let open = false;
  try {
    open = localStorage.getItem(KEY) === HASH;
  } catch {
    // 覚えておけない端末では、リンクから開いたときだけ出る
  }
  const word = linked();
  if (word) {
    if (await matches(word)) {
      open = true;
      try {
        localStorage.setItem(KEY, HASH);
      } catch {
        // 上と同じ
      }
    }
    // ページを人に送ったときに合言葉まで渡らないよう、アドレスから消す
    history.replaceState(null, '', location.pathname + location.search);
  }
  // 開いたままのページにリンクを入れたときも働くように
  addEventListener('hashchange', () => { if (linked()) location.reload(); });
  if (!open) PLACES.splice(PLACES.findIndex((p) => p.id === HIDDEN), 1);
}
