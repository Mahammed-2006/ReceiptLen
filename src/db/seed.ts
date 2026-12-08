import fs from 'fs';
import path from 'path';
import { db, workspaces, members } from './index';
import { ingestReceipt } from '../lib/agent/pipeline';
import { newId } from '../lib/agent/tools';

try {
  (process as { loadEnvFile?: () => void }).loadEnvFile?.();
} catch {
  // .env is optional in MOCK_MODE
}

async function seed() {
  process.env.MOCK_MODE = process.env.MOCK_MODE ?? 'true';

  const existing = db.select().from(workspaces).all();
  if (existing.length > 0) {
    console.log(`Database already has ${existing.length} workspace(s). Skipping seed.`);
    return;
  }

  const now = new Date().toISOString();
  const wsId = newId('ws');
  const mAsha = newId('mem');
  const mRavi = newId('mem');
  const mMaya = newId('mem');

  await db.insert(workspaces).values({
    id: wsId,
    name: 'Paris & Tahoe Offsite',
    baseCurrency: 'USD',
    retainImages: true,
    createdAt: now,
  });

  await db.insert(members).values([
    { id: mAsha, workspaceId: wsId, name: 'Asha', email: 'asha@receiptlens.dev', createdAt: now },
    { id: mRavi, workspaceId: wsId, name: 'Ravi', email: 'ravi@receiptlens.dev', createdAt: now },
    { id: mMaya, workspaceId: wsId, name: 'Maya', email: 'maya@receiptlens.dev', createdAt: now },
  ]);

  const fixturesPath = path.resolve(process.cwd(), 'fixtures/receipts.json');
  const fixtures = JSON.parse(fs.readFileSync(fixturesPath, 'utf8'));
  const payers = [mAsha, mRavi, mMaya];

  for (let i = 0; i < fixtures.length; i++) {
    const f = fixtures[i];
    const res = await ingestReceipt({
      workspaceId: wsId,
      paidByMemberId: payers[i % payers.length],
      sourceType: f.sourceType,
      rawText: f.rawText,
      fileName: f.id,
    });
    console.log(`Seeded fixture "${f.id}" -> ${res.receiptId} (${res.status}, flags=${res.flagsCount})`);
  }

  console.log(`Seed complete! Demo workspace ID: ${wsId}`);
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
