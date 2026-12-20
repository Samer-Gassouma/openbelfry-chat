// The web chat against the shared vectors (vectors/*.json, copied byte for byte from belfry-ios / belfry-android):
// bundles src/core/model.ts for Node with the browser modules stubbed, then checks every case.
//   node tools/vectors/check.mjs
import { build } from 'esbuild'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const stubs = path.join(root, 'tools/vectors/stubs.ts')
const out = path.join(root, 'tools/vectors/.model.mjs')
await build({
  entryPoints: [path.join(root, 'tools/vectors/entry.ts')], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'error',
  plugins: [{ name: 'stubs', setup(b) { b.onResolve({ filter: /^(\.\/(store|sync|access|myrole|relayself)|\.\.\/config)$/ }, () => ({ path: stubs })) } }],
})
const M = await import(out + '?' + Date.now())
const vec = (f) => JSON.parse(readFileSync(path.join(root, 'vectors', f), 'utf8'))
let bad = 0
const check = (name, ok, got) => { if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : ' ' + JSON.stringify(got).slice(0, 600))) }
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// link-previews.json (belfry-android; docs/link-previews-v2.md): the web's part: which link, the tags, what a reader shows
{
  const lp = vec('link-previews.json'), sha = (h) => createHash('sha256').update(Buffer.from(h, 'hex')).digest('hex')
  for (const c of lp.links) { const got = M.LP.previewLink(c.text, c.tags, lp.domain, lp.files); check(`link-previews links ${c.name}`, got === c.link, got) }
  for (const c of lp.tags) {
    const pic = c.picture && { url: c.picture.url, mime: c.picture.mime, width: c.picture.width, height: c.picture.height,
      ...(c.picture.key ? { x: sha(c.picture.ciphertext), ox: sha(c.picture.plain), key: c.picture.key, nonce: c.picture.nonce } : { x: sha(c.picture.plain) }) }
    const got = M.LP.previewTags(c.preview, pic)
    check(`link-previews tags ${c.name}`, eq(got, c.tags), { got, want: c.tags })
  }
  for (const c of lp.read) {
    const r = M.LP.readPreview(c.text, c.tags, lp.blossom)
    const got = r && (({ keys, ...rest }) => rest)(r)
    check(`link-previews read ${c.name}`, eq(got, c.shown), { got, want: c.shown })
  }
}

// groups.json: names (never the id), named, about, type, parent, closed, prompt, members, admins
for (const c of vec('groups.json').cases) {
  globalThis.__EVENTS = c.events; globalThis.__ME = c.me
  const got = M.allGroups().map((g) => {
    const named = g.metaAt.name !== undefined
    return { id: g.id, name: named ? g.rawName : null, named, about: g.about, type: M.channelType(g), parent: g.parent ?? null, closed: g.closed, prompt: g.prompt ?? null,
      members: [...g.members].sort(), admins: [...g.admins].sort(), applications: g.applications.map((a) => ({ pubkey: a.pubkey, answer: a.answer, at: a.at })) }
  })
  for (const want of c.expect.groups) {
    const g = got.find((x) => x.id === want.id)
    const pick = (o) => ({ id: o.id, name: o.name, named: o.named, about: o.about, type: o.type, parent: o.parent, closed: o.closed, prompt: o.prompt, members: [...o.members].sort(), admins: [...o.admins].sort(), applications: o.applications })
    check(`groups ${c.name}: ${want.id}`, !!g && eq(pick(g), pick(want)), { got: g && pick(g), want: pick(want) })
  }
}

// channel-refs.json "plain": references as #name, an unknown one as the kind's word
const cr = vec('channel-refs.json')
const metaEvents = Object.entries(cr.groups).map(([id, name], i) => ({ id: 'm' + i, pubkey: cr.encode[0].pubkey, kind: 39000, created_at: 1, tags: [['d', id], ['name', name]], content: '', sig: '' }))
globalThis.__EVENTS = metaEvents; globalThis.__ME = 'f'.repeat(64)
for (const p of cr.plain) check(`channel-refs plain: ${p.plain}`, M.plainRefs(p.text) === p.plain, M.plainRefs(p.text))

// reply-reactions.json: readers key on the last e tag, never on k
for (const c of vec('reply-reactions.json').cases) {
  globalThis.__EVENTS = c.events; globalThis.__ME = c.me
  const rx = M.reactions(c.group)
  for (const [target, want] of Object.entries(c.expect.reactions)) {
    const got = (rx.get(target) ?? []).map((r) => ({ emoji: r.emoji, who: [...r.who].sort(), mine: r.mine?.id ?? null }))
    const norm = (l) => [...l].map((r) => ({ ...r, who: [...r.who].sort() })).sort((a, b) => (a.emoji < b.emoji ? -1 : 1))
    check(`reply-reactions ${c.name}: ${target.slice(0, 8)}`, eq(norm(got), norm(want)), { got, want })
  }
  // what a client writes: k = the target's kind
  for (const w of c.write ?? []) {
    const tags = [['h', c.group], ['e', w.target], ['p', w.author], ['k', String(w.target_kind)]] // = actions.ts react()
    check(`reply-reactions write: k ${w.target_kind}`, eq(tags, w.tags), { tags, want: w.tags })
  }
}
// references.json (SPEC 19.44): names inside the text, the box at the end
const refs = vec('references.json')
for (const c of refs.cases) { const got = M.parts(c.text, refs.domain); check(`references ${c.name}`, eq(got, c.parts), { got, want: c.parts }) }
// … and as plain text (one-line previews): each reference as its known name, else its generic word
for (const c of refs.cases) { const got = M.plainOf(c.text, (r) => refs.known[M.refKey(r)], refs.domain); check(`references plain ${c.name}`, got === c.plain, { got, want: c.plain }) }
// ticket-prices.json (from belfry-ios, the server's price_of as reference): the price now, and its words
for (const c of vec('ticket-prices.json').cases) {
  const r = M.pricesOf(c.tags, c.now)
  const p = r.price
  const got = { priced: r.priced, amount: p?.amount ?? '', currency: p?.currency ?? '', vat: p?.vat ?? '', vat_included: !!p?.vatIncluded, until: p?.until ?? null, on_sale: r.onSale }
  const line = !r.priced ? 'Free' : r.onSale === false ? 'Not on sale now' : p ? M.priceFull(p) : 'Paid'
  check(`ticket-prices ${c.name}`, eq(got, c.out) && line === c.line, { got, line, want: c.out, wantLine: c.line })
}
console.log(bad ? `vectors: ${bad} failed` : 'vectors: all ok')

// guest-signin.json (belfry-ios 5d1ea9a, docs/guests.md "An address that has an account"): the verify body and each answer's next step
{
  const gout = path.join(root, 'tools/vectors/.guestjoin.mjs')
  await build({
    entryPoints: [path.join(root, 'src/core/guestjoin.ts')], bundle: true, platform: 'node', format: 'esm', outfile: gout, logLevel: 'error',
    plugins: [{ name: 'stubs', setup(b) { b.onResolve({ filter: /^(\.\/(store|sync|nav|guestmode|roles|auth)|\.\.\/config)$/ }, () => ({ path: stubs })) } }],
  })
  const G = await import(gout + '?' + Date.now())
  const v = vec('guest-signin.json')
  const t = v.request.typed
  check('guest-signin body', eq(G.verifyBody(t.email, t.code, t.name, t.session_key, t.client), v.request.body), G.verifyBody(t.email, t.code, t.name, t.session_key, t.client))
  check('guest-signin body without name', eq(G.verifyBody(t.email, t.code, undefined, t.session_key, t.client), v.request.body_without_name), G.verifyBody(t.email, t.code, undefined, t.session_key, t.client))
  for (const a of v.answers) {
    const next = G.verifyNext(a.status, a.body)
    let extra = true, got = { next }
    if (a.next === 'signed_in') {
      const r = G.signedInFrom(a.body, new Uint8Array(32), t.email, v.domain)
      got = { next, address: r.address, open: r.open, moved: r.moved, pubkey: r.session.pubkey, bunker: r.session.bunkerUrl }
      extra = r.address === a.address && r.open === a.open && r.moved === a.moved && r.session.pubkey === a.body.pubkey && r.session.bunkerUrl === a.body.bunker_url
    }
    if (a.next === 'sign_in_instead') extra = (a.body.moved === true) === a.moved
    check(`guest-signin ${a.name}`, next === a.next && extra, got)
  }
}

// way-in.json (belfry-ios 426b308, docs/membership.md "Applying from the chat (verified)", "A name and a
// username"): each answer of the way in → the screen the app shows next, its words, the suggestions offered
{
  const dout = path.join(root, 'tools/vectors/.direct.mjs')
  await build({
    entryPoints: [path.join(root, 'src/core/direct.ts')], bundle: true, platform: 'node', format: 'esm', outfile: dout, logLevel: 'error',
    plugins: [{ name: 'stubs', setup(b) { b.onResolve({ filter: /^(\.\/(store|sync|nav|guestmode|roles|auth)|\.\.\/config)$/ }, () => ({ path: stubs })) } }],
  })
  const mem = new Map()
  globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) }
  globalThis.window ??= globalThis
  const D = await import(dout + '?' + Date.now())
  const v = vec('way-in.json'), dom = v.domain, typed = 'lina.moreau@example.org'
  const ok = (r) => ({ screen: 'signed_in', ...(r.signed.address.includes('@' + dom) ? { nip05: r.signed.address } : {}) })
  const screenOf = (c) => {
    const d = c.body ?? {}
    try {
      if (c.status < 200 || c.status > 299) {
        if (c.call === 'welcome') { const w = D.welcomed(c.status, d, 'Lina Moreau', 'lina'); return { screen: 'signed_in', ...(w !== 'already_set' && w.nip05 ? { nip05: w.nip05 } : {}) } }
        throw D.failureOf(c.status, d)
      }
      if (c.call === 'login/start') return { screen: 'code' }
      if (c.call === 'login/verify' || c.call === 'apply/verify') {
        const r = D.verified(d, typed, dom)
        if (r.state === 'signed_in') return ok(r)
        if (r.state === 'pending') return { screen: 'pending' }
        if (c.call === 'apply/verify') throw new D.DirectFailed('failed')
        return { screen: 'unknown', proof: r.proof }
      }
      if (c.call === 'apply/start') {
        const r = D.applyStarted(c.status, d, typed, dom)
        if (r === 'sent') return { screen: 'code' }
        return r.state === 'signed_in' ? ok(r) : { screen: 'pending' }
      }
      if (c.call === 'apply/status') {
        const st = D.statusOf(d, typed, dom)
        if (st.state === 'approved') return st.signed ? ok(st) : { screen: 'log_in', ...(st.nip05 ? { nip05: st.nip05 } : {}) }
        if (st.state === 'pending') return { screen: 'pending', ...(st.pending ? { pending: st.pending } : {}) }
        return { screen: st.state === 'declined' ? 'declined' : 'start' }
      }
      if (c.call === 'welcome') { const w = D.welcomed(c.status, d, 'Lina Moreau', 'lina'); return { screen: 'signed_in', ...(w !== 'already_set' && w.nip05 ? { nip05: w.nip05 } : {}) } }
      return { screen: '?' }
    } catch (e) {
      const r = D.refusalOf(e instanceof D.DirectFailed ? e : new D.DirectFailed('failed'))
      if (r.screen !== 'stay') return r
      return { screen: 'stay', message: r.message, ...(r.clears_code ? { clears_code: true } : {}), ...(r.suggestions.length ? { suggestions: r.suggestions } : {}) }
    }
  }
  const keys = ['screen', 'message', 'clears_code', 'suggestions', 'proof', 'nip05', 'pending']
  const pick = (o) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]))
  for (const c of v.cases) { const got = pick(screenOf(c)); check(`way-in ${c.call} ${c.status}: ${c.name}`, eq(got, pick(c)), { got, want: pick(c) }) }
  for (const c of v.username_check) {
    const d = c.body, sug = D.suggestionsOf(d)
    const l = D.usernameLine({ state: d.state, username: d.username, reason: d.reason, suggestions: sug }, dom)
    const line = l.offers.length ? `${l.text} ${D.orList(l.offers)}` : l.text
    check(`way-in username: ${c.name}`, line === c.line && (!c.offers || eq(l.offers, c.offers)), { line, offers: l.offers })
  }
}
// dm-files.json (belfry-android): kind 15 files in direct messages, against src/core/dmfiles.ts
{
  const dout = path.join(root, 'tools/vectors/.dmfiles.mjs')
  await build({ entryPoints: [path.join(root, 'src/core/dmfiles.ts')], bundle: true, platform: 'node', format: 'esm', outfile: dout, logLevel: 'error' })
  const F = await import(dout + '?' + Date.now())
  const v = vec('dm-files.json')
  const hx = (b) => Buffer.from(b).toString('hex'), uh = (s) => new Uint8Array(Buffer.from(s, 'hex'))
  check('dm-files: the unreadable sentence', F.UNREADABLE === v.unreadable, F.UNREADABLE)
  for (const c of v.crypto) {
    const s = await F.encryptFile(uh(c.plain_hex), c.key, c.nonce)
    check(`dm-files crypto: ${c.note}`, hx(s.cipher) === c.ciphertext_hex && s.x === c.x && s.ox === c.ox, { x: s.x, ox: s.ox })
  }
  const others = (r) => r.tags.filter((t) => t[0] === 'p').map((t) => t[1])
  const meta = (r) => { const g = (k) => r.tags.find((t) => t[0] === k)?.[1]; return { mime: g('file-type'), size: Number(g('size')), name: g('name'), dim: g('dim'), blurhash: g('blurhash'), thumb: g('thumb'), thumbNonce: g('thumb-nonce'), duration: g('duration') === undefined ? undefined : Number(g('duration')), group: g('group') } }
  const sendCase = async (name, c) => {
    const g = (k) => c.rumor.tags.find((t) => t[0] === k)?.[1]
    const s = await F.encryptFile(uh(c.plain_hex), g('decryption-key'), g('decryption-nonce'))
    const tags = F.fileTags(others(c.rumor), s, meta(c.rumor))
    check(`dm-files send ${name}: ciphertext, tags in order`, hx(s.cipher) === c.ciphertext_hex && eq(tags, c.rumor.tags), { tags })
    if (c.thumb) { const t = await F.encryptThumb(uh(c.thumb.plain_hex), g('decryption-key'), c.thumb.nonce); check(`dm-files send ${name}: thumbnail`, hx(t.cipher) === c.thumb.ciphertext_hex) }
  }
  for (const k of ['picture', 'file', 'audio']) await sendCase(k, v.send[k])
  for (const [i, f] of v.send.group.files.entries()) await sendCase(`group ${i + 1}`, f)
  for (const c of v.read) {
    const r = await F.openFile(c.tags, uh(c.downloaded_hex), !!c.thumb)
    const got = r.ok ? { ok: true, plain_hex: hx(r.plain), ...(c.expect.mime ? { mime: r.mime } : {}) } : { ok: false }
    check(`dm-files read: ${c.note}`, eq(got, c.expect), got)
  }
  for (const n of v.names ?? []) { const got = F.shownName(n.name, n.mime); check(`dm-files name: ${JSON.stringify(n.name)} (${n.mime})`, got === n.shown, got) }
  const bs = F.bubbles(v.bubbles.rumors).map((b) => ({ files: b.files.map((r) => r.id), caption: b.caption?.id ?? null }))
  check('dm-files bubbles', eq(bs, v.bubbles.expect), bs)
}


// meetings.json (belfry-android f5142d5, SPEC 19.63): who is no longer among a meeting's people
{
  const mv = vec('meetings.json')
  for (const c of mv.removal.cases) {
    const h = c.events[0]?.tags.find((t) => t[0] === 'h')?.[1] ?? ''
    const got = [...M.removedOf(c.events, h, mv.removal.maker, mv.removal.admins)].sort()
    check(`meetings removal: ${c.name}`, eq(got, [...c.removed].sort()), { got, want: c.removed })
  }
}

// sealed.json (collective-belfry docs/sealed-vectors.json, docs/sealed.md v1): chains, wraps, the
// size ceiling and history packing, key hand-over, the link proof, shared history, ready
{
  const S = M.S
  const sv = vec('sealed.json')
  const hex = (b) => Buffer.from(b).toString('hex')
  const unhex = (h) => Uint8Array.from(Buffer.from(h, 'hex'))
  const h = (s) => Uint8Array.from(createHash('sha256').update('belfry sealed vectors/' + s).digest())
  const K = Object.fromEntries(Object.entries(sv.keys).map(([n, k]) => [n, { secret: unhex(k.secret), pubkey: k.pubkey }]))
  const chainCase = Object.fromEntries(sv.chains.map((c) => [c.name, c]))
  const chainOf = (ref) => { if (!ref) return null; const c = typeof ref === 'string' ? chainCase[ref] : ref; return c ? S.validChain(c.anchor, c.rosters) : null }
  const sum = (c) => c ? { valid_ids: c.rosters.map((r) => r.id), head: S.headOf(c).id, devices: S.headOf(c).devices, lb: S.headOf(c).lb, ready: S.isReady(c) } : { valid_ids: [], head: null, devices: [], lb: null, ready: false }
  for (const c of sv.chains) { const got = sum(S.validChain(c.anchor, c.rosters, c.pinned_head)); check(`sealed chain: ${c.name}`, eq(got, c.expected), { got, want: c.expected }) }
  const pickR = (r) => r && { pubkey: r.pubkey, created_at: r.created_at, kind: r.kind, tags: r.tags, content: r.content, id: r.id }
  for (const c of sv.wraps) {
    let got
    try {
      const { seal, rumor } = S.openSealed(unhex(c.letterbox_secret), c.wrap)
      const author = chainOf(c.author_chain ?? c.author_chain_events)
      got = { opens: true, seal_pubkey: seal.pubkey, rumor: pickR(rumor), accepted: S.accept(author, seal, rumor, c.belfry) }
    } catch { got = { opens: false } }
    const want = c.expected.opens ? { ...c.expected, rumor: pickR(c.expected.rumor) } : c.expected
    check(`sealed wrap: ${c.name}`, eq(got, want), { got, want })
  }
  const T0 = sv.fixed.T0, AUX = new Uint8Array(32)
  const fixed = (name, sealAt, wrapAt) => ({ sealAt, wrapAt, oneTime: h('once/' + name), sealNonce: h('nonce/seal/' + name), wrapNonce: h('nonce/wrap/' + name), aux: AUX })
  for (const c of sv.ceiling.cases) {
    const r = S.withId({ ...c.rumor, content: c.rumor.content.repeat.repeat(c.rumor.content.times) })
    const got = { rumor_id: r.id, rumor_json_bytes: S.rumorBytes(r), may_seal: S.fits(r) }
    const want = { rumor_id: c.rumor_id, rumor_json_bytes: c.rumor_json_bytes, may_seal: c.may_seal }
    if (c.may_seal) {
      const w = S.sealToLetterbox(K.alice_phone.secret, r, K.bob.pubkey, K.bob_lb1.pubkey, fixed(c.name, T0, T0))
      const { seal } = S.openWrap(K.bob_lb1.secret, w)
      Object.assign(got, { seal_content_chars: seal.content.length, wrap_content_chars: w.content.length, wrap_id: w.id })
      Object.assign(want, { seal_content_chars: c.seal_content_chars, wrap_content_chars: c.wrap_content_chars, wrap_id: c.wrap_id })
    } else { let threw = false; try { S.sealToLetterbox(K.alice_phone.secret, r, K.bob.pubkey, K.bob_lb1.pubkey) } catch { threw = true }; got.refused = threw; want.refused = true }
    check(`sealed ceiling: ${c.name}`, eq(got, want), { got, want })
  }
  {
    const hp = sv.ceiling.history_packing
    const rumors = []
    for (let i = 0; i < 300; i++) {
      const from = i % 2 ? 'alice' : 'bob', to = i % 2 ? 'bob' : 'alice'
      rumors.push(S.withId({ pubkey: K[from].pubkey, created_at: T0 + i, kind: 14, tags: [['p', K[to].pubkey]], content: `Message ${i}: "quoted" \\ and é` }))
      if (i === 149) rumors.push(S.withId({ pubkey: K.bob.pubkey, created_at: T0 + 150, kind: 14, tags: [['p', K.alice.pubkey]], content: 'x'.repeat(39700) }))
    }
    const { packs, leftOut } = S.packHistory(K.bob.pubkey, K.alice.pubkey, rumors, T0 + 800)
    const got = { rumors_per_8564: packs.map((p) => JSON.parse(p.content).rumors.length), json_bytes_per_8564: packs.map((p) => S.rumorBytes(p)), ids_of_8564: packs.map((p) => p.id), left_out: leftOut }
    check(`sealed history packing: ${hp.name}`, eq(got, hp.expected), { got, want: hp.expected })
  }
  if (sv.ceiling.keys_packing) {
    const kp = sv.ceiling.keys_packing
    const many = Array.from({ length: 600 }, (_, i) => { const sk = h('key/many-lb-' + i); return { lb: S.getPub(sk), secret: hex(sk) } })
    const chunks = S.keyChunks(K.alice_phone.pubkey, K.alice.pubkey, many, T0 + 600)
    const rumors = chunks.map((k) => S.keysRumor(K.alice_phone.pubkey, K.alice.pubkey, k, T0 + 600))
    const got = { keys_per_8561: chunks.map((k) => k.length), json_bytes_per_8561: rumors.map((r) => S.rumorBytes(r)), ids_of_8561: rumors.map((r) => r.id) }
    const want = { keys_per_8561: kp.expected.keys_per_8561, json_bytes_per_8561: kp.expected.json_bytes_per_8561, ids_of_8561: kp.expected.ids_of_8561 }
    check(`sealed keys packing: ${kp.name}`, eq(got, want), { got, want })
  }
  for (const c of sv.keys_handover) {
    let got
    try {
      const { seal, rumor } = S.openKeys(unhex(c.device_secret), c.wrap)
      got = { giver: seal.pubkey, rumor: pickR(rumor), keys: S.acceptKeys(c.account, [chainOf(c.chain)].filter(Boolean), seal, rumor) }
    } catch (e) { got = { error: String(e.message) } }
    const want = { ...c.expected, rumor: pickR(c.expected.rumor) }
    check(`sealed keys: ${c.name}`, eq(got, want), { got, want })
  }
  for (const c of sv.link) {
    const got = { link_for_this_device: S.linkProof(c.link_secret, c.request.pubkey), valid: S.linkOk(c.link_secret, c.request) }
    check(`sealed link: ${c.name}`, eq(got, c.expected), { got, want: c.expected })
  }
  for (const c of sv.history) {
    let got
    try {
      const { seal, rumor } = S.openSealed(unhex(c.letterbox_secret), c.wrap)
      const ok = S.accept(S.validChain(c.sharer_chain_events.anchor, c.sharer_chain_events.rosters), seal, rumor)
      got = { sharer: rumor.pubkey, seal_pubkey: seal.pubkey, added_ids: ok ? S.historyRumors(rumor, c.receiver).map((r) => r.id) : [] }
    } catch (e) { got = { error: String(e.message) } }
    check(`sealed history: ${c.name}`, eq(got, c.expected), { got, want: c.expected })
  }
  for (const c of sv.ready.cases) { const got = { may_carry_ready: S.mayCarryReady(c.sessions, c.roster_devices, sv.ready.now) }; check(`sealed ready: ${c.name}`, eq(got, c.expected), { got, want: c.expected }) }
  // follow (pins: none / moved / ignored_back / switch / fresh_start) and trust (who is answered without a prompt)
  const pinOut = (p) => p && { root: p.root, head: p.head, path: p.path, anchored: p.anchored, anchored_head: p.anchored_head, trusted: p.trusted, switch_head: p.switch_head, prev_root: p.prev_root }
  const runSteps = (c) => {
    let pin = c.pin, chainNow = null, fails = []
    c.steps.forEach((st, i) => {
      const r = S.follow(st.anchor, st.rosters, pin)
      pin = r.pin; chainNow = r.chain
      for (const d of st.allow_locally ?? []) pin = S.allowLocally(pin, d)
      if (st.expected) {
        const got = { event: r.event, pin: pinOut(pin), chain: sum(r.chain) }
        const want = { event: st.expected.event, pin: st.expected.pin, chain: st.expected.chain ?? sum(null) }
        if (!eq(got, want)) fails.push({ step: i, got, want })
      }
    })
    return { pin, chainNow, fails }
  }
  for (const c of sv.follow?.cases ?? []) { const { fails } = runSteps(c); check(`sealed follow: ${c.name}`, !fails.length, fails[0]) }
  for (const c of sv.trust?.cases ?? []) {
    const { pin, chainNow, fails } = runSteps(c)
    const asks = (c.asks ?? []).map((a) => ({ name: a.device_name, got: S.answerWithoutPrompt(chainNow, pin, a.device, a.live_chat_devices, a.request_created_at, a.added_at, a.last_handover_at), want: a.expected }))
    const wrong = asks.filter((a) => a.got !== a.want)
    check(`sealed trust: ${c.name} (${asks.length} asks)`, !fails.length && !wrong.length, fails[0] ?? wrong)
  }
  for (const c of sv.reports?.cases ?? []) {
    const r = S.openReport(c.report, sv.reports.belfry, c.key_chain)
    const got = r.state === 'opened' ? { state: 'opened', body: r.body } : { state: r.state }
    check(`sealed reports: ${c.name}`, eq(got, c.expected), { got, want: c.expected })
  }
  // confirm (§5.2 2b, kind 8563, from belfry-android 921a6c1): "It was me" accepted once for all
  if (sv.confirm) {
    const cf = sv.confirm, cc = S.validChain(cf.chain.anchor, cf.chain.rosters)
    for (const c of cf.cases) {
      const v = cc ? S.confirmOk(cc, cf.account, { pubkey: c.seal_pubkey }, c.rumor) : { ok: 'no' }
      const got = v.ok === 'ok' ? { accepted: true, device: v.device, roster: c.rumor.tags.find((t) => t[0] === 'e')[1] } : { accepted: false }
      check(`sealed confirm: ${c.name}`, eq(got, c.expected), { got, want: c.expected, v })
    }
    const w = cf.wrap
    let got
    try { const { seal, rumor } = S.openSealed(unhex(w.letterbox_secret), w.wrap); const v = S.confirmOk(cc, cf.account, seal, rumor); const ordered = Object.fromEntries(Object.keys(w.expected.rumor).map((k) => [k, rumor[k]])); got = { seal_pubkey: seal.pubkey, rumor: ordered, accepted: v.ok === 'ok' } } /* the fields in the vector's order */ catch (e) { got = String(e) }
    check(`sealed confirm wrap: ${w.name}`, eq(got, w.expected), { got, want: w.expected })
  }
  // notes (Notes to myself) and silent (§4 Silent wraps), from belfry-android (sha e5e623a5…)
  if (sv.notes) {
    const me = sv.notes.account
    for (const c of sv.notes.rumors) {
      const got = { participants: M.dmParticipants(c.rumor, me), notes: M.isNoteRumor(c.rumor, me) }
      check(`sealed notes: ${c.name}`, eq(got, { participants: [...c.expected.participants].sort(), notes: c.expected.notes }), { got, want: c.expected })
    }
    const w = sv.notes.wrap
    try { const { seal, rumor } = S.openSealed(unhex(w.letterbox_secret), w.wrap); check(`sealed notes wrap: ${w.name}`, seal.pubkey === w.expected.seal_pubkey && rumor.id === w.expected.rumor.id && w.wrap.tags.some((t) => t[0] === 'p' && t[1] === me) && M.isNoteRumor(rumor, me), w.wrap.tags) } catch (e) { check(`sealed notes wrap: ${w.name}`, false, String(e)) }
  }
  if (sv.silent) {
    for (const c of sv.silent.tags) { const got = { silent: S.isSilent({ tags: c.tags }), valid: !S.badLb({ tags: c.tags }) }; check(`sealed silent tags: ${c.name}`, eq(got, c.expected), { got, want: c.expected }) }
    for (const c of sv.silent.wraps) {
      let ok = S.isSilent(c.wrap) === c.expected.silent
      if (c.sealed) { try { const { seal, rumor } = S.openSealed(unhex(sv.silent.letterbox_secret), c.wrap); ok = ok && seal.pubkey === c.expected.seal_pubkey && rumor.id === c.expected.rumor.id } catch (e) { ok = false } }
      check(`sealed silent wraps: ${c.name}`, ok, c.expected)
    }
  }
  console.log(bad ? `vectors (with sealed): ${bad} failed` : 'vectors (with sealed): all ok')
}

// encrypted.json (docs/encrypted.md with §16–§18, format 3): written by tools/vectors/gen-encrypted.mjs, checked here from the file alone
{
  const ef = path.join(root, 'vectors/encrypted.json')
  let ev = null
  try { ev = JSON.parse(readFileSync(ef, 'utf8')) } catch { /* not there */ }
  if (ev) {
    const eout = path.join(root, 'tools/vectors/.enccheck.mjs')
    await build({ entryPoints: [path.join(root, 'src/core/enc/core.ts')], bundle: true, platform: 'node', format: 'esm', outfile: eout, logLevel: 'error' })
    const E = await import(eout + '?' + Date.now())
    const B = ev.belfry, K = ev.keys, sec = (n) => Uint8Array.from(Buffer.from(ev.secrets[n], 'hex'))
    const chain = (events, a) => E.chainOf(events, B, a)
    const chains = (events) => (a) => (a === B ? E.SERVICE : chain(events, a) ?? undefined) // §20: a chain, service, or undefined
    const nul = (v) => (v === undefined ? null : v)
    const view = (c) => c && { lists: c.lists.map((l) => l.id), current: E.current(c).id, devices: E.current(c).devices, readers: E.current(c).readers, gaps: c.gaps, fork: c.fork, invalidAbove: c.invalidAbove }
    for (const [n, c] of Object.entries(ev.lists.valid)) { const l = E.parseList(c.event, B); check(`encrypted list valid: ${n}`, !!l === c.valid && (!l || (l.devices.length === c.devices && l.readers.length === c.readers)), c) }
    for (const c of ev.lists.chains) check(`encrypted chain: ${c.name}`, eq(view(chain(c.events, c.account)), c.expect), view(chain(c.events, c.account)))
    check('encrypted changes', eq(E.changes(chain(ev.changes.lists, K.sam)), ev.changes.expect), E.changes(chain(ev.changes.lists, K.sam)))
    { const c = chain(ev.listed_before.lists, K.sam); for (const x of ev.listed_before.cases) check(`encrypted listed before: ${x.older.slice(0, 6)} before ${x.device.slice(0, 6)}`, E.listedBefore(c, x.older, x.device) === x.expect, x) }
    { const c = chain(ev.signs_at.lists, K.sam); for (const x of ev.signs_at.cases) check(`encrypted signs at: ${x.device.slice(0, 6)} @${x.at}`, nul(E.signsAt(c, x.device, x.at)) === x.expect, x) }
    { const c = chain(ev.signs_at_gap.lists, K.sam); for (const x of ev.signs_at_gap.cases) check(`encrypted signs at, a list missing: ${x.device.slice(0, 6)} @${x.at}`, nul(E.signsAt(c, x.device, x.at)) === x.expect, x) }
    { const c = chain(ev.signs_at_relisted.lists, K.sam); for (const x of ev.signs_at_relisted.cases) check(`encrypted signs at, dropped and listed again: ${x.device.slice(0, 6)} @${x.at}`, nul(E.signsAt(c, x.device, x.at)) === x.expect, x) }
    { const c = chain(ev.signs_at_slow_clock.lists, K.sam); for (const x of ev.signs_at_slow_clock.cases) check(`encrypted signs at, a slow clock (§21): ${x.device.slice(0, 6)} @${x.at}`, nul(E.signsAt(c, x.device, x.at)) === x.expect, x) }
    for (const x of ev.group_key_slow_clock) { const got = E.acceptGroupKey({ k: '1'.repeat(64), K: 'a'.repeat(64), group: 'pod-garden-7f3a', maker: x.maker, account: x.account, at: x.at, set: 'b'.repeat(64) }, chain(x.lists, x.account), x.now); check(`encrypted group key, a slow clock (§21): @${x.at}`, got === x.expect, got) }
    { const c = chain(ev.signs_at_behind.lists, K.sam); for (const x of ev.signs_at_behind.cases) check(`encrypted signs at, a list may be behind: ${x.device.slice(0, 6)} @${x.at}`, nul(E.signsAt(c, x.device, x.at)) === x.expect, x) }
    { const c = chain(ev.invalid_above.events, K.sam); check('encrypted chain: a newer list that is not valid is reported', c.invalidAbove === ev.invalid_above.invalid_above && eq(view(c), ev.invalid_above.expect), view(c)) }
    { const c = chain(ev.listed_at_gap.lists, K.sam); for (const x of ev.listed_at_gap.cases) check(`encrypted listed at, a list missing: ${x.device.slice(0, 6)} @${x.at}`, nul(E.listedAt(c, x.device, x.at)) === x.expect, x) }
    { const c = chain(ev.listed_at.lists, K.sam); for (const x of ev.listed_at.cases) check(`encrypted listed at: ${x.device.slice(0, 6)} @${x.at}`, nul(E.listedAt(c, x.device, x.at)) === x.expect, x) }
    for (const x of ev.alias) check('encrypted alias', E.alias(x.K, x.account) === x.expect, x)
    check('encrypted lists hash', E.listsHash(ev.lists_hash.lists) === ev.lists_hash.expect, ev.lists_hash)
    const pk = ev.people_key
    for (const x of pk.open) {
      let got
      try { const o = E.openPeopleEnvelope(sec(x.device), pk.envelopes[x.envelope]); got = o ? { rumor_id: o.rumor.id, K: o.rumor.tags.find((t) => t[0] === 'K')[1] } : null } catch { got = { error: true } }
      check(`encrypted people envelope: ${x.device}`, eq(got, x.expect), got)
    }
    for (const x of pk.accept) { const got = E.acceptKeyRumor(E.withId(x.rumor), x.receiver, chains(x.lists), x.now); check(`encrypted people key: ${x.name}`, got === x.expect, got) }
    const gk = ev.group_key
    check('encrypted group envelopes: each under 60 000 bytes', gk.envelopes.every((e) => Buffer.byteLength(e.content) <= gk.max_content_bytes) && gk.envelopes.length === gk.expect_events, gk.envelopes.length)
    for (const x of gk.find) {
      let got = null
      for (const [i, e] of gk.envelopes.entries()) { try { const g = E.openGroupEnvelope(sec(x.device in ev.secrets ? x.device : 'c1'), e, gk.group); if (g) { got = { envelope: i, K: g.K, maker: g.maker }; break } } catch { got = { error: true }; break } }
      if (!(x.device in ev.secrets)) continue // generated devices: their secrets aren't in the file (only the count matters)
      check(`encrypted group envelope: ${x.device}`, eq(got, x.expect), got)
    }
    { let got; try { E.openGroupEnvelope(sec('c1'), gk.envelopes[0], gk.wrong_group.group); got = 'opened' } catch { got = 'error' }; check('encrypted group envelope in another group: refused', got === gk.wrong_group.expect, got) }
    { const g = E.openGroupEnvelope(sec('c1'), gk.envelopes[0], gk.group)
      check('encrypted group entry set over every event (§18.4)', g.set === gk.expect_set && (E.deviceSet(E.entryKeys(gk.envelopes)) === g.set) === gk.expect_set_all_events && (E.deviceSet(E.entryKeys([gk.envelopes[0]])) === g.set) === gk.expect_set_first_event_only, g.set)
      for (const x of gk.accept) { const got = E.acceptGroupKey({ ...g, maker: x.maker, at: x.at }, chain(x.lists, x.account), x.now); check(`encrypted group key: maker ${x.maker.slice(0, 6)} @${x.at}`, got === x.expect, got) } }
    const pm = ev.people_messages
    check('encrypted people message tags (silent on my own copy)', eq(pm.messages.map((m) => m.tags), pm.expect_tags), pm.messages.map((m) => m.tags))
    pm.messages.forEach((m, i) => { let got; try { const o = E.openPeopleMessage(pm.k, m); got = { seal_signer: o.seal.pubkey, rumor_id: o.rumor.id } } catch { got = { error: true } }; check(`encrypted people message opens: copy ${i}`, eq(got, pm.open[i].expect), got) })
    { let got; try { E.openPeopleMessage('11'.repeat(32), pm.messages[1]); got = 'opened' } catch { got = { error: true } }; check('encrypted people message: another key doesn’t open it', eq(got, pm.open_wrong_key), got) }
    for (const x of pm.accept) {
      const o = E.openPeopleMessage(pm.k, x.message)
      const people = x.key_people ?? pm.key_people
      const lists = x.lists_without_lina ? ev.signs_at.lists : ev.people_key.accept[0].lists
      const got = E.acceptPeopleMessage(x.message, o.seal, o.rumor, people, chains(lists)(o.rumor.pubkey))
      check(`encrypted people message: ${x.name}`, got === x.expect, got)
    }
    const gm = ev.group_messages
    for (const x of gm.cases) {
      const o = E.openGroupMessage(gm.k, x.message)
      const got = E.acceptGroupMessage(x.message, o.seal, o.rumor, gm.group, chain(ev.signs_at.lists, K.sam))
      check(`encrypted group message: ${x.name}`, got === x.expect && (!x.expect_tags || eq(x.message.tags, x.expect_tags)), got)
    }
    { const c = chain(ev.packs.lists, K.sam)
      const pv = (p) => { const o = E.openPack(sec('d4'), K.sam, p, c); return o && { from: o.from, keys: o.keys.map((k) => k.kind === 'people' ? { kind: 'people', rumor_id: k.rumor.id } : k.kind === 'group' ? { kind: 'group', K: k.K, group: k.group } : { kind: 'v1', lb: k.lb }) } }
      for (const x of ev.packs.cases) check(`encrypted pack: ${x.name}`, eq(pv(x.pack), x.expect), pv(x.pack)) }
    for (const x of ev.pick_key.cases) { const got = E.pickKey(ev.pick_key.held, x.conv ?? ev.pick_key.conv, x.lists ?? ev.pick_key.lists, x.now)?.K ?? null; check(`encrypted pick key: ${x.name}`, got === x.expect, got) }
    { const c = chain(ev.asks.lists, K.sam)
      for (const x of ev.asks.cases) { const got = x.event.kind === 8574 ? E.readAsk(x.event, K.sam, c) : E.readAnswer(x.event, K.sam, c, x.about); check(`encrypted ask/answer: ${x.name}`, eq(got, x.expect), got) } }
    { const book = new Map(); for (const x of ev.declare) check(`encrypted declare once: ${x.K.slice(0, 6)} for ${x.conv.slice(0, 12)}`, E.declare(book, x.K, x.conv) === x.expect, x) }
    for (const x of ev.people_of) check(`encrypted people of: ${x.name}`, E.peopleOf(x.rumor) === x.expect, E.peopleOf(x.rumor))
    for (const x of ev.clear_after_key) check(`encrypted clear after the first key: ${x.first_key_at} / ${x.at}`, E.clearAfterKey(x.first_key_at ?? undefined, x.at) === x.expect, x)
    for (const x of ev.limits.people) check(`encrypted people limit: ${x.devices} (${x.ever_encrypted ? 'was encrypted' : 'never'})`, E.peopleLimit(x.devices, x.ever_encrypted) === x.expect, x)
    for (const x of ev.limits.group) check(`encrypted group limit: ${x.devices}`, E.groupLimit(x.devices) === x.expect, x)
    { const gf = ev.group_file
      const dout = path.join(root, 'tools/vectors/.dmfcheck.mjs')
      await build({ entryPoints: [path.join(root, 'src/core/dmfiles.ts')], bundle: true, platform: 'node', format: 'esm', outfile: dout, logLevel: 'error' })
      const F = await import(dout + '?' + Date.now())
      const o = E.openGroupMessage(gf.k, gf.message)
      const im = o.rumor.tags.find((t) => t[0] === 'imeta')
      const f = Object.fromEntries(im.slice(1).map((p) => [p.slice(0, p.indexOf(' ')), p.slice(p.indexOf(' ') + 1)]))
      const tags = [['encryption-algorithm', f['encryption-algorithm']], ['decryption-key', f['decryption-key']], ['decryption-nonce', f['decryption-nonce']], ['x', f.x], ['ox', f.ox], ['file-type', f.m]]
      const got = await F.openFile(tags, Uint8Array.from(Buffer.from(gf.ciphertext_hex, 'hex')))
      const bad = Uint8Array.from(Buffer.from(gf.ciphertext_hex, 'hex')); bad[0] ^= 1
      check('encrypted group file (§23): the rumor opens, its imeta opens the file, a changed byte doesn’t', o.rumor.id === gf.rumor_id && got.ok === gf.expect.opens && got.ok && Buffer.from(got.plain).toString('hex') === gf.plain_hex && got.mime === gf.expect.mime && (await F.openFile(tags, bad)).ok === gf.expect.tampered_opens, { got: got.ok, mime: got.mime })
    }
    // §17.12 (the iOS review): a decoy envelope (same d = K, an unlisted maker) first, the real one second:
    // the search goes on past the refused one and takes the real key; nothing accepted but one waiting: wait
    {
      const decoy = { account: 'a'.repeat(64), maker: 'd'.repeat(64), k: 'decoy', at: 1 }, real = { account: 'a'.repeat(64), maker: 'b'.repeat(64), k: 'real', at: 1 }
      const accept = (k) => (k.maker === 'b'.repeat(64) ? 'ok' : k.maker === 'c'.repeat(64) ? 'wait' : 'no')
      const got = E.pickGroupEnvelope([decoy, real], (x) => x, accept)
      check('encrypted §17.12: a decoy first, the real envelope second → the real key', !!got && 'key' in got && got.key.k === 'real', got)
      const none = E.pickGroupEnvelope([decoy, null, { ...real, maker: 'c'.repeat(64), account: 'e'.repeat(64) }], (x) => x, accept)
      check('encrypted §17.12: nothing accepted, one waits on a list → wait (for that account)', !!none && 'wait' in none && none.wait === 'e'.repeat(64), none)
      check('encrypted §17.12: only refused ones → none', E.pickGroupEnvelope([decoy], (x) => x, accept) === null)
    }
    // the sha256 of the file, for the other apps to compare
    console.log('encrypted.json sha256 ' + createHash('sha256').update(readFileSync(ef)).digest('hex'))
  }
}
// typing-encrypted.json (docs/typing.md §7, kind 28572): written by tools/vectors/gen-typing-encrypted.mjs, checked here from the file alone
{
  const tf = path.join(root, 'vectors/typing-encrypted.json')
  let tv = null
  try { tv = JSON.parse(readFileSync(tf, 'utf8')) } catch { /* not there */ }
  if (tv) {
    const eout = path.join(root, 'tools/vectors/.enccheck.mjs')
    await build({ entryPoints: [path.join(root, 'src/core/enc/core.ts')], bundle: true, platform: 'node', format: 'esm', outfile: eout, logLevel: 'error' })
    const E = await import(eout + '?' + Date.now())
    const chains = (a) => (a === tv.belfry ? E.SERVICE : E.chainOf(tv.lists, tv.belfry, a) ?? undefined)
    check('typing-encrypted: the skew is 10 s', E.TYPING_SKEW === tv.skew && tv.skew === 10)
    const p = tv.people, s = p.send
    check('typing-encrypted send: one per other person, none to the sender', s.events.length === s.expect_count && s.expect_count === p.people.length - 1 && !s.events.some((e) => e.tags[0][1] === s.rumor.pubkey))
    check('typing-encrypted send: kind 28572, tags p then d = alias(K, p)', s.events.every((e, i) => e.kind === E.TYPING && eq(e.tags, s.expect_tags[i]) && e.tags[1][1] === E.alias(p.K, e.tags[0][1])))
    check('typing-encrypted send: each copy opens with k to the same 20100 rumor', s.events.every((e) => { try { const o = E.openPeopleMessage(p.k, e, E.TYPING); return o.rumor.id === s.rumor.id && o.rumor.kind === E.TYPING_RUMOR } catch { return false } }))
    check('typing-encrypted send: never the sender\'s key outside', s.events.every((e) => e.pubkey !== s.rumor.pubkey))
    for (const c of p.read) { const got = E.readPeopleTyping(c.message, c.k, p.key_people, chains, c.me, c.now); check(`typing-encrypted people: ${c.name}`, eq(got, c.expect), got) }
    const g = tv.group
    check('typing-encrypted group send: kind 28572 by the account, tags h then d = K', g.send.event.kind === E.TYPING && eq(g.send.event.tags, [['h', g.group], ['d', g.K]]) && eq(g.send.event.tags, g.send.expect_tags))
    for (const c of g.read) { const got = E.readGroupTyping(c.message, c.k, g.group, chains, c.me, c.now); check(`typing-encrypted group: ${c.name}`, eq(got, c.expect), got) }
    console.log('typing-encrypted.json sha256 ' + createHash('sha256').update(readFileSync(tf)).digest('hex'))
  }
}

// groupkeys.json (ENC-63/64, docs/event-applications.md §5–§6) and forms.json (§11): written by
// tools/vectors/gen-groupkeys.mjs and gen-forms.mjs, checked here from the files alone. Both modules
// are bundled with every app module refused: the community websites import them as a library.
{
  const APP = /^(\.\.?\/)+(store|sync|access|db|net|config|model|myrole|relayself|privreceipts|enc\/runtime|runtime)(\.ts)?$/
  const lib = async (entry, name) => {
    const o = path.join(root, `tools/vectors/.${name}.mjs`)
    await build({ entryPoints: [path.join(root, entry)], bundle: true, platform: 'node', format: 'esm', outfile: o, logLevel: 'error',
      plugins: [{ name: 'no-app', setup(b) { b.onResolve({ filter: /^\./ }, (a) => { if (APP.test(a.path)) throw new Error(`${entry} imports app module ${a.path}`) ; return undefined }) } }] })
    return import(o + '?' + Date.now())
  }
  let G, F
  try { G = await lib('src/core/enc/groupkeys.ts', 'gkc'); check('groupkeys.ts bundles alone (no app module)', true) } catch (e) { check('groupkeys.ts bundles alone (no app module)', false, String(e.message)) }
  try { F = await lib('src/core/forms.ts', 'fmc'); check('forms.ts bundles alone (no app module)', true) } catch (e) { check('forms.ts bundles alone (no app module)', false, String(e.message)) }
  try { await lib('src/lib/threads.ts', 'tlc'); check('lib/threads.ts (the websites’ library) bundles alone (no app module)', true) } catch (e) { check('lib/threads.ts (the websites’ library) bundles alone (no app module)', false, String(e.message)) }
  // VECTORS_LIB=dist/lib/threads-<hash>.js: the same vectors against the BUILT library's own copies
  if (process.env.VECTORS_LIB) {
    const B = await import(path.resolve(process.env.VECTORS_LIB))
    G = B.groupkeys; F = B.forms
    check('the built library exports groupkeys and forms', !!G && !!F)
    console.log('groupkeys.json and forms.json below: against ' + path.basename(process.env.VECTORS_LIB))
  }
  const hx = (x) => Uint8Array.from(Buffer.from(x, 'hex'))
  if (G) {
    const gf = path.join(root, 'vectors/groupkeys.json'), v = JSON.parse(readFileSync(gf, 'utf8'))
    const v2 = (x) => (typeof x === 'string' ? x : 'ok')
    const tHosts = (known, dated) => ({ belfry: v.belfry, members: G.membersOf(v.members.hosts, v.relay, v.hosts_group),
      ...(known ? { knownListN: (a) => known[a] } : {}), // (a list known at every date)
      ...(dated ? { knownListN: (a, at) => { const l = (dated[a] ?? []).filter(([, d]) => d <= at); return l.length ? l[l.length - 1][0] : undefined } } : {}) })
    const tThread = { belfry: v.belfry, members: G.membersOf(v.members.thread, v.relay, v.thread_group) }
    check('groupkeys: the relay-signed members read', tHosts().members?.size === 2 && tThread.members?.size === 3)
    check('groupkeys: members signed by another key are refused', G.membersOf(v.members.hosts, v.belfry, v.hosts_group) === null)
    const parsed = {}
    for (const c of v.announcement_checks) {
      const got = G.checkAnnouncement(v.announcements[c.announcement], v.hosts_group, tHosts(c.known_list_n, c.known_lists), v.now)
      if (typeof got !== 'string') parsed[c.announcement] = got
      const okp = !c.parsed || (typeof got !== 'string' && got.Gp === c.parsed.Gp && got.n === c.parsed.n && (got.prev ?? null) === c.parsed.prev && got.maker === c.parsed.maker && got.account === c.parsed.account && eq(got.devices, c.parsed.devices))
      check(`groupkeys announcement: ${c.name} → ${c.expect}`, v2(got) === c.expect && okp, got)
    }
    const nameOf = (a) => Object.keys(parsed).find((n) => parsed[n].id === a?.id) ?? null
    for (const c of v.current) { const got = nameOf(G.currentGroupKey(c.valid.map((n) => parsed[n]), c.held.map((n) => v.announcements[n].id))); check(`groupkeys current: ${c.name}`, got === c.expect, got) }
    for (const c of v.opens) { let got; try { got = G.openAnnouncement(hx(v.secrets[c.device]), v.announcements[c.announcement], parsed[c.announcement]) } catch (e) { got = 'throws' } check(`groupkeys open: ${c.name}`, eq(got && got !== 'throws' ? { Gs: got.Gs, Gp: got.Gp, n: got.n } : got, c.expect), got) }
    for (const c of v.entries_match) check(`groupkeys entries: ${c.name}`, G.entriesMatch(parsed[c.announcement], c.devices) === c.expect)
    for (const c of v.stale) check(`groupkeys stale: ${c.name}`, G.isStale(parsed[c.announcement], c.now) === c.expect)
    for (const c of v.rotation) { const got = G.rotationDue(c.announcement ? parsed[c.announcement] : null, c.devices, c.now); check(`groupkeys rotation: ${c.name}`, eq(got, c.expect), got) }
    const tp = {}
    for (const c of v.thread_checks) {
      const got = G.checkThreadEnvelope(v.thread_envelopes[c.envelope], v.thread_group, tThread, v.now)
      if (typeof got !== 'string') tp[c.envelope] = got
      check(`groupkeys thread envelope: ${c.name} → ${c.expect}`, v2(got) === c.expect && (!c.parsed || (typeof got !== 'string' && got.Tp === c.parsed.Tp && eq(got.for ?? null, c.parsed.for) && eq(got.devices, c.parsed.devices))), got)
    }
    for (const c of v.thread_opens) {
      const by = c.by.device ? { device: hx(v.secrets[c.by.device]) } : { group: { Gs: v.group_secrets[c.by.group], Gp: parsed[c.by.group].Gp, group: v.hosts_group, n: parsed[c.by.group].n } }
      let got; try { got = G.openThreadEnvelope(v.thread_envelopes[c.envelope], tp[c.envelope], by) } catch { got = 'throws' }
      check(`groupkeys thread open: ${c.name}`, eq(got && got !== 'throws' ? { Ts: got.Ts, Tp: got.Tp } : got, c.expect), got)
    }
    for (const c of v.thread_current) check(`groupkeys thread current: ${c.name}`, G.currentThreadKey(c.envelopes.map((n) => tp[n])) === c.expect)
    for (const c of v.thread_reads) {
      const got = G.readThreadMessage(c.thread_key, v.thread_messages[c.message], v.thread_group, tThread)
      check(`groupkeys thread read: ${c.name} → ${c.expect}`, v2(got) === c.expect && (!c.rumor || (typeof got !== 'string' && got.rumor.content === c.rumor.content && got.seal.pubkey === c.seal_signer && eq(got.rumor.tags, c.rumor.tags))), got === 'ok' ? '' : got)
    }
    console.log('groupkeys.json sha256 ' + createHash('sha256').update(readFileSync(gf)).digest('hex'))
  }
  if (F) {
    const ff = path.join(root, 'vectors/forms.json'), v = JSON.parse(readFileSync(ff, 'utf8'))
    for (const c of v.form_cases) { const f = F.currentForm(c.events.map((n) => v.form_events[n]), v.event_id, c.hosts); check(`forms form: ${c.name}`, eq(f && { id: f.id, author: f.author, coord: f.coord, fields: f.fields }, c.expect), f) }
    for (const c of v.field_tags) check(`forms field tag: ${c.field.id}`, eq(F.fieldTag(c.field), c.tag) && eq(F.parseField(c.tag), c.field), F.fieldTag(c.field))
    const form = F.currentForm(Object.values(v.form_events), v.event_id, [v.keys.h1, v.keys.h2])
    for (const [n, vals] of Object.entries(v.answers_inputs)) { const r = v.answer_rumors[n]; const got = F.answersRumor(r.pubkey, form, v.event, 'standard', vals, r.created_at); check(`forms answers rumor: ${n}`, eq(got.tags, r.tags) && got.kind === 1069 && got.content === '', got.tags) }
    for (const c of v.current) { const a = F.currentAnswers(c.rumors.map((n) => v.answer_rumors[n]), c.author, v.event_id); check(`forms current answers: ${c.name}`, eq(a && { id: a.id, values: a.values }, c.expect), a) }
    for (const c of v.unanswered) { const a = c.rumor ? F.currentAnswers([v.answer_rumors[c.rumor]], v.keys.p, v.event_id) : null; const got = F.unanswered(form, a); check(`forms unanswered: ${c.name}`, eq(got, c.expect), got) }
    console.log('forms.json sha256 ' + createHash('sha256').update(readFileSync(ff)).digest('hex'))
  }
}

// dm-todos.json (CH-103, encrypted.md §30b) and personal-todos.json (§30) against src/core/convtodos.ts
{
  const o = path.join(root, 'tools/vectors/.convtodosc.mjs')
  await build({ entryPoints: [path.join(root, 'src/core/convtodos.ts')], bundle: true, platform: 'node', format: 'esm', outfile: o, logLevel: 'error' })
  const C = await import(o + '?' + Date.now())
  const f = path.join(root, 'vectors/dm-todos.json'), v = JSON.parse(readFileSync(f, 'utf8'))
  const after = (todos, id) => { const t = todos.find((y) => y.id === id); return t ? { title: t.title, done: t.done, assignee: t.assignee, comments: t.comments.length, ...(t.due !== undefined ? { due: t.due } : {}), ...(t.files.length ? { files: t.files } : {}), ...(t.description !== undefined ? { description: t.description } : {}), ...(t.edits.length ? { edits: t.edits } : {}) } : null }
  for (const conv of [v.one_to_one, v.group, v.edits]) {
    const seen = []
    for (const s of conv.steps) {
      seen.push(s.rumor)
      const todos = C.convTodos(seen, conv.people)
      const id = s.rumor.tags.find((t) => t[0] === 'e')?.[1] ?? s.rumor.id
      check(`dm-todos ${conv === v.edits ? 'files+edits' : conv.people.length === 2 ? '1:1' : 'group'}: ${s.name}`, (C.dropWhy(s.rumor, conv.people) === null) === (s.drop === null) && eq(after(todos, id), s.after) && eq(C.todoState(todos), s.header), { after: after(todos, id), header: C.todoState(todos) })
    }
  }
  for (const d of v.drop.cases) check(`dm-todos drop: ${d.why}`, C.dropWhy(d.rumor, v.drop.people) !== null)
  for (const sc of v.silent.cases) check(`dm-todos silent: ${sc.name}`, Object.entries(sc.copies).every(([p, want]) => C.silentCopy(sc.rumor, p) === want))
  // what goes on each outer copy when this device sends it (dm.ts silentFor = copyIsSilent with me = the sender):
  // the sender's copy always silent, the others as the vector says; a message (kind 14) with the same tags: only the sender's
  for (const sc of v.silent.cases) {
    const me = sc.rumor.pubkey
    check(`dm-todos outer copies: ${sc.name}`, Object.entries(sc.copies).every(([p, want]) => C.copyIsSilent(sc.rumor, p, me) === (p === me ? true : want)) && C.copyIsSilent(sc.rumor, me, me), Object.fromEntries(Object.keys(sc.copies).map((p) => [p.slice(0, 6), C.copyIsSilent(sc.rumor, p, me)])))
    check(`dm-todos outer copies, a message instead: ${sc.name}`, Object.keys(sc.copies).every((p) => C.copyIsSilent({ ...sc.rumor, kind: 14 }, p, me) === (p === me)))
  }
  // dm-todo-files.json (CH-111; iOS's cases for a conversation's to-do and comment with files) and todo-files.json
  // (a channel's 2100): the one reader rule
  {
    const fv = JSON.parse(readFileSync(path.join(root, 'vectors/dm-todo-files.json'), 'utf8'))
    const fld = (m, k) => { const x = m.slice(1).find((y) => y.startsWith(k + ' ')); return x ? x.slice(k.length + 1) : null }
    const shape = (m) => ({ url: fld(m, 'url'), m: fld(m, 'm'), alt: fld(m, 'alt'), dim: fld(m, 'dim'), ...C.fileState(m) })
    for (const c of fv.cases) {
      const todos = C.convTodos(c.rumors, fv.people).map((t) => ({ title: t.title, files: t.files.map(shape), comments: t.comments.map((x) => ({ text: x.text, files: (x.files ?? []).map(shape) })) }))
      const dropped = c.rumors.filter((r) => C.dropWhy(r, fv.people) !== null).map((r) => r.id)
      check(`dm-todo-files: ${c.name}`, eq(todos, c.todos) && eq(dropped, c.dropped), { todos, dropped })
    }
    const me = fv.people[0]
    for (const w of fv.write) check(`dm-todo-files write: ${w.name} (the web's field order)`, eq(w.imeta, ['imeta', `url ${w.file.url}`, `m ${w.file.m}`, `size ${w.file.size}`, `x ${w.file.x}`, `ox ${w.file.ox}`, 'encryption-algorithm aes-gcm', `decryption-key ${w.file.key}`, `decryption-nonce ${w.file.nonce}`, ...(w.file.dim ? [`dim ${w.file.dim}`] : []), ...(!w.file.m.startsWith('image/') && !w.file.m.startsWith('audio/') && w.file.name ? [`alt ${w.file.name.slice(0, 120)}`] : [])]) && !!me)
    const cv = JSON.parse(readFileSync(path.join(root, 'vectors/todo-files.json'), 'utf8'))
    for (const c of cv.cases) {
      const r = C.titleAndFiles({ content: c.content, tags: c.tags })
      check(`todo-files (channel): ${c.name}`, r.title === c.title && eq(r.files.map((m) => ({ url: fld(m, 'url'), m: fld(m, 'm'), alt: fld(m, 'alt'), dim: fld(m, 'dim') })), c.files), r)
    }
  }
  console.log('dm-todos.json sha256 ' + createHash('sha256').update(readFileSync(f)).digest('hex'))
  // personal-todos.json: the conversation of one (people = [me]) gives the same
  const pv = JSON.parse(readFileSync(path.join(root, 'vectors/personal-todos.json'), 'utf8'))
  const seen = []
  for (const s of pv.steps) {
    seen.push(s.rumor)
    const todos = C.convTodos(seen, [pv.me])
    const id = pv.steps[0].rumor.id
    check(`personal-todos as a conversation of one: ${s.name}`, eq(after(todos, id), s.after), after(todos, id))
  }
  for (const d of pv.drop) check(`personal-todos as a conversation of one, dropped: ${d.why}`, C.dropWhy(d.rumor, [pv.me]) !== null)
}
// todo-move.json (CH-109): the old place, the new place, and what a move sends, against src/core/convtodos.ts
{
  const o = path.join(root, 'tools/vectors/.convtodosm2.mjs')
  await build({ entryPoints: [path.join(root, 'src/core/convtodos.ts')], bundle: true, platform: 'node', format: 'esm', outfile: o, logLevel: 'error' })
  const C = await import(o + '?' + Date.now())
  const f = path.join(root, 'vectors/todo-move.json'), v = JSON.parse(readFileSync(f, 'utf8'))
  const after = (todos, id) => { const t = todos.find((y) => y.id === id); return t ? { title: t.title, done: t.done, assignee: t.assignee, comments: t.comments.length, ...(t.due !== undefined ? { due: t.due } : {}), ...(t.description ? { description: t.description } : {}), ...(t.moved ? { moved: t.moved } : {}), ...(t.movedFrom ? { movedFrom: t.movedFrom } : {}) } : null }
  for (const [nm, conv] of [['old place', v.old_place], ['new place', v.new_place]]) {
    const seen = []
    for (const s of conv.steps) {
      seen.push(s.rumor)
      const id = s.rumor.tags.find((t) => t[0] === 'e')?.[1] ?? s.rumor.id
      const got = after(C.convTodos(seen, conv.people), id)
      check(`todo-move ${nm}: ${s.name}`, (C.dropWhy(s.rumor, conv.people) === null) === (s.drop === null) && eq(got, s.after), got)
    }
    // any order gives the same
    const last = conv.steps[conv.steps.length - 1], lid = last.rumor.tags.find((t) => t[0] === 'e')?.[1] ?? last.rumor.id
    check(`todo-move ${nm}: the rumors in reverse order give the same`, eq(after(C.convTodos([...seen].reverse(), conv.people), lid), last.after))
  }
  for (const c of v.sends.cases) {
    const m = C.moveParts(c.todo, c.from, c.to, (pk) => c.new_place_readers.includes(pk))
    check(`todo-move sends: ${c.name}`, m.first === c.first && eq(m.todo, c.new_2100) && eq(m.state, c.state) && eq(m.old(v.sends.new_id), c.old_2101), { first: m.first, todo: m.todo, state: m.state, old: m.old(v.sends.new_id) })
  }
  console.log('todo-move.json sha256 ' + createHash('sha256').update(readFileSync(f)).digest('hex'))
}
process.exit(bad ? 1 : 0)
