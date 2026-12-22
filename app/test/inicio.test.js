const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { iniciar } = require('../src/inicio');

const puertoLibre = () => new Promise((ok) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});

test('en modo local atiende solo a esta computadora y arranca sin datos', async (t) => {
  const PORT = String(await puertoLibre());
  const { servidor } = await iniciar({ OV_MODO: 'local', OV_CICLO: '2028', OV_USUARIO_LOCAL: 'ana@example.com', PORT });
  t.after(() => { servidor.close(); servidor.closeAllConnections(); });
  assert.equal(servidor.address().address, '127.0.0.1');
  assert.equal((await fetch(`http://127.0.0.1:${PORT}/salud`)).status, 200);
  assert.equal((await fetch(`http://127.0.0.1:${PORT}/`)).status, 403, 'nadie tiene accesos');
  const api = await fetch(`http://127.0.0.1:${PORT}/api/getEstado`, { method: 'POST', body: '{"args":[]}', headers: { 'content-type': 'application/json', 'x-ov': '1' } });
  assert.equal(api.status, 403, 'los métodos de src/metodos.js están publicados (si no, sería 404)');
  await assert.rejects(iniciar({ OV_MODO: 'local', OV_CICLO: '2028', OV_USUARIO_LOCAL: 'ana@example.com', PORT }), /EADDRINUSE/);
});

test('lo que se publica no usa nada de dev/', () => {
  const src = path.join(__dirname, '../src');
  for (const archivo of fs.readdirSync(src, { recursive: true }).filter((a) => a.endsWith('.js'))) {
    assert.doesNotMatch(fs.readFileSync(path.join(src, archivo), 'utf8'), /require\([^)]*dev\//, archivo);
  }
});
