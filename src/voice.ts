/** ナビの読み上げ。端末に入っている日本語の声だけを使い、文章を外へ送らない */
export class Voice {
  volume = 0.7;
  on = true;

  private get speech(): SpeechSynthesis | null {
    return typeof speechSynthesis === 'undefined' ? null : speechSynthesis;
  }

  constructor() {
    this.speech?.getVoices(); // 声の一覧は、一度たずねてから届く端末がある
  }

  /** 画面を押したときに一度鳴らしておかないと、あとで話せない端末がある */
  wake() {
    const { speech } = this;
    if (!speech || !this.on || speech.speaking) return;
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    speech.speak(u);
  }

  say(text: string) {
    const { speech } = this;
    if (!speech || !this.on || !this.volume || !text) return;
    const voice = speech.getVoices().find((v) => v.lang.startsWith('ja') && v.localService);
    if (!voice) return;
    speech.cancel(); // 前の案内が残っていたら、新しいほうを優先する
    const u = new SpeechSynthesisUtterance(text);
    u.voice = voice;
    u.lang = voice.lang;
    u.rate = 1.08;
    u.volume = Math.min(1, this.volume * 1.2);
    speech.speak(u);
  }

  stop() {
    this.speech?.cancel();
  }
}
