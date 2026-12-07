import type { Deps } from '../ports';
import { keys } from '../store/keys';

const AVATAR_TTL_MS = 24 * 3_600_000;
const FAIL_TTL_MS = 10 * 60_000;

/** Remembers the display name for a uid (boards show stored names only). */
export async function rememberUser(deps: Deps): Promise<void> {
  const { userId: uid, username } = deps.ctx();
  if (uid === undefined || username === undefined) return;
  try {
    if ((await deps.kv.hGet(keys.user(uid), 'name')) !== username) await deps.kv.hSet(keys.user(uid), { name: username });
  } catch (e) {
    console.error('rememberUser failed', e);
  }
}

/** Snoovatar URL, cached 24 h in `u:{uid}` (`av`, `avAt`). Any failure gives undefined and caches nothing. */
export async function avatarFor(deps: Deps, uid: string, username: string | undefined): Promise<string | undefined> {
  try {
    const h = await deps.kv.hGetAll(keys.user(uid));
    const at = Number(h.avAt ?? 0);
    if (h.avAt !== undefined && deps.now() - at < AVATAR_TTL_MS) return h.av ? h.av : undefined;
    const name = username ?? h.name;
    if (name === undefined) return undefined;
    let url: string | undefined;
    try {
      url = await deps.reddit.snoovatar(name);
    } catch (e) {
      console.error('snoovatar failed', e);
      // Remember the failure briefly so an outage is not retried on every row.
      await deps.kv.hSet(keys.user(uid), { av: '', avAt: String(deps.now() - AVATAR_TTL_MS + FAIL_TTL_MS) });
      return undefined;
    }
    await deps.kv.hSet(keys.user(uid), { av: url ?? '', avAt: String(deps.now()) });
    return url;
  } catch (e) {
    console.error('snoovatar failed', e);
    return undefined;
  }
}

export async function nameOf(deps: Deps, uid: string): Promise<string> {
  return (await deps.kv.hGet(keys.user(uid), 'name')) ?? 'anon';
}
