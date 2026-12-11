// Android's back button, the same in every Blucos game (user, 2026-12-11: players on Android said it did nothing).
// COPIED into each game's www/ by blucos/tools/sync.py. Do not edit in a game repo: edit it in the blucos repo.
//
// Capacitor's App plugin swallows the back button unless the page listens for it, so a game without this file
// does nothing at all when it is pressed.
//
// The standard:
//   1. Something open on top (popup, sheet, menu, picker, viewer): back closes the topmost one, like its own close button.
//   2. On any other screen: back does what the on-screen back or home button does. A round in play is kept.
//   3. On the first screen with nothing open: a short "Press back again to exit", and a second press within
//      2.5 seconds closes the app.
//
//   BlucosBack.init({
//     back:  () => true,       // do 1 or 2 and return true; return false only on the first screen with nothing open.
//                              // While an animation or a popup that must be answered blocks it, do nothing and return true.
//     toast: text => {...},    // the game's own short message
//     lang:  () => 'ko',       // the game's current language
//   });
//
// Full-screen ads are their own Android screen and handle the button themselves. iOS has no back button: init does
// nothing there, nor in a browser. BlucosBack.press() runs one press anywhere, for tests; it returns 'back', 'ask' or 'exit'.
(function () {
  const TEXT = {
    en: 'Press back again to exit',
    ko: '한 번 더 누르면 종료돼요',
    ja: 'もう一度押すと終了します',
    'zh-Hans': '再按一次退出',
    'zh-Hant': '再按一次即可離開',
    de: 'Zum Beenden noch einmal drücken',
    es: 'Pulsa otra vez para salir',
    fr: 'Appuyez encore une fois pour quitter',
    it: 'Premi di nuovo per uscire',
    pt: 'Toque novamente para sair',
  };
  const WINDOW = 2500;
  let opts = null, asked = -Infinity;

  function text(lang) {
    const l = String(lang || 'en');
    if (TEXT[l]) return TEXT[l];
    if (/^zh/i.test(l)) return /hant|tw|hk|mo/i.test(l) ? TEXT['zh-Hant'] : TEXT['zh-Hans'];
    return TEXT[l.slice(0, 2).toLowerCase()] || TEXT.en;
  }
  function app() {
    const C = window.Capacitor;
    return (C && C.getPlatform && C.getPlatform() === 'android' && C.Plugins && C.Plugins.App) || null;
  }
  function press() {
    if (!opts) return 'back';
    let handled = true;                       // an error in the game must never close it
    try { handled = opts.back() !== false; } catch (e) { console.error(e); }
    if (handled) { asked = -Infinity; return 'back'; }
    const now = performance.now();
    if (now - asked < WINDOW) {
      asked = -Infinity;
      const A = app(); if (A) A.exitApp();
      return 'exit';
    }
    asked = now;
    opts.toast(text(opts.lang && opts.lang()));
    return 'ask';
  }
  function init(o) {
    const first = !opts;
    opts = o;
    const A = app();
    if (first && A) A.addListener('backButton', press);
  }
  window.BlucosBack = { init, press, text };
})();
