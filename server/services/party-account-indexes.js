import { nameKey } from './party-accounts.js';

// Accounts created before identityKey was introduced must be populated before
// building its unique index. Guard each update so concurrent startups are safe.
export async function backfillPartyAccountIdentity(PartyAccount) {
  const collection = PartyAccount.collection;
  const cursor = collection.find({ identityKey: null }, { projection: { name: 1, nameKey: 1, gstin: 1 } }).batchSize(500);
  let updates = [];
  const flush = async () => {
    if (!updates.length) return;
    await collection.bulkWrite(updates, { ordered: false });
    updates = [];
  };
  for await (const account of cursor) {
    const key = account.nameKey || nameKey(account.name);
    if (!key) throw new Error('A party account has no name. Correct it before starting the server.');
    const identityKey = key + '|' + String(account.gstin || '').trim().toUpperCase();
    updates.push({ updateOne: { filter: { _id: account._id, identityKey: null }, update: { $set: { identityKey } } } });
    if (updates.length >= 500) await flush();
  }
  await flush();
}
