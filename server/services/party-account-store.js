import { PartyAccount } from '../models/PartyAccount.js';
import { supportsParty } from './party-accounts.js';

export async function resolvePartyAccount(id, side) {
  if (!/^[a-f\d]{24}$/i.test(String(id || ''))) return null;
  const account = await PartyAccount.findById(id).lean();
  return account && supportsParty(account, side) ? account : null;
}
