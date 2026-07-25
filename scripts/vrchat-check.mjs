// Safe, credential-free probe using node:https (works on old Node).
import https from 'node:https';
import tls from 'node:tls';
import fs from 'node:fs';
const UA = 'VRChatWorldOrganizer/1.0 (local personal tool)';
console.log('node', process.version);

const caPem = fs.readFileSync(new URL('../data/corp-ca.pem', import.meta.url), 'utf8');
const agent = new https.Agent({ ca: [...tls.rootCertificates, caPem] });

function get(path) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      { host: 'api.vrchat.cloud', path: '/api/1' + path, method: 'GET', agent, headers: { 'User-Agent': UA, Accept: 'application/json' } },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => resolve({ status: res.statusCode, setCookie: res.headers['set-cookie'], body: data }));
      }
    );
    req.on('error', reject);
    req.setTimeout(10000, () => req.destroy(new Error('timeout after 10s')));
    req.end();
  });
}

try {
  const r = await get('/config'); // TLS verification ON (default)
  console.log('SECURE config status:', r.status, '| bytes:', r.body.length);
  console.log('set-cookie is array:', Array.isArray(r.setCookie), '| count:', r.setCookie ? r.setCookie.length : 0);
} catch (e) {
  console.log('SECURE ERROR:', e.message, e.code || '');
}
