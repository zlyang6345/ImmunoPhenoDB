/*
Address of a generated data file (public/data/*), with its SHA-256 as the version: "/data/cell_lineage.json?v=453f16a6e3be".

Why: nginx sends these files without a caching rule, so a browser may keep showing its old copy after an update.
The small <file>.sha256 next to each file is always read fresh; a changed file gets a new address and is downloaded
again, an unchanged one can still come from the browser's cache.
*/

const VERSION_LENGTH = 12      // first characters of the SHA-256: enough to tell two versions apart

/** `path` with "?v=<start of its SHA-256>"; `path` itself if the checksum file cannot be read.

Parameters: path, e.g. "/data/cell_lineage.json" (its checksum: "/data/cell_lineage.json.sha256", "<hash>  <file name>")
Returns: Promise<string> */
export async function versionedUrl(path: string): Promise<string> {
  try {
    const response = await fetch(`${path}.sha256`, { cache: 'no-store' })
    const hash = (await response.text()).trim().split(/\s+/)[0]
    // a missing file is answered with index.html (see nginx/default.conf), so check that this is a SHA-256
    return /^[0-9a-f]{64}$/.test(hash) ? `${path}?v=${hash.slice(0, VERSION_LENGTH)}` : path
  } catch {
    return path
  }
}
