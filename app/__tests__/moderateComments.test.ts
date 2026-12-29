/**
 * @jest-environment node
 */

import {
  RulesTestEnvironment,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import { jest } from '@jest/globals';
import {
  CommentForModerationT,
  CommentForModerationV,
  CommentForModerationWithIdT,
  DBPuzzleT,
} from '../lib/dbtypes.js';
import {
  getCollection,
  mapEachResult,
  overrideFirestore,
  overrideToFirestore,
} from '../lib/firebaseAdminWrapper.js';
import { convertTimestamps } from '../lib/firebaseWrapper.js';
import { getMockedPuzzle } from '../lib/getMockedPuzzle.js';
import { Timestamp } from '../lib/timestamp.js';

// moderateComments loads puzzles using the client SDK, use the test db instead
jest.unstable_mockModule('../lib/dbUtils.js', () => ({
  getFromDB: async (collection: string, id: string) =>
    // eslint-disable-next-line @typescript-eslint/no-unsafe-return
    (await getCollection(collection).doc(id).get()).data(),
}));
const { moderateComments } = await import('../lib/comments.js');

const puzzleId = 'puzzle';

function getComment(
  fields?: Partial<CommentForModerationT>
): CommentForModerationT {
  return {
    c: 'comment text',
    a: 'mike',
    n: 'Mike',
    t: 10.5,
    ch: false,
    do: false,
    p: Timestamp.fromMillis(Date.UTC(2022, 1, 1)),
    pid: puzzleId,
    rt: null,
    ...fields,
  };
}

const getCommentsForModeration = (skipMalformed?: boolean) =>
  mapEachResult(
    getCollection('cfm'),
    CommentForModerationV,
    (cfm, docId): CommentForModerationWithIdT => ({ ...cfm, i: docId }),
    skipMalformed
  );

let testEnv: RulesTestEnvironment;

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'demo-moderate-testing',
    firestore: { host: 'localhost', port: 8080 },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

afterEach(() => {
  overrideFirestore(null);
  overrideToFirestore(null);
});

afterAll(async () => {
  await testEnv.cleanup();
});

async function withFirestore(callback: () => Promise<void>) {
  await testEnv.withSecurityRulesDisabled(async (ctxt) => {
    overrideFirestore(
      ctxt.firestore() as unknown as FirebaseFirestore.Firestore
    );
    overrideToFirestore(convertTimestamps);
    await getCollection('c')
      .doc(puzzleId)
      .set(getMockedPuzzle({ cs: [] }));
    await callback();
  });
}

const getPuzzle = async () =>
  (await getCollection('c').doc(puzzleId).get()).data() as DBPuzzleT;

test('should publish the other comments if one is malformed', async () => {
  await withFirestore(async () => {
    await getCollection('cfm').doc('bad').set({ c: 'x', a: 'jared' });
    await getCollection('cfm').doc('good').set(getComment());

    await expect(getCommentsForModeration()).rejects.toThrow(
      'Malformed content'
    );

    await moderateComments(await getCommentsForModeration(true), [], []);
    expect((await getPuzzle()).cs?.map((c) => c.i)).toEqual(['good']);
  });
});

test('should publish the other comments if a reply has no parent', async () => {
  await withFirestore(async () => {
    await getCollection('cfm').doc('1').set(getComment());
    await getCollection('cfm')
      .doc('2')
      .set(getComment({ rt: 'nope' }));
    await getCollection('cfm')
      .doc('3')
      .set(getComment({ rt: '1' }));

    await moderateComments(await getCommentsForModeration(), [], []);

    const comments = (await getPuzzle()).cs;
    expect(comments?.map((c) => c.i)).toEqual(['1']);
    expect(comments?.[0]?.r?.map((c) => c.i)).toEqual(['3']);
    expect((await getCollection('cfm').get()).size).toBe(0);
  });
});

test('should publish the other comments if a puzzle id is invalid', async () => {
  await withFirestore(async () => {
    await getCollection('cfm')
      .doc('1')
      .set(getComment({ pid: '__proto__' }));
    await getCollection('cfm').doc('2').set(getComment());

    await moderateComments(await getCommentsForModeration(), [], []);
    expect((await getPuzzle()).cs?.map((c) => c.i)).toEqual(['2']);
    // It used to be written to Object.prototype
    expect('cs' in {}).toBe(false);
  });
});

test("should publish the other comments if one puzzle can't be updated", async () => {
  await withFirestore(async () => {
    await getCollection('c')
      .doc('full')
      .set(getMockedPuzzle({ cs: [] }));
    // Together these are over the size limit for a document
    const tooLong = getComment({ pid: 'full', c: 'x'.repeat(600_000) });
    await getCollection('cfm').doc('1').set(tooLong);
    await getCollection('cfm').doc('2').set(tooLong);
    await getCollection('cfm').doc('3').set(getComment());

    await moderateComments(await getCommentsForModeration(), [], []);
    expect((await getPuzzle()).cs?.map((c) => c.i)).toEqual(['3']);
  });
});
