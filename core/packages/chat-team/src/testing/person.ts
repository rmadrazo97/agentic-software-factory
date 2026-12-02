// A stand-in for v0.8's person lookup (`person_ids`): one fixed opaque UUID per forge ID, so a
// test can name the person a link holds. Test code only.

/** The opaque person ID of a forge user, as the service's `personOf` would answer it. */
function personIdOf(forgeId: number): string {
  if (!Number.isSafeInteger(forgeId) || forgeId < 1) throw new Error('not a forge id');
  return `00000000-0000-4000-8000-${String(forgeId).padStart(12, '0')}`;
}

/** `ChatLinksOptions.personOf` for tests; `.sync` gives the same ID without a promise. */
export const fakePersonOf = Object.assign(async (forgeId: number) => personIdOf(forgeId), { sync: personIdOf });
