/*
Are the website's data files (public/data/*) built from the database as it is now?

The files are snapshots: they do not change when the database does. Each build stores the fingerprint of its database
in /data/data_manifest.json (utils/27_web_server_update/website_data.py); the server computes the fingerprint of the
live database. A page uses a file only when the two are equal.
*/

const MANIFEST = '/data/data_manifest.json'
const FINGERPRINT_API = '/api/databasefingerprint'

export type DataStatus = 'current' | 'outdated' | 'unknown'    // unknown = the server did not answer

export const DATA_STATUS_MESSAGE: Record<Exclude<DataStatus, 'current'>, string> = {
  outdated: 'The database was updated, but the data of this page was not yet. It is switched off until both match, '
    + 'so that you do not see outdated results. Please try again later.',
  unknown: 'The server could not confirm that the data of this page is up to date. Please try again.',
}

async function readJson(url: string) {
  const response = await fetch(url, { cache: 'no-store' })
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
  return response.json()
}

let checking: Promise<DataStatus> | null = null

/** Status of all data files; asked once per visit (again after "unknown"). */
export function dataStatus(): Promise<DataStatus> {
  checking ??= Promise.all([readJson(MANIFEST), readJson(FINGERPRINT_API)])
    .then(([manifest, live]): DataStatus => (manifest.database === live.fingerprint ? 'current' : 'outdated'))
    .catch((): DataStatus => { checking = null; return 'unknown' })
  return checking
}
