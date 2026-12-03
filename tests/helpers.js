// Shared helpers for the API tests. Each test file runs in its own process,
// so it must set its environment variables before importing the server.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Points the server at a throw-away SQLite file. Call before any import. */
export function useTempDatabase(prefix = 'zonestore-test-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  process.env.SQLITE_PATH = path.join(dir, 'test.db');
  return dir;
}

/** Initialises the database and starts the API on a random port. */
export async function startServer() {
  const db = await import('../server/db-adapter.js');
  const { createApp } = await import('../server/app.js');
  await db.initDb();
  const app = createApp();
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  return {
    db,
    baseUrl,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

export function makeClient(baseUrl) {
  const request = async function request(method, url, { token, body, raw = false } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    let payload;
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const response = await fetch(baseUrl + url, { method, headers, body: payload });
    const contentType = response.headers.get('content-type') || '';
    const data = raw
      ? Buffer.from(await response.arrayBuffer())
      : contentType.includes('application/json')
        ? await response.json()
        : await response.text();
    return { status: response.status, data, headers: response.headers };
  };
  request.baseUrl = baseUrl;
  return request;
}

export const ADMIN_EMAIL = 'owner@test.local';
export const ADMIN_PASSWORD = 'Str0ng-Test-Pass!';
export const KNOWN_DEFAULT_PASSWORD = 'ZoneStore2026!';

export async function loginAsAdmin(request) {
  const { status, data } = await request('POST', '/api/auth/login', {
    body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
  });
  if (status !== 200) throw new Error(`Admin login failed (${status}): ${JSON.stringify(data)}`);
  return data.token;
}

export function zipWithBackup(payload) {
  // Built with the same library the server uses for exports.
  return import('adm-zip').then(({ default: AdmZip }) => {
    const zip = new AdmZip();
    zip.addFile('zonestore-backup.json', Buffer.from(JSON.stringify(payload), 'utf8'));
    return zip.toBuffer();
  });
}

export async function postZip(request, url, token, buffer) {
  const form = new FormData();
  form.append('file', new Blob([buffer]), 'backup.zip');
  const response = await fetch(request.baseUrl + url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  return { status: response.status, data: await response.json() };
}
