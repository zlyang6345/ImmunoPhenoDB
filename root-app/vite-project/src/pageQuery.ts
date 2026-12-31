/*
What a page was opened with, in its address: "/search?target=CL:0000542&background=CL:0000113".
The Cell Ontology page opens the other pages this way, and such an address can be shared with a colleague.
*/

export interface PageQuery { target: string[]; background: string[]; antibody: string[]; tissue: string[] }

export const EMPTY_QUERY: PageQuery = { target: [], background: [], antibody: [], tissue: [] }
const KEYS = Object.keys(EMPTY_QUERY) as (keyof PageQuery)[]
const SEPARATOR = ','

/** The lists in the address of the current page; empty where it has none. */
export function readPageQuery(): PageQuery {
  const parameters = new URLSearchParams(window.location.search)
  return Object.fromEntries(KEYS.map((key) => [key, (parameters.get(key) ?? '').split(SEPARATOR).filter(Boolean)])) as unknown as PageQuery
}

/** Address of `path` with these lists, e.g. pageLink('/search', { target: ['CL:0000542'] }). */
export function pageLink(path: string, query: Partial<PageQuery>): string {
  const parts = KEYS.filter((key) => query[key]?.length)
    .map((key) => `${key}=${query[key]!.map(encodeURIComponent).join(SEPARATOR).replace(/%3A/g, ':')}`)
  return parts.length ? `${path}?${parts.join('&')}` : path
}
