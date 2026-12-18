// Base64 of a JSON value as UTF-8 (an HTTP Authorization header's signed event). btoa() alone takes
// Latin-1 only and throws "The string contains invalid characters" on anything else (Xavier, 18 Dec:
// a PDF whose name had such a character never started uploading).
export function b64json(x: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(x))
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}
