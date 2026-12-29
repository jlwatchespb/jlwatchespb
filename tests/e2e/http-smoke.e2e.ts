import assert from 'node:assert/strict';

async function smoke() {
  const base = (process.env.SMOKE_BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
  const bypass = process.env.VERCEL_PROTECTION_BYPASS;
  const headers = bypass ? { 'x-vercel-protection-bypass': bypass } : undefined;
  for (const [route, status] of [
    ['voice/process', 404],
    ['voice/transcribe', 404],
    ['operations/reverse', 401],
  ] as const) {
    const response = await fetch(`${base}/api/${route}`, { headers, method: 'POST', redirect: 'manual' });
    assert.equal(response.status, status, route);
  }
}

void smoke();
