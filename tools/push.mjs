// 확인하지 않은 공지(알림장·애경사·공지) 알림 보내기 — GitHub Actions가 1시간마다 실행
// 필요한 비밀 값(GitHub 저장소 Settings > Secrets): FIREBASE_SA(서비스 계정 JSON), VAPID_PRIVATE
// 공개 키는 club.js의 vapid 값을 읽는다.
import crypto from 'node:crypto';
import fs from 'node:fs';

const PROJECT = 'kd41-alumni';
const APP_NAME = '교동초 41회 동창회';
const QUIET_FROM = 22, QUIET_TO = 8;      // 그 휴대폰 시간으로 밤 10시~아침 8시에는 보내지 않음
const GAP = 50 * 60 * 1000;                // 같은 휴대폰에는 50분 안에 다시 보내지 않음
const LOOKBACK = 7 * 864e5;                // 알림 받기를 켜기 7일 전부터 올라온 공지까지만

const SA = process.env.FIREBASE_SA, VPRIV = process.env.VAPID_PRIVATE;
if (!SA || !VPRIV) { console.log('비밀 값(FIREBASE_SA, VAPID_PRIVATE)이 아직 없어서 건너뜀'); process.exit(0); }
const webpush = (await import('web-push')).default;
const VPUB = (fs.readFileSync(new URL('../club.js', import.meta.url), 'utf8').match(/vapid:\s*"([^"]+)"/) || [])[1];
webpush.setVapidDetails('https://koalla-glitch.github.io/kd41/', VPUB, VPRIV);

// 통신이 잠깐 끊기거나 서버가 잠깐 멈추면(5xx) 2초, 6초, 15초 뒤에 다시 해 본다. 한도 초과(429)는 다시 해도 소용없으니 그대로 둔다
const WAIT = [2000, 6000, 15000];
const fetch = async (url, opt) => {
  for (let i = 0; ; i++) {
    let r, err;
    try { r = await globalThis.fetch(url, { ...opt, signal: AbortSignal.timeout(20000) }); } catch (e) { err = e; }
    if (r && r.status < 500) return r;
    if (i >= WAIT.length) { if (err) throw err; return r; }
    console.log(`통신이 끊겨 다시 해 봄 ${i + 1}번째 (${err ? err.cause?.code || err.message : r.status})`);
    await new Promise(f => setTimeout(f, WAIT[i]));
  }
};

const b64u = b => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function token() {
  const k = JSON.parse(SA), now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64u(JSON.stringify({ iss: k.client_email, scope: 'https://www.googleapis.com/auth/datastore', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const sig = b64u(crypto.sign('RSA-SHA256', Buffer.from(head + '.' + body), k.private_key));
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: head + '.' + body + '.' + sig }) });
  const j = await r.json(); if (!j.access_token) throw new Error('토큰 실패: ' + JSON.stringify(j)); return j.access_token;
}
const BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/`;
const val = f => !f ? undefined : 'stringValue' in f ? f.stringValue : 'integerValue' in f ? Number(f.integerValue) : 'doubleValue' in f ? f.doubleValue
  : 'booleanValue' in f ? f.booleanValue : 'arrayValue' in f ? (f.arrayValue.values || []).map(val) : null;
const plain = d => ({ id: d.name.split('/').pop(), ...Object.fromEntries(Object.entries(d.fields || {}).map(([k, f]) => [k, val(f)])) });

(async () => {
  const T = await token(), H = { authorization: 'Bearer ' + T };
  const list = async (c, mask) => { const out = []; let p = '';
    do { const q = new URLSearchParams({ pageSize: '300' }); (mask || []).forEach(m => q.append('mask.fieldPaths', m)); if (p) q.set('pageToken', p);
      const r = await (await fetch(BASE + c + '?' + q, { headers: H })).json(); if (r.error) throw new Error(c + ': ' + r.error.message);
      out.push(...(r.documents || []).map(plain)); p = r.nextPageToken || ''; } while (p);
    return out; };
  // 앱의 확인 표시와 같은 열쇠: 공지 id(+#수정번호), 알림장·애경사는 b:id(+#수정번호)
  const items = [
    // '수정 내용을 회원에게 다시 알림'으로 수정번호(rev)가 오르면 열쇠가 바뀌어 다시 '확인 안 함'이 되고, 기준 시각은 수정한 때
    ...(await list('notices', ['title', 'createdAt', 'updatedAt', 'rev', 'push'])).filter(n => n.push !== false).map(n => ({ key: n.id + (n.rev ? '#' + n.rev : ''), title: (n.rev ? '[수정] ' : '') + (n.title || '공지'), at: n.rev ? Math.max(n.createdAt || 0, n.updatedAt || 0) : (n.createdAt || 0) })),
    ...(await list('board', ['title', 'createdAt', 'updatedAt', 'rev', 'push'])).filter(p => p.push !== false).map(p => ({ key: 'b:' + p.id + (p.rev ? '#' + p.rev : ''), title: (p.rev ? '[수정] ' : '') + (p.title || '알림장'), at: p.rev ? Math.max(p.createdAt || 0, p.updatedAt || 0) : (p.createdAt || 0) })),
  ].sort((a, b) => b.at - a.at);
  // 쪽지: 하루 남짓 사이에 온 것만 보고, 내용은 읽지 않는다(누구에게 언제 왔는지만). 회원에게 숨긴 동안은 자기에게 보낸 시험 쪽지만 알림
  const notes = {};
  try {
    const st = await (await fetch(BASE + 'settings/main?mask.fieldPaths=games', { headers: H })).json(), shown = st.fields?.games?.mapValue?.fields?.notes?.booleanValue === true;
    const r = await (await fetch(BASE.slice(0, -1) + ':runQuery', { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'notes' }],
      select: { fields: ['to', 'from', 'at', 'read'].map(f => ({ fieldPath: f })) }, where: { fieldFilter: { field: { fieldPath: 'at' }, op: 'GREATER_THAN', value: { integerValue: String(Date.now() - 26 * 3600000) } } } } }) })).json();
    if (!Array.isArray(r) || r.some(x => x.error)) throw new Error('쪽지 목록을 읽지 못함');
    for (const x of r) if (x.document) { const n = plain(x.document); if (!n.read && (shown || n.to === n.from)) (notes[n.to] = notes[n.to] || []).push(n.at); }
  } catch (e) { console.log(e.message); }
  const subs = await list('push');
  const now = Date.now(); let sent = 0, noted = 0, skipped = 0, gone = 0;
  for (const s of subs) {
    try {
      let h = 12; try { h = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: s.tz || 'Asia/Seoul' }).format(now)); } catch {}
      if (h >= QUIET_FROM || h < QUIET_TO) { skipped++; continue; }
      const nt = (s.memberId && notes[s.memberId] || []).filter(a => a > (s.noteAt || 0));
      if (nt.length) {
        await webpush.sendNotification(JSON.parse(s.sub), JSON.stringify({ title: APP_NAME, body: `📬 친구가 남긴 쪽지가 ${nt.length > 1 ? nt.length + '개 ' : ''}있어요. 눌러서 읽어 보세요.`, tag: 'kd-note', count: nt.length }), { TTL: 36000 });
        await fetch(BASE + 'push/' + s.id + '?updateMask.fieldPaths=noteAt', { method: 'PATCH', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ fields: { noteAt: { integerValue: String(Math.max(...nt)) } } }) });
        noted++;
      }
      if (s.lastSent && now - s.lastSent < GAP) { skipped++; continue; }
      const reads = new Set(s.reads || []), from = (s.subAt || now) - LOOKBACK;
      const un = items.filter(i => i.at >= from && !reads.has(i.key));
      if (!un.length) continue;
      // 공지마다 알림 하나씩(최대 5개) → 갤럭시 앱 아이콘에 알림 개수가 숫자로 나옴
      const payload = JSON.stringify({ title: `${APP_NAME} 확인하지 않은 공지`, count: un.length, items: un.slice(0, 5).map(i => ({ k: i.key, t: i.title.slice(0, 80) })), url: './' });
      await webpush.sendNotification(JSON.parse(s.sub), payload, { TTL: 3000 });
      await fetch(BASE + 'push/' + s.id + '?updateMask.fieldPaths=lastSent', { method: 'PATCH', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ fields: { lastSent: { integerValue: String(now) } } }) });
      sent++;
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) { await fetch(BASE + 'push/' + s.id, { method: 'DELETE', headers: H }); gone++; }
      else console.log('보내기 실패', s.id.slice(0, 6), e.statusCode || '', (e.body || e.message || '').toString().slice(0, 120));
    }
  }
  console.log(`등록된 휴대폰 ${subs.length}대 · 보냄 ${sent} · 쪽지 알림 ${noted} · 쉬는 시간/간격으로 건너뜀 ${skipped} · 끊긴 등록 지움 ${gone}`);
})().catch(e => { console.error(e.message || e); process.exit(1); });
