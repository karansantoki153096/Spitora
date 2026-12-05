import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  type QueryDocumentSnapshot,
  type DocumentData,
  type Unsubscribe,
} from 'firebase/firestore';
import type { CurrencyCode, Expense, ExpenseCategory, PaymentMethod, SplitMode, Trip } from '../types/trip.ts';
import {
  getFirebaseAuth,
  getFirestoreDb,
  handleFirestoreError,
  isFirestoreConfigured,
  OperationType,
} from './firebase.ts';
import {
  buildCloudRosterMembers,
  CLOUD_MAX_DESTINATION_LENGTH,
  CLOUD_MAX_NAME_LENGTH,
  CLOUD_MAX_ROSTER_MEMBERS,
  CLOUD_MAX_TRIP_NAME_LENGTH,
  normalizeCloudRole,
  sanitizeCloudId,
  sanitizeCloudInviteCode,
  truncateCloudString,
  type CloudInviteJoiner,
  type CloudRosterMember,
  type CloudTripRoster,
} from './firestoreMemberSync.ts';
import {
  serializeChatMessageForCloud,
  serializeExpenseForCloud,
  serializeSettlementForCloud,
  type CloudChatMessageDoc,
  type CloudExpenseDoc,
  type CloudSettlementDoc,
} from './firestoreTripDataSync.ts';

function getVerifiedCurrentUid(): string | null {
  if (!isFirestoreConfigured()) return null;
  try {
    const user = getFirebaseAuth().currentUser;
    if (!user?.uid || !user.emailVerified) return null;
    return sanitizeCloudId(user.uid);
  } catch {
    return null;
  }
}

export function isFirestoreSyncReady(): boolean {
  return Boolean(getVerifiedCurrentUid() && getFirestoreDb());
}

const inFlightOwnerSyncs = new Map<string, Promise<boolean>>();
const inFlightJoinPublishes = new Map<
  string,
  Promise<{ synced: boolean; tripId?: string; role?: 'editor' | 'viewer' }>
>();

export async function inspectCloudTripInvite(rawInviteCode: string): Promise<{
  exists: boolean;
  ownerUid?: string;
  tripId?: string;
  defaultRole?: 'editor' | 'viewer';
  status?: string;
}> {
  const uid = getVerifiedCurrentUid();
  const db = getFirestoreDb();
  const inviteCode = sanitizeCloudInviteCode(rawInviteCode);
  if (!uid || !db || !inviteCode) {
    return { exists: false };
  }
  const path = `tripInvites/${inviteCode}`;
  try {
    const snap = await getDoc(doc(db, 'tripInvites', inviteCode));
    if (!snap.exists()) {
      return { exists: false };
    }
    const d = snap.data();
    return {
      exists: true,
      ownerUid: typeof d.ownerUid === 'string' ? d.ownerUid : undefined,
      tripId: typeof d.tripId === 'string' ? d.tripId : undefined,
      defaultRole: normalizeCloudRole(d.defaultRole),
      status: typeof d.status === 'string' ? d.status : undefined,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

/**
 * Watches a TripInvite doc so a bootstrapped friend whose owner has not yet published
 * to Firestore automatically publishes their joiner record the instant the owner does.
 */
export function subscribeCloudTripInvite(
  rawInviteCode: string,
  onInvite: (info: {
    exists: boolean;
    ownerUid?: string;
    tripId?: string;
    defaultRole?: 'editor' | 'viewer';
    status?: string;
  }) => void
): Unsubscribe {
  const db = getFirestoreDb();
  const inviteCode = sanitizeCloudInviteCode(rawInviteCode);
  if (!db || !inviteCode) {
    return () => {};
  }
  const path = `tripInvites/${inviteCode}`;
  return onSnapshot(
    doc(db, 'tripInvites', inviteCode),
    (snap) => {
      if (!snap.exists()) {
        onInvite({ exists: false });
        return;
      }
      const d = snap.data();
      onInvite({
        exists: true,
        ownerUid: typeof d.ownerUid === 'string' ? d.ownerUid : undefined,
        tripId: typeof d.tripId === 'string' ? d.tripId : undefined,
        defaultRole: normalizeCloudRole(d.defaultRole),
        status: typeof d.status === 'string' ? d.status : undefined,
      });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch {
        // Non-fatal in listener callback
      }
    }
  );
}

/**
 * Publishes or updates the owner's TripInvite and TripRoster in Cloud Firestore
 * so friends joining on any URL/device sync back to the owner in real time.
 */
export async function syncOwnerTripToFirestore(
  trip: Trip,
  ownerName: string,
  joinerUidByAppUserId: ReadonlyMap<string, string> = new Map()
): Promise<boolean> {
  const ownerUid = getVerifiedCurrentUid();
  const db = getFirestoreDb();
  if (!ownerUid || !db || !trip.inviteCode) return false;

  const inviteCode = sanitizeCloudInviteCode(trip.inviteCode);
  const tripId = sanitizeCloudId(trip.id);
  if (!inviteCode || !tripId) return false;

  const lockKey = `${tripId}:${inviteCode}`;
  const prev = inFlightOwnerSyncs.get(lockKey);
  const task = (async () => {
    if (prev) {
      await prev.catch(() => {});
    }
    return runSyncOwnerTripToFirestore(
      db,
      ownerUid,
      tripId,
      inviteCode,
      trip,
      ownerName,
      joinerUidByAppUserId
    );
  })();
  inFlightOwnerSyncs.set(lockKey, task);
  try {
    return await task;
  } finally {
    if (inFlightOwnerSyncs.get(lockKey) === task) {
      inFlightOwnerSyncs.delete(lockKey);
    }
  }
}

async function runSyncOwnerTripToFirestore(
  db: NonNullable<ReturnType<typeof getFirestoreDb>>,
  ownerUid: string,
  tripId: string,
  inviteCode: string,
  trip: Trip,
  ownerName: string,
  joinerUidByAppUserId: ReadonlyMap<string, string>
): Promise<boolean> {
  const cleanOwnerName = truncateCloudString(ownerName, CLOUD_MAX_NAME_LENGTH, 'Trip Organizer');
  const cleanTripName = truncateCloudString(trip.name, CLOUD_MAX_TRIP_NAME_LENGTH, 'Shared Trip');
  const cleanDestination = truncateCloudString(
    trip.destination || '',
    CLOUD_MAX_DESTINATION_LENGTH,
    ''
  );
  const defaultRole = normalizeCloudRole(trip.inviteDefaultRole);

  // 1. Upsert /tripInvites/{inviteCode}
  const invitePath = `tripInvites/${inviteCode}`;
  const inviteRef = doc(db, 'tripInvites', inviteCode);
  try {
    const existingInvite = await getDoc(inviteRef);
    if (!existingInvite.exists()) {
      await setDoc(inviteRef, {
        inviteCode,
        tripId,
        ownerUid,
        ownerName: cleanOwnerName,
        tripName: cleanTripName,
        destination: cleanDestination,
        defaultRole,
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const data = existingInvite.data();
      if (data?.ownerUid === ownerUid && data?.status === 'active') {
        await updateDoc(inviteRef, {
          ownerName: cleanOwnerName,
          tripName: cleanTripName,
          destination: cleanDestination,
          defaultRole,
          status: 'active',
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, invitePath);
  }

  // 2. Upsert /tripRosters/{tripId}
  // Strictly build memberUids & editorUids from CURRENT trip.members (preserving existing UIDs
  // only for members still present in trip.members) so removed members lose access immediately.
  const rosterPath = `tripRosters/${tripId}`;
  const rosterRef = doc(db, 'tripRosters', tripId);
  const safeVersion = Math.max(1, Math.min(1_000_000, Math.floor(trip.version || 1)));

  try {
    const existingRoster = await getDoc(rosterRef);
    const existingParsed = existingRoster.exists()
      ? parseCloudTripRosterData(existingRoster.data())
      : null;
    const { memberUids, editorUids, members } = buildCloudRosterMembers(
      trip,
      ownerUid,
      joinerUidByAppUserId,
      existingParsed?.members ?? []
    );

    if (!existingRoster.exists()) {
      await setDoc(rosterRef, {
        tripId,
        inviteCode,
        ownerUid,
        tripName: cleanTripName,
        defaultRole,
        memberUids,
        editorUids,
        members,
        version: safeVersion,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const data = existingRoster.data();
      if (data?.ownerUid === ownerUid) {
        await updateDoc(rosterRef, {
          inviteCode,
          tripName: cleanTripName,
          defaultRole,
          memberUids: memberUids.slice(0, CLOUD_MAX_ROSTER_MEMBERS),
          editorUids: editorUids.slice(0, CLOUD_MAX_ROSTER_MEMBERS),
          members,
          version: safeVersion,
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, rosterPath);
  }

  return true;
}

/**
 * Deletes a removed member's Cloud Firestore joiner record so they are never ghost-re-added.
 */
export async function removeCloudInviteJoiner(
  rawInviteCode: string,
  rawJoinerUid: string
): Promise<boolean> {
  const ownerUid = getVerifiedCurrentUid();
  const db = getFirestoreDb();
  const inviteCode = sanitizeCloudInviteCode(rawInviteCode);
  const joinerUid = sanitizeCloudId(rawJoinerUid);
  if (!ownerUid || !db || !inviteCode || !joinerUid) return false;

  const path = `tripInvites/${inviteCode}/joiners/${joinerUid}`;
  try {
    await deleteDoc(doc(db, 'tripInvites', inviteCode, 'joiners', joinerUid));
    return true;
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.DELETE, path);
    } catch {
      return false;
    }
    return false;
  }
}

/**
 * Marks a rotated invite code as revoked in Cloud Firestore.
 */
export async function revokeFirestoreTripInvite(oldInviteCode: string): Promise<void> {
  const ownerUid = getVerifiedCurrentUid();
  const db = getFirestoreDb();
  const inviteCode = sanitizeCloudInviteCode(oldInviteCode);
  if (!ownerUid || !db || !inviteCode) return;

  const invitePath = `tripInvites/${inviteCode}`;
  const inviteRef = doc(db, 'tripInvites', inviteCode);
  try {
    const snap = await getDoc(inviteRef);
    if (snap.exists() && snap.data()?.ownerUid === ownerUid && snap.data()?.status === 'active') {
      await updateDoc(inviteRef, {
        status: 'revoked',
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, invitePath);
  }
}

export interface PublishInviteJoinOptions {
  fallbackTripId?: string;
  fallbackRole?: 'editor' | 'viewer';
}

/**
 * Writes the authenticated invitee's join record to /tripInvites/{inviteCode}/joiners/{uid}
 * so the link sender (owner) on any URL/device receives it instantly via onSnapshot.
 * If the owner hasn't synced /tripInvites/{inviteCode} yet, stores a validated pending joiner
 * record (ownerUid: 'pending') so the join is never lost even if the joiner closes their tab.
 */
export async function publishInviteJoinToFirestore(
  rawInviteCode: string,
  appUserId: string,
  displayName: string,
  options: PublishInviteJoinOptions = {}
): Promise<{ synced: boolean; tripId?: string; role?: 'editor' | 'viewer' }> {
  const joinerUid = getVerifiedCurrentUid();
  const db = getFirestoreDb();
  const inviteCode = sanitizeCloudInviteCode(rawInviteCode);
  const cleanAppUserId = sanitizeCloudId(appUserId);
  if (!joinerUid || !db || !inviteCode || !cleanAppUserId) {
    return { synced: false };
  }

  const lockKey = `${inviteCode}:${joinerUid}`;
  const existing = inFlightJoinPublishes.get(lockKey);
  if (existing) {
    return existing;
  }

  const task = runPublishInviteJoinToFirestore(
    db,
    joinerUid,
    inviteCode,
    cleanAppUserId,
    displayName,
    options
  );
  inFlightJoinPublishes.set(lockKey, task);
  try {
    return await task;
  } finally {
    if (inFlightJoinPublishes.get(lockKey) === task) {
      inFlightJoinPublishes.delete(lockKey);
    }
  }
}

async function runPublishInviteJoinToFirestore(
  db: NonNullable<ReturnType<typeof getFirestoreDb>>,
  joinerUid: string,
  inviteCode: string,
  cleanAppUserId: string,
  displayName: string,
  options: PublishInviteJoinOptions
): Promise<{ synced: boolean; tripId?: string; role?: 'editor' | 'viewer' }> {
  const invitePath = `tripInvites/${inviteCode}`;
  const inviteRef = doc(db, 'tripInvites', inviteCode);
  let inviteSnap;
  try {
    inviteSnap = await getDoc(inviteRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, invitePath);
  }

  const cleanDisplayName = truncateCloudString(
    displayName,
    CLOUD_MAX_NAME_LENGTH,
    'Trip Member'
  );
  const joinerPath = `tripInvites/${inviteCode}/joiners/${joinerUid}`;
  const joinerRef = doc(db, 'tripInvites', inviteCode, 'joiners', joinerUid);

  if (!inviteSnap.exists()) {
    const cleanFallbackTripId = options.fallbackTripId
      ? sanitizeCloudId(options.fallbackTripId)
      : null;
    if (!cleanFallbackTripId) {
      return { synced: false };
    }
    const fallbackRole = normalizeCloudRole(options.fallbackRole);
    try {
      const existingJoiner = await getDoc(joinerRef);
      if (!existingJoiner.exists()) {
        await setDoc(joinerRef, {
          uid: joinerUid,
          appUserId: cleanAppUserId,
          ownerUid: 'pending',
          tripId: cleanFallbackTripId,
          displayName: cleanDisplayName,
          role: fallbackRole,
          joinedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else if (existingJoiner.data()?.displayName !== cleanDisplayName) {
        await updateDoc(joinerRef, {
          displayName: cleanDisplayName,
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, joinerPath);
    }
    return { synced: true, tripId: cleanFallbackTripId, role: fallbackRole };
  }

  const inviteData = inviteSnap.data();
  const ownerUid =
    typeof inviteData?.ownerUid === 'string' ? sanitizeCloudId(inviteData.ownerUid) : null;
  const tripId =
    typeof inviteData?.tripId === 'string' ? sanitizeCloudId(inviteData.tripId) : null;
  if (!ownerUid || !tripId || inviteData?.status !== 'active') {
    return { synced: false };
  }
  // Owner does not need to write a joiner doc for their own trip
  if (ownerUid === joinerUid) {
    return { synced: true, tripId };
  }

  const role = normalizeCloudRole(inviteData.defaultRole);

  try {
    const existingJoiner = await getDoc(joinerRef);
    if (!existingJoiner.exists()) {
      await setDoc(joinerRef, {
        uid: joinerUid,
        appUserId: cleanAppUserId,
        ownerUid,
        tripId,
        displayName: cleanDisplayName,
        role,
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const prev = existingJoiner.data();
      if (prev?.ownerUid === 'pending') {
        await updateDoc(joinerRef, {
          ownerUid,
          tripId,
          role,
          displayName: cleanDisplayName,
          updatedAt: serverTimestamp(),
        });
      } else if (prev?.displayName !== cleanDisplayName) {
        await updateDoc(joinerRef, {
          displayName: cleanDisplayName,
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, joinerPath);
  }

  return { synced: true, tripId, role };
}

function parseCloudInviteJoinerDoc(
  docSnap: QueryDocumentSnapshot<DocumentData>,
  fallbackOwnerUid: string
): CloudInviteJoiner | null {
  const d = docSnap.data();
  const uid = typeof d.uid === 'string' ? sanitizeCloudId(d.uid) : null;
  const appUserId =
    typeof d.appUserId === 'string' ? sanitizeCloudId(d.appUserId) : null;
  const rawDocOwnerUid =
    typeof d.ownerUid === 'string' ? sanitizeCloudId(d.ownerUid) : null;
  const docOwnerUid =
    rawDocOwnerUid && rawDocOwnerUid !== 'pending' ? rawDocOwnerUid : fallbackOwnerUid;
  const tripId = typeof d.tripId === 'string' ? sanitizeCloudId(d.tripId) : null;
  const displayName =
    typeof d.displayName === 'string'
      ? truncateCloudString(d.displayName, CLOUD_MAX_NAME_LENGTH, 'Trip Member')
      : 'Trip Member';
  if (!uid || !appUserId || !docOwnerUid || !tripId) return null;
  const joinedAtIso =
    d.joinedAt instanceof Timestamp
      ? d.joinedAt.toDate().toISOString()
      : new Date().toISOString();
  return {
    uid,
    appUserId,
    ownerUid: docOwnerUid,
    tripId,
    displayName,
    role: normalizeCloudRole(d.role),
    joinedAtIso,
  };
}

export function subscribeOwnerInviteJoiners(
  rawInviteCode: string,
  ownerUid: string,
  onJoiners: (joiners: CloudInviteJoiner[]) => void
): Unsubscribe {
  const db = getFirestoreDb();
  const inviteCode = sanitizeCloudInviteCode(rawInviteCode);
  const cleanOwnerUid = sanitizeCloudId(ownerUid);
  if (!db || !inviteCode || !cleanOwnerUid) {
    return () => {};
  }

  const path = `tripInvites/${inviteCode}/joiners`;
  const joinersCol = collection(db, 'tripInvites', inviteCode, 'joiners');

  return onSnapshot(
    joinersCol,
    (snapshot) => {
      const joiners: CloudInviteJoiner[] = [];
      snapshot.forEach((docSnap) => {
        const parsed = parseCloudInviteJoinerDoc(docSnap, cleanOwnerUid);
        if (parsed) joiners.push(parsed);
      });
      onJoiners(joiners);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch {
        // Non-fatal in listener callback
      }
    }
  );
}

export async function fetchOwnerInviteJoinersOnce(
  rawInviteCode: string,
  ownerUid: string
): Promise<CloudInviteJoiner[]> {
  const db = getFirestoreDb();
  const inviteCode = sanitizeCloudInviteCode(rawInviteCode);
  const cleanOwnerUid = sanitizeCloudId(ownerUid);
  if (!db || !inviteCode || !cleanOwnerUid) {
    return [];
  }
  const path = `tripInvites/${inviteCode}/joiners`;
  try {
    const snapshot = await getDocs(collection(db, 'tripInvites', inviteCode, 'joiners'));
    const joiners: CloudInviteJoiner[] = [];
    snapshot.forEach((docSnap) => {
      const parsed = parseCloudInviteJoinerDoc(docSnap, cleanOwnerUid);
      if (parsed) joiners.push(parsed);
    });
    return joiners;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

function parseCloudTripRosterData(d: DocumentData): CloudTripRoster | null {
  const docTripId = typeof d.tripId === 'string' ? sanitizeCloudId(d.tripId) : null;
  const inviteCode =
    typeof d.inviteCode === 'string' ? sanitizeCloudInviteCode(d.inviteCode) : null;
  const ownerUid = typeof d.ownerUid === 'string' ? sanitizeCloudId(d.ownerUid) : null;
  if (!docTripId || !inviteCode || !ownerUid) return null;

  const memberUids = Array.isArray(d.memberUids)
    ? d.memberUids.filter((u): u is string => typeof u === 'string')
    : [];
  const editorUids = Array.isArray(d.editorUids)
    ? d.editorUids.filter((u): u is string => typeof u === 'string')
    : undefined;
  const rawMembers = Array.isArray(d.members) ? d.members : [];
  const members: CloudRosterMember[] = [];
  for (const item of rawMembers) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? sanitizeCloudId(rec.id) : null;
    const name =
      typeof rec.name === 'string'
        ? truncateCloudString(rec.name, CLOUD_MAX_NAME_LENGTH, 'Trip Member')
        : '';
    if (!id || !name) continue;
    const uid = typeof rec.uid === 'string' ? sanitizeCloudId(rec.uid) ?? undefined : undefined;
    const appUserId =
      typeof rec.appUserId === 'string'
        ? sanitizeCloudId(rec.appUserId) ?? undefined
        : undefined;
    const role =
      rec.role === 'owner'
        ? 'owner'
        : rec.role === 'viewer'
        ? 'viewer'
        : 'editor';
    members.push({ id, ...(uid ? { uid } : {}), ...(appUserId ? { appUserId } : {}), name, role });
  }

  if (members.length === 0) return null;

  return {
    tripId: docTripId,
    inviteCode,
    ownerUid,
    tripName:
      typeof d.tripName === 'string'
        ? truncateCloudString(d.tripName, CLOUD_MAX_TRIP_NAME_LENGTH, 'Shared Trip')
        : 'Shared Trip',
    defaultRole: normalizeCloudRole(d.defaultRole),
    memberUids,
    ...(editorUids ? { editorUids } : {}),
    members,
    version: typeof d.version === 'number' && Number.isFinite(d.version) ? d.version : 1,
  };
}

export function subscribeTripRoster(
  rawTripId: string,
  onRoster: (roster: CloudTripRoster) => void
): Unsubscribe {
  const db = getFirestoreDb();
  const tripId = sanitizeCloudId(rawTripId);
  if (!db || !tripId) {
    return () => {};
  }

  const path = `tripRosters/${tripId}`;
  const rosterRef = doc(db, 'tripRosters', tripId);

  return onSnapshot(
    rosterRef,
    (snap) => {
      if (!snap.exists()) return;
      const parsed = parseCloudTripRosterData(snap.data());
      if (parsed) onRoster(parsed);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch {
        // Non-fatal in listener callback
      }
    }
  );
}

export async function fetchTripRosterOnce(rawTripId: string): Promise<CloudTripRoster | null> {
  const db = getFirestoreDb();
  const tripId = sanitizeCloudId(rawTripId);
  if (!db || !tripId) return null;

  const path = `tripRosters/${tripId}`;
  try {
    const snap = await getDoc(doc(db, 'tripRosters', tripId));
    if (!snap.exists()) return null;
    return parseCloudTripRosterData(snap.data());
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

// ---------------------------------------------------------------------------
// Cross-origin Trip Expenses, Settlements & Chat subcollections under /tripRosters/{tripId}
// ---------------------------------------------------------------------------

function parseCloudExpenseDoc(docSnap: QueryDocumentSnapshot<DocumentData>): CloudExpenseDoc | null {
  const d = docSnap.data();
  const id = typeof d.id === 'string' ? sanitizeCloudId(d.id, 80) : null;
  const tripId = typeof d.tripId === 'string' ? sanitizeCloudId(d.tripId) : null;
  const authorUid = typeof d.authorUid === 'string' ? sanitizeCloudId(d.authorUid) : null;
  const paidByMemberId =
    typeof d.paidByMemberId === 'string' ? sanitizeCloudId(d.paidByMemberId, 80) : null;
  if (!id || !tripId || !authorUid || !paidByMemberId) return null;
  const amount = typeof d.amount === 'number' && Number.isFinite(d.amount) ? d.amount : 0;
  if (amount <= 0) return null;

  const participantIds = Array.isArray(d.participantIds)
    ? d.participantIds.filter((p): p is string => typeof p === 'string')
    : [];
  const shares = Array.isArray(d.shares)
    ? d.shares
        .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
        .map((s) => ({
          memberId: typeof s.memberId === 'string' ? s.memberId : '',
          amount: typeof s.amount === 'number' ? s.amount : 0,
          ...(typeof s.percentage === 'number' ? { percentage: s.percentage } : {}),
          ...(typeof s.weight === 'number' ? { weight: s.weight } : {}),
        }))
        .filter((s) => Boolean(s.memberId))
    : [];

  return {
    id,
    tripId,
    authorUid,
    description: typeof d.description === 'string' ? d.description : 'Expense',
    amount,
    currency: (typeof d.currency === 'string' ? d.currency : 'USD') as CurrencyCode,
    category: (typeof d.category === 'string' ? d.category : 'other') as ExpenseCategory,
    paidByMemberId,
    splitMode: (typeof d.splitMode === 'string' ? d.splitMode : 'equal') as SplitMode,
    participantIds,
    shares,
    date: typeof d.date === 'string' ? d.date : new Date().toISOString().slice(0, 10),
    notes: typeof d.notes === 'string' ? d.notes : '',
    deleted: Boolean(d.deleted),
    updatedAtIso:
      typeof d.updatedAtIso === 'string' ? d.updatedAtIso : new Date().toISOString(),
  };
}

function parseCloudSettlementDoc(
  docSnap: QueryDocumentSnapshot<DocumentData>
): CloudSettlementDoc | null {
  const d = docSnap.data();
  const id = typeof d.id === 'string' ? sanitizeCloudId(d.id, 80) : null;
  const tripId = typeof d.tripId === 'string' ? sanitizeCloudId(d.tripId) : null;
  const authorUid = typeof d.authorUid === 'string' ? sanitizeCloudId(d.authorUid) : null;
  const fromMemberId =
    typeof d.fromMemberId === 'string' ? sanitizeCloudId(d.fromMemberId, 80) : null;
  const toMemberId =
    typeof d.toMemberId === 'string' ? sanitizeCloudId(d.toMemberId, 80) : null;
  const amount = typeof d.amount === 'number' && Number.isFinite(d.amount) ? d.amount : 0;
  if (!id || !tripId || !authorUid || !fromMemberId || !toMemberId || amount <= 0) {
    return null;
  }

  return {
    id,
    tripId,
    authorUid,
    fromMemberId,
    toMemberId,
    amount,
    method: (typeof d.method === 'string' ? d.method : 'other') as PaymentMethod,
    transactionRef: typeof d.transactionRef === 'string' ? d.transactionRef : 'CLOUD',
    status:
      d.status === 'voided' ? 'voided' : d.status === 'pending' ? 'pending' : 'completed',
    note: typeof d.note === 'string' ? d.note : '',
    recordedByName: typeof d.recordedByName === 'string' ? d.recordedByName : '',
    voidReason: typeof d.voidReason === 'string' ? d.voidReason : '',
    createdAtIso:
      typeof d.createdAtIso === 'string' ? d.createdAtIso : new Date().toISOString(),
    updatedAtIso:
      typeof d.updatedAtIso === 'string' ? d.updatedAtIso : new Date().toISOString(),
  };
}

function parseCloudChatDoc(
  docSnap: QueryDocumentSnapshot<DocumentData>
): CloudChatMessageDoc | null {
  const d = docSnap.data();
  const id = typeof d.id === 'string' ? sanitizeCloudId(d.id, 80) : null;
  const tripId = typeof d.tripId === 'string' ? sanitizeCloudId(d.tripId) : null;
  const authorUid = typeof d.authorUid === 'string' ? sanitizeCloudId(d.authorUid) : null;
  const body = typeof d.body === 'string' ? d.body : '';
  if (!id || !tripId || !authorUid || !body) return null;

  return {
    id,
    tripId,
    authorUid,
    authorUserId: typeof d.authorUserId === 'string' ? d.authorUserId : '',
    authorName: typeof d.authorName === 'string' ? d.authorName : 'Member',
    body,
    pinned: Boolean(d.pinned),
    deleted: Boolean(d.deleted),
    createdAtIso:
      typeof d.createdAtIso === 'string' ? d.createdAtIso : new Date().toISOString(),
  };
}

export function subscribeTripExpenses(
  rawTripId: string,
  onExpenses: (expenses: CloudExpenseDoc[]) => void
): Unsubscribe {
  const db = getFirestoreDb();
  const tripId = sanitizeCloudId(rawTripId);
  if (!db || !tripId) return () => {};
  const path = `tripRosters/${tripId}/expenses`;
  return onSnapshot(
    collection(db, 'tripRosters', tripId, 'expenses'),
    (snap) => {
      const items: CloudExpenseDoc[] = [];
      snap.forEach((docSnap) => {
        const parsed = parseCloudExpenseDoc(docSnap);
        if (parsed) items.push(parsed);
      });
      onExpenses(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch {
        // Non-fatal in listener callback
      }
    }
  );
}

export function subscribeTripSettlements(
  rawTripId: string,
  onSettlements: (settlements: CloudSettlementDoc[]) => void
): Unsubscribe {
  const db = getFirestoreDb();
  const tripId = sanitizeCloudId(rawTripId);
  if (!db || !tripId) return () => {};
  const path = `tripRosters/${tripId}/settlements`;
  return onSnapshot(
    collection(db, 'tripRosters', tripId, 'settlements'),
    (snap) => {
      const items: CloudSettlementDoc[] = [];
      snap.forEach((docSnap) => {
        const parsed = parseCloudSettlementDoc(docSnap);
        if (parsed) items.push(parsed);
      });
      onSettlements(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch {
        // Non-fatal in listener callback
      }
    }
  );
}

export function subscribeTripChat(
  rawTripId: string,
  onMessages: (messages: CloudChatMessageDoc[]) => void
): Unsubscribe {
  const db = getFirestoreDb();
  const tripId = sanitizeCloudId(rawTripId);
  if (!db || !tripId) return () => {};
  const path = `tripRosters/${tripId}/chatMessages`;
  return onSnapshot(
    collection(db, 'tripRosters', tripId, 'chatMessages'),
    (snap) => {
      const items: CloudChatMessageDoc[] = [];
      snap.forEach((docSnap) => {
        const parsed = parseCloudChatDoc(docSnap);
        if (parsed) items.push(parsed);
      });
      onMessages(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch {
        // Non-fatal in listener callback
      }
    }
  );
}

export async function pushTripExpensesToFirestore(
  rawTripId: string,
  trip: Trip,
  deletedExpenses: readonly Expense[] = []
): Promise<void> {
  const uid = getVerifiedCurrentUid();
  const db = getFirestoreDb();
  const tripId = sanitizeCloudId(rawTripId);
  if (!uid || !db || !tripId) return;

  for (const exp of trip.expenses.slice(0, 100)) {
    const serialized = serializeExpenseForCloud(exp, tripId, trip.currency, uid, false);
    if (!serialized) continue;
    const ref = doc(db, 'tripRosters', tripId, 'expenses', serialized.id);
    try {
      const existing = await getDoc(ref);
      if (!existing.exists()) {
        await setDoc(ref, {
          ...serialized,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        const prev = existing.data();
        const unchanged =
          prev?.description === serialized.description &&
          prev?.amount === serialized.amount &&
          prev?.currency === serialized.currency &&
          prev?.category === serialized.category &&
          prev?.paidByMemberId === serialized.paidByMemberId &&
          prev?.splitMode === serialized.splitMode &&
          prev?.date === serialized.date &&
          (prev?.notes || '') === serialized.notes &&
          Boolean(prev?.deleted) === false &&
          JSON.stringify(prev?.participantIds ?? []) === JSON.stringify(serialized.participantIds) &&
          JSON.stringify(prev?.shares ?? []) === JSON.stringify(serialized.shares);
        if (!unchanged) {
          await updateDoc(ref, {
            description: serialized.description,
            amount: serialized.amount,
            currency: serialized.currency,
            category: serialized.category,
            paidByMemberId: serialized.paidByMemberId,
            splitMode: serialized.splitMode,
            participantIds: serialized.participantIds,
            shares: serialized.shares,
            date: serialized.date,
            notes: serialized.notes,
            deleted: false,
            updatedAtIso: serialized.updatedAtIso,
            updatedAt: serverTimestamp(),
          });
        }
      }
    } catch {
      // Non-fatal (e.g. non-author editor attempting to update someone else's expense)
    }
  }

  for (const delExp of deletedExpenses) {
    const serialized = serializeExpenseForCloud(delExp, tripId, trip.currency, uid, true);
    if (!serialized) continue;
    const ref = doc(db, 'tripRosters', tripId, 'expenses', serialized.id);
    try {
      const existing = await getDoc(ref);
      if (existing.exists() && !existing.data()?.deleted) {
        await updateDoc(ref, {
          deleted: true,
          updatedAtIso: serialized.updatedAtIso,
          updatedAt: serverTimestamp(),
        });
      }
    } catch {
      // Non-fatal
    }
  }
}

export async function pushTripSettlementsToFirestore(
  rawTripId: string,
  trip: Trip
): Promise<void> {
  const uid = getVerifiedCurrentUid();
  const db = getFirestoreDb();
  const tripId = sanitizeCloudId(rawTripId);
  if (!uid || !db || !tripId) return;

  for (const s of trip.settlements.slice(0, 100)) {
    const serialized = serializeSettlementForCloud(s, tripId, uid);
    if (!serialized) continue;
    const ref = doc(db, 'tripRosters', tripId, 'settlements', serialized.id);
    try {
      const existing = await getDoc(ref);
      if (!existing.exists()) {
        await setDoc(ref, {
          ...serialized,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        const prev = existing.data();
        if (prev?.status !== serialized.status || (prev?.voidReason || '') !== serialized.voidReason) {
          await updateDoc(ref, {
            status: serialized.status,
            voidReason: serialized.voidReason,
            updatedAtIso: serialized.updatedAtIso,
            updatedAt: serverTimestamp(),
          });
        }
      }
    } catch {
      // Non-fatal
    }
  }
}

export async function pushTripChatToFirestore(
  rawTripId: string,
  trip: Trip,
  deletedChatIds: readonly string[] = []
): Promise<void> {
  const uid = getVerifiedCurrentUid();
  const db = getFirestoreDb();
  const tripId = sanitizeCloudId(rawTripId);
  if (!uid || !db || !tripId) return;

  for (const msg of (trip.chatMessages ?? []).slice(-100)) {
    const serialized = serializeChatMessageForCloud(msg, tripId, uid, false);
    if (!serialized) continue;
    const ref = doc(db, 'tripRosters', tripId, 'chatMessages', serialized.id);
    try {
      const existing = await getDoc(ref);
      if (!existing.exists()) {
        await setDoc(ref, {
          ...serialized,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        const prev = existing.data();
        if (Boolean(prev?.pinned) !== serialized.pinned) {
          await updateDoc(ref, {
            pinned: serialized.pinned,
            updatedAt: serverTimestamp(),
          });
        }
      }
    } catch {
      // Non-fatal
    }
  }

  for (const rawDelId of deletedChatIds) {
    const cleanId = sanitizeCloudId(rawDelId, 80);
    if (!cleanId) continue;
    const ref = doc(db, 'tripRosters', tripId, 'chatMessages', cleanId);
    try {
      const existing = await getDoc(ref);
      if (existing.exists() && !existing.data()?.deleted) {
        await updateDoc(ref, {
          deleted: true,
          updatedAt: serverTimestamp(),
        });
      }
    } catch {
      // Non-fatal
    }
  }
}
