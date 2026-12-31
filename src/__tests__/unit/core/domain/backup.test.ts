import { describe, it, expect } from 'vitest'
import {
  BACKUP_FORMAT_VERSION,
  mergeRelation,
  mergeSnapshots,
  parseSnapshot,
  type BackupContact,
  type BackupContactEntry,
  type BackupRelation,
  type BackupSnapshot,
} from '@/core/domain/backup'

const PUB = (c: string) => c.repeat(64)

const contact = (id: string, version: number, changeId: string, name = id): BackupContactEntry => ({
  id, version, changeId, name, addresses: [], createdAt: 1, updatedAt: 1,
})
const tomb = (id: string, version: number, changeId: string): BackupContact => ({ id, version, changeId, deleted: true })
const relation = (c: string, version: number, changeId: string, extra: Partial<BackupRelation> = {}): BackupRelation => ({
  pubkey: PUB(c), state: 'friend', version, changeId, closedAt: 0, ...extra,
})
const snap = (contacts: BackupContact[], relations: BackupRelation[] = []): BackupSnapshot => ({
  format: BACKUP_FORMAT_VERSION, generation: 'g', createdAt: 10, contacts, relations,
})

describe('mergeSnapshots', () => {
  it('keeps items found on only one side', () => {
    const merged = mergeSnapshots(snap([contact('a', 1, 'x')]), snap([contact('b', 1, 'x')]))

    expect(merged.contacts.map((c) => c.id)).toEqual(['a', 'b'])
  })

  it('the higher version wins, whichever side holds it', () => {
    const older = contact('a', 1, 'z', 'old')
    const newer = contact('a', 2, 'a', 'new')

    expect(mergeSnapshots(snap([older]), snap([newer])).contacts).toEqual([newer])
    expect(mergeSnapshots(snap([newer]), snap([older])).contacts).toEqual([newer])
  })

  it('a tie in version goes to the higher change id on both devices alike', () => {
    const x = contact('a', 2, 'aaa', 'x')
    const y = contact('a', 2, 'bbb', 'y')

    expect(mergeSnapshots(snap([x]), snap([y])).contacts).toEqual([y])
    expect(mergeSnapshots(snap([y]), snap([x])).contacts).toEqual([y])
  })

  it('an identical copy changes nothing, so merging twice gives the same result', () => {
    const a = snap([contact('a', 2, 'x')], [relation('1', 1, 'x')])
    const once = mergeSnapshots(a, a)

    expect(once).toEqual(a)
    expect(mergeSnapshots(once, a)).toEqual(once)
  })

  it('a deletion beats an older copy of the contact, and an older deletion loses', () => {
    expect(mergeSnapshots(snap([contact('a', 1, 'x')]), snap([tomb('a', 2, 'x')])).contacts).toEqual([tomb('a', 2, 'x')])
    expect(mergeSnapshots(snap([tomb('a', 1, 'x')]), snap([contact('a', 2, 'x')])).contacts[0]).toMatchObject({ name: 'a' })
  })

  it('keeps the later closedAt even when the other copy has the higher version', () => {
    // I declined at t=1000 on one device; the other device never saw that and went on to v7
    const declinedHere = relation('1', 6, 'a', { state: 'none', closedAt: 1000 })
    const movedOn = relation('1', 7, 'b', { state: 'incoming', receivedAt: 5, closedAt: 0 })

    for (const [local, remote] of [[declinedHere, movedOn], [movedOn, declinedHere]]) {
      const [kept] = mergeSnapshots(snap([], [local]), snap([], [remote])).relations
      expect(kept).toMatchObject({ version: 7, state: 'incoming', closedAt: 1000 })
    }
  })

  it('gives the same result whichever side merges, for contacts and relations alike', () => {
    const a = snap([contact('a', 2, 'x'), contact('b', 1, 'x'), tomb('c', 3, 'x')], [relation('1', 2, 'x'), relation('2', 1, 'y', { closedAt: 7 })])
    const b = snap([contact('a', 2, 'y'), tomb('b', 2, 'x'), contact('c', 2, 'x')], [relation('1', 3, 'x', { closedAt: 3 }), relation('2', 1, 'z')])

    expect(mergeSnapshots(a, b)).toEqual(mergeSnapshots(b, a))
  })

  it('gives the same result however three copies are merged', () => {
    const a = snap([contact('a', 1, 'x')], [relation('1', 1, 'x', { closedAt: 1 })])
    const b = snap([contact('a', 2, 'x'), contact('b', 1, 'x')], [relation('1', 2, 'x', { closedAt: 5 })])
    const c = snap([contact('b', 3, 'x')], [relation('1', 2, 'y', { closedAt: 2 }), relation('2', 1, 'x')])

    expect(mergeSnapshots(mergeSnapshots(a, b), c)).toEqual(mergeSnapshots(a, mergeSnapshots(b, c)))
    expect(mergeSnapshots(mergeSnapshots(a, b), c)).toEqual(mergeSnapshots(mergeSnapshots(c, b), a))
  })

  it('settles two different copies with the same version and change id the same way on both devices', () => {
    const x = contact('a', 2, 'same', 'x')
    const y = contact('a', 2, 'same', 'y')

    expect(mergeSnapshots(snap([x]), snap([y])).contacts).toEqual(mergeSnapshots(snap([y]), snap([x])).contacts)
    expect(mergeSnapshots(snap([x]), snap([y])).contacts).toHaveLength(1)
    // a deletion and a live copy at the same version alike
    expect(mergeSnapshots(snap([tomb('a', 2, 'same')]), snap([x])).contacts).toEqual(
      mergeSnapshots(snap([x]), snap([tomb('a', 2, 'same')])).contacts,
    )
  })

  it('folds a repeated id inside one side to its newest copy, so merging a snapshot with itself changes nothing', () => {
    const odd = snap([contact('a', 2, 'x'), contact('a', 1, 'x')])

    expect(mergeSnapshots(odd, odd).contacts).toEqual([contact('a', 2, 'x')])
    expect(mergeSnapshots(odd, snap([])).contacts).toEqual(mergeSnapshots(snap([]), odd).contacts)
  })

  it('lists items in a fixed order so two devices write the same bytes', () => {
    const items = [contact('b', 1, 'x'), contact('a', 1, 'x'), contact('c', 1, 'x')]
    const rels = [relation('3', 1, 'x'), relation('1', 1, 'x'), relation('2', 1, 'x')]

    expect(mergeSnapshots(snap(items, rels), snap([])).contacts.map((c) => c.id)).toEqual(['a', 'b', 'c'])
    expect(mergeSnapshots(snap([]), snap([...items].reverse(), [...rels].reverse())).contacts.map((c) => c.id)).toEqual(['a', 'b', 'c'])
    expect(mergeSnapshots(snap([], rels), snap([])).relations.map((r) => r.pubkey)).toEqual([PUB('1'), PUB('2'), PUB('3')])
  })

  it('keeps this device\'s generation and time', () => {
    expect(mergeSnapshots({ ...snap([]), generation: 'mine', createdAt: 5 }, { ...snap([]), generation: 'theirs' })).toMatchObject({
      generation: 'mine', createdAt: 5,
    })
  })
})

describe('parseSnapshot', () => {
  const full = snap(
    [
      { ...contact('a', 1, 'x'), addresses: [{ id: 'k', value: 'ann@d.test', type: 'nip05', label: 'work' }] },
      tomb('b', 2, 'y'),
    ],
    [relation('1', 1, 'x', { state: 'incoming', receivedAt: 5 })],
  )

  it('reads back how a request was answered, and a relation without one stays without', () => {
    const withAnswer = snap([], [
      relation('1', 2, 'x', { state: 'friend', answered: { outcome: 'accepted', at: 7 } }),
      relation('2', 1, 'y', { state: 'none', closedAt: 3 }),
    ])
    const result = parseSnapshot(JSON.parse(JSON.stringify(withAnswer)))
    expect(result).toEqual({ ok: true, value: withAnswer })
  })

  it('reads back what was written', () => {
    const result = parseSnapshot(JSON.parse(JSON.stringify(full)))

    expect(result).toEqual({ ok: true, value: full })
  })

  it('keeps a default address that names one of the contact\'s addresses', () => {
    const withDefault = snap([{ ...contact('a', 1, 'x'), addresses: [{ id: 'k', value: 'ann@d.test', type: 'nip05' }], defaultAddressId: 'k' }])

    expect(parseSnapshot(JSON.parse(JSON.stringify(withDefault)))).toEqual({ ok: true, value: withDefault })
  })

  it('drops a default address that names none of them, and keeps the contact', () => {
    const bad = snap([{ ...contact('a', 1, 'x'), addresses: [{ id: 'k', value: 'ann@d.test', type: 'nip05' }], defaultAddressId: 'zzz' }])

    const result = parseSnapshot(JSON.parse(JSON.stringify(bad)))

    expect(result.ok && result.value.contacts[0]).toEqual({ ...bad.contacts[0], defaultAddressId: undefined })
    expect(result.ok && result.value.contacts[0]).not.toHaveProperty('defaultAddressId')
  })

  it('refuses a format newer than this app knows, apart from a broken one', () => {
    expect(parseSnapshot({ ...full, format: 2 })).toEqual({ ok: false, error: 'unsupported-version' })
    for (const format of [0, 1.5, Infinity, NaN, '1']) {
      expect(parseSnapshot({ ...full, format })).toEqual({ ok: false, error: 'invalid' })
    }
  })

  it('drops a deleted contact\'s data and anything it does not know, instead of carrying it along', () => {
    const dirty = {
      ...full,
      extra: 'x',
      contacts: [
        { ...tomb('b', 2, 'y'), name: 'secret', addresses: [{ id: 'k', value: 'v', type: 'npub' }] },
        { ...contact('a', 1, 'x'), stray: 1, addresses: [{ id: 'k', value: 'v', type: 'npub', stray: 1 }] },
      ],
      relations: [{ ...relation('1', 1, 'x'), source: 'local', stray: 1 }],
    }

    expect(parseSnapshot(dirty)).toEqual({
      ok: true,
      value: {
        ...full,
        contacts: [tomb('b', 2, 'y'), { ...contact('a', 1, 'x'), addresses: [{ id: 'k', value: 'v', type: 'npub' }] }],
        relations: [relation('1', 1, 'x')],
      },
    })
  })

  const broken: [string, (s: Record<string, unknown>) => unknown][] = [
    ['not an object', () => 'text'],
    ['an array', () => []],
    ['an object that only inherits its fields', (s) => Object.create(s)],
    ['no format', (s) => ({ ...s, format: undefined })],
    ['no generation', (s) => ({ ...s, generation: 7 })],
    ['a bad time', (s) => ({ ...s, createdAt: -1 })],
    ['contacts not a list', (s) => ({ ...s, contacts: {} })],
    ['a contact with no id', (s) => ({ ...s, contacts: [{ ...contact('a', 1, 'x'), id: '' }] })],
    ['a contact with a fractional version', (s) => ({ ...s, contacts: [contact('a', 1.5, 'x')] })],
    ['a contact with a version too big to count', (s) => ({ ...s, contacts: [contact('a', 2 ** 53, 'x')] })],
    ['a contact with no name', (s) => ({ ...s, contacts: [{ ...contact('a', 1, 'x'), name: undefined }] })],
    ['a contact with an odd deleted flag', (s) => ({ ...s, contacts: [{ ...contact('a', 1, 'x'), deleted: 'yes' }] })],
    ['an address of an unknown type', (s) => ({ ...s, contacts: [{ ...contact('a', 1, 'x'), addresses: [{ id: 'k', value: 'v', type: 'email' }] }] })],
    ['an address with no id', (s) => ({ ...s, contacts: [{ ...contact('a', 1, 'x'), addresses: [{ id: '', value: 'v', type: 'npub' }] }] })],
    ['two addresses with one id', (s) => ({ ...s, contacts: [{ ...contact('a', 1, 'x'), addresses: [{ id: 'k', value: 'v', type: 'npub' }, { id: 'k', value: 'w', type: 'npub' }] }] })],
    ['an address with too much data', (s) => ({ ...s, contacts: [{ ...contact('a', 1, 'x'), addresses: [{ id: 'k', value: 'v', type: 'npub', capabilities: { big: 'x'.repeat(5000) } }] }] })],
    ['a contact with too many addresses', (s) => ({ ...s, contacts: [{ ...contact('a', 1, 'x'), addresses: Array.from({ length: 101 }, (_, i) => ({ id: `k${i}`, value: 'v', type: 'npub' })) }] })],
    ['a name that is too long', (s) => ({ ...s, contacts: [contact('a', 1, 'x', 'n'.repeat(5000))] })],
    ['two contacts with one id', (s) => ({ ...s, contacts: [contact('a', 1, 'x'), contact('a', 2, 'x')] })],
    ['a deleted and a live contact with one id', (s) => ({ ...s, contacts: [contact('a', 1, 'x'), tomb('a', 2, 'x')] })],
    ['more contacts than allowed', (s) => ({ ...s, contacts: Array.from({ length: 50_001 }, (_, i) => tomb(String(i), 1, 'x')) })],
    ['a relation with a short pubkey', (s) => ({ ...s, relations: [{ ...relation('1', 1, 'x'), pubkey: 'abc' }] })],
    ['a relation with an upper-case pubkey', (s) => ({ ...s, relations: [{ ...relation('1', 1, 'x'), pubkey: 'A'.repeat(64) }] })],
    ['two relations with one pubkey', (s) => ({ ...s, relations: [relation('1', 1, 'x'), relation('1', 2, 'x')] })],
    ['a relation in an unknown state', (s) => ({ ...s, relations: [{ ...relation('1', 1, 'x'), state: 'maybe' }] })],
    ['an answer with an unknown outcome', (s) => ({ ...s, relations: [{ ...relation('1', 1, 'x'), answered: { outcome: 'maybe', at: 5 } }] })],
    ['an answer with a text time', (s) => ({ ...s, relations: [{ ...relation('1', 1, 'x'), answered: { outcome: 'accepted', at: '5' } }] })],
    ['an answer dated after the file was written', (s) => ({ ...s, relations: [relation('1', 1, 'x', { answered: { outcome: 'declined', at: 1e15 } })] })],
    ['a relation with a text time', (s) => ({ ...s, relations: [{ ...relation('1', 1, 'x'), receivedAt: '5' }] })],
    ['a relation closed after the file was written', (s) => ({ ...s, relations: [relation('1', 1, 'x', { closedAt: 1e15 })] })],
    ['a request received after the file was written', (s) => ({ ...s, relations: [relation('1', 1, 'x', { state: 'incoming', receivedAt: 1e15 })] })],
    ['a waiting request with no time', (s) => ({ ...s, relations: [relation('1', 1, 'x', { state: 'incoming' })] })],
    ['a sent request with no time', (s) => ({ ...s, relations: [relation('1', 1, 'x', { state: 'outgoing' })] })],
  ]

  it.each(broken)('refuses %s', (_name, make) => {
    expect(parseSnapshot(make(full as unknown as Record<string, unknown>))).toEqual({ ok: false, error: 'invalid' })
  })

describe('mergeRelation', () => {
  it('gives the same answer as merging two snapshots that hold one relation each', () => {
    const a = relation('1', 2, 'a', { closedAt: 100 })
    const b = relation('1', 1, 'b', { closedAt: 900, state: 'blocked' })

    expect(mergeRelation(a, b)).toEqual(mergeSnapshots(snap([], [a]), snap([], [b])).relations[0])
    expect(mergeRelation(a, b)).toEqual(mergeRelation(b, a))
    expect(mergeRelation(a, b)).toMatchObject({ version: 2, closedAt: 900 })
  })
})
})

describe('the number of my receive key in a backup', () => {
  const withEpoch = (inboxEpoch?: number): BackupSnapshot => ({ ...snap([]), ...(inboxEpoch === undefined ? {} : { inboxEpoch }) })

  it('is read back, and 0 is a number like any other', () => {
    expect(parseSnapshot(JSON.parse(JSON.stringify(withEpoch(3))))).toEqual({ ok: true, value: withEpoch(3) })
    expect(parseSnapshot(JSON.parse(JSON.stringify(withEpoch(0))))).toEqual({ ok: true, value: withEpoch(0) })
  })

  it('may be absent, as in a backup an older app made', () => {
    const parsed = parseSnapshot(JSON.parse(JSON.stringify(withEpoch())))

    expect(parsed).toEqual({ ok: true, value: withEpoch() })
    expect(parsed.ok && 'inboxEpoch' in parsed.value).toBe(false)
  })

  it.each([['negative', -1], ['fractional', 1.5], ['text', '2'], ['too large', Number.MAX_SAFE_INTEGER + 2], ['null', null]])(
    'makes the whole file invalid when it is %s',
    (_name, bad) => {
      expect(parseSnapshot({ ...JSON.parse(JSON.stringify(snap([]))), inboxEpoch: bad })).toEqual({ ok: false, error: 'invalid' })
    },
  )

  it('merges to the higher number, whichever side holds it', () => {
    expect(mergeSnapshots(withEpoch(1), withEpoch(4)).inboxEpoch).toBe(4)
    expect(mergeSnapshots(withEpoch(4), withEpoch(1)).inboxEpoch).toBe(4)
  })

  it('keeps the number that exists when only one side has one', () => {
    expect(mergeSnapshots(withEpoch(), withEpoch(2)).inboxEpoch).toBe(2)
    expect(mergeSnapshots(withEpoch(2), withEpoch()).inboxEpoch).toBe(2)
  })

  it('adds none when neither side has one', () => {
    expect(mergeSnapshots(withEpoch(), withEpoch())).not.toHaveProperty('inboxEpoch')
  })
})
