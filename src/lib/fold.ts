// MSG-111 (Xavier, 20 Dec; server docs/requirements/messages.md): a line holding only `---` in a message is where
// it folds: what comes after shows only after "Show more". The first such line (spaces around it allowed), never
// one inside a code block (``` … ```). Always, whatever the length: the fold is the author's.
export function foldAt(text: string): { head: string; rest: string } | null {
  const lines = text.split('\n')
  let code = false
  for (let i = 0; i < lines.length; i++) {
    if (/^```/.test(lines[i].trimStart())) { code = !code; continue }
    if (code || !/^\s*---\s*$/.test(lines[i])) continue
    const head = lines.slice(0, i).join('\n').trimEnd(), rest = lines.slice(i + 1).join('\n').replace(/^\n+/, '').trimEnd()
    return rest ? { head, rest } : null
  }
  return null
}
/** what shows of TEXT while folded (a preview box, a snippet) */
export const foldHead = (text: string) => foldAt(text)?.head ?? text
