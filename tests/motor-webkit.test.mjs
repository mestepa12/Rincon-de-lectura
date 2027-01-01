import { test } from 'node:test';
import assert from 'node:assert/strict';
import { esWebKit } from '../motor-webkit.js';

const SI = {
    'Safari iPhone': { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.4 Mobile/15E148 Safari/604.1' },
    'Chrome iPhone': { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0 Mobile/15E148 Safari/604.1' },
    'app instalada en iPhone (sin «Safari»)': { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148' },
    'Chrome iPad en modo escritorio': { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140 Version/11.1.1 Safari/605.1.15', platform: 'MacIntel', maxTouchPoints: 5 },
    'Safari Mac': { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.4 Safari/605.1.15', platform: 'MacIntel', maxTouchPoints: 0 },
};
const NO = {
    'Chrome Mac': { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36', platform: 'MacIntel', maxTouchPoints: 0 },
    'Chrome Android': { userAgent: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36' },
    'Edge Windows': { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0', platform: 'Win32' },
    'Firefox Mac': { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:140.0) Gecko/20100101 Firefox/140.0', platform: 'MacIntel', maxTouchPoints: 0 },
    'sin navegador': {},
};
test('WebKit: Safari y todo lo de iPhone y iPad', () => { for (const [n, v] of Object.entries(SI)) assert.equal(esWebKit(v), true, n); });
test('no es WebKit', () => { for (const [n, v] of Object.entries(NO)) assert.equal(esWebKit(v), false, n); });
