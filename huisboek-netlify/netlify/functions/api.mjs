/* Huisboek: Netlify Function die alle /api/*-verzoeken afhandelt.
   Gegevens staan in Netlify Blobs (store "huisboek", regio Frankfurt). */
import { getStore } from '@netlify/blobs';
import { createApi, parseInitialUsers } from '../lib/core.mjs';

const KEY = 'state';
const store = () => getStore({ name: 'huisboek', region: 'eu-central-1', consistency: 'strong' });

const storage = {
  async read() {
    const entry = await store().getWithMetadata(KEY, { type: 'json', consistency: 'strong' });
    return entry ? { state: entry.data, etag: entry.etag } : null;
  },
  async write(state, etag) {
    const opts = etag ? { onlyIfMatch: etag } : { onlyIfNew: true };
    const { modified } = await store().setJSON(KEY, state, opts);
    return modified;
  },
};

const handle = createApi({
  storage,
  initialUsers: () => parseInitialUsers(process.env.HUISBOEK_USERS),
});

export default async (req, context) => handle(req, { ip: context.ip });

export const config = { path: '/api/*' };
