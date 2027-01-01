/**
 * ¿Este navegador es WebKit? Safari de Mac y todos los de iPhone y iPad, que
 * usan el motor de Safari aunque se llamen Chrome o Firefox.
 * @param {{userAgent?: string, platform?: string, maxTouchPoints?: number}} [nav]
 * @return {boolean}
 */
export function esWebKit(nav = globalThis.navigator) {
    const ua = nav?.userAgent || '';
    if (/iPad|iPhone|iPod/.test(ua)) return true;
    if (nav?.platform === 'MacIntel' && nav.maxTouchPoints > 1) return true; // iPad haciéndose pasar por Mac
    return /Safari\//.test(ua) && !/Chrome|Chromium|CriOS|FxiOS|Android|Edg/.test(ua);
}
