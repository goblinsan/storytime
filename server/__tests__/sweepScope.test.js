/**
 * The operator's agent runs with the operator's tools on the operator's
 * machine, so its sweep takes up requests only in universes the operator
 * owns. Once other people have accounts, what they write in their own
 * universes would otherwise be instructions to it.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const connectionString = process.env.CONTESORA_TEST_DATABASE_URL || process.env.STORYTIME_TEST_DATABASE_URL;
if (!connectionString) throw new Error('CONTESORA_TEST_DATABASE_URL is not set.');
process.env.CONTESORA_DATABASE_URL = connectionString;

let db; let accounts; let sweepCandidates;
const universe = async (title) => {
  const id = randomUUID();
  await db.run("INSERT INTO stories (id, title, type) VALUES (?, ?, 'universe')", id, title);
  return id;
};
const request = async (projectId) => {
  const id = randomUUID();
  await db.run(`INSERT INTO generated_drafts (id, project_id, artifact_type, status, payload, created_at, updated_at)
    VALUES (?, ?, 'character_canon_request', 'generated', '{}'::jsonb, now() - interval '1 minute', now() - interval '1 minute')`, id, projectId);
  return id;
};

beforeAll(async () => {
  db = await import('../db.js');
  await db.migrate();
  await db.run('TRUNCATE stories CASCADE');
  await db.run('DELETE FROM accounts WHERE NOT is_operator');
  accounts = await import('../accounts.js');
  ({ sweepCandidates } = await import('../routes/generatedDrafts.js'));
});

afterAll(async () => {
  await db.run('TRUNCATE stories CASCADE');
  await db.run('DELETE FROM accounts WHERE NOT is_operator');
  await db.close();
});

describe("the operator's sweep", () => {
  it('takes up requests in the operator’s universes and never in anyone else’s', async () => {
    const operator = await accounts.operatorAccount();
    const friend = await accounts.ensureAccount('friend@example.com');
    const mine = await universe('Mine');
    const theirs = await universe('Theirs');
    const shared = await universe('Shared with the operator');
    await accounts.addMember(mine, operator.id, 'owner');
    await accounts.addMember(theirs, friend.id, 'owner');
    await accounts.addMember(shared, friend.id, 'owner');
    await accounts.addMember(shared, operator.id, 'member');
    const inMine = await request(mine);
    const inTheirs = await request(theirs);
    const inShared = await request(shared);

    const picked = (await sweepCandidates({ limit: 50 })).map((r) => r.id);
    expect(picked).toContain(inMine);
    expect(picked).not.toContain(inTheirs);
    expect(picked).not.toContain(inShared);
  });

  it("takes up a universe nobody owns yet: only the operator's own instance makes those", async () => {
    const fresh = await universe("Made on the operator's instance a moment ago");
    const id = await request(fresh);
    expect((await sweepCandidates({ limit: 50 })).map((r) => r.id)).toContain(id);
  });
});
