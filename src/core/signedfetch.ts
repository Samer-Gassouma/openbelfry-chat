// Leaf indirection for signedFetch so auth.ts and direct.ts can call it without a circular
// dependency on sync.ts (and without mixed static/dynamic imports).
type Fetcher = (url: string, method?: string, body?: unknown) => Promise<Response>
let impl: Fetcher = () => Promise.reject(new Error('not signed in'))
export const registerSignedFetch = (fn: Fetcher) => { impl = fn }
export const signedFetch: Fetcher = (url, method, body) => impl(url, method, body)
