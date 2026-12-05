import type { Member, Trip, TripRole } from '../types/trip.ts';

export const CLOUD_ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
export const CLOUD_MAX_ID_LENGTH = 128;
export const CLOUD_MAX_INVITE_CODE_LENGTH = 80;
export const CLOUD_MAX_NAME_LENGTH = 80;
export const CLOUD_MAX_TRIP_NAME_LENGTH = 120;
export const CLOUD_MAX_DESTINATION_LENGTH = 120;
export const CLOUD_MAX_ROSTER_MEMBERS = 100;

export interface CloudInviteJoiner {
  uid: string;
  appUserId: string;
  ownerUid: string;
  tripId: string;
  displayName: string;
  role: 'editor' | 'viewer';
  joinedAtIso?: string;
}

export interface CloudRosterMember {
  id: string;
  uid?: string;
  appUserId?: string;
  name: string;
  role: TripRole;
}

export interface CloudTripRoster {
  tripId: string;
  inviteCode: string;
  ownerUid: string;
  tripName: string;
  defaultRole: 'editor' | 'viewer';
  memberUids: string[];
  editorUids?: string[];
  members: CloudRosterMember[];
  version: number;
}

export function sanitizeCloudId(raw: string, maxLen = CLOUD_MAX_ID_LENGTH): string | null {
  const cleaned = raw.trim().slice(0, maxLen);
  if (!cleaned || !CLOUD_ID_PATTERN.test(cleaned)) {
    return null;
  }
  return cleaned;
}

export function sanitizeCloudInviteCode(raw: string): string | null {
  const cleaned = raw.trim().slice(0, CLOUD_MAX_INVITE_CODE_LENGTH);
  if (cleaned.length < 4 || !CLOUD_ID_PATTERN.test(cleaned)) {
    return null;
  }
  return cleaned;
}

export function truncateCloudString(raw: string, maxLen: number, fallback = ''): string {
  const cleaned = raw.trim().replace(/\s+/g, ' ').slice(0, maxLen);
  return cleaned || fallback;
}

export function normalizeCloudRole(raw: unknown): 'editor' | 'viewer' {
  return raw === 'viewer' ? 'viewer' : 'editor';
}

/**
 * Determines whether `userId` is the true local trip owner (not a cross-URL bootstrapped
 * invite joiner, whose local trip uses `remote_owner_*` or assigns their member role to
 * `'editor'` or `'viewer'`).
 */
export function isLocalTripOwner(trip: Trip, userId: string): boolean {
  if (!userId) return false;
  if (trip.ownerId && trip.ownerId.startsWith('remote_owner_')) {
    return false;
  }
  if (trip.ownerId && trip.ownerId !== userId) {
    return false;
  }
  const myMember = trip.members.find((m) => m.userId === userId);
  if (myMember && myMember.role && myMember.role !== 'owner') {
    return false;
  }
  return true;
}

/**
 * Resolves a member's Firebase UID if known via ownerUid, joiner map, mem_cloud_ prefix,
 * or existing roster entries for the same member ID / appUserId.
 */
export function resolveMemberCloudUid(
  member: Pick<Member, 'id' | 'userId'>,
  tripOwnerId: string | undefined,
  ownerUid: string,
  joinerUidByAppUserId: ReadonlyMap<string, string>,
  existingRosterUidByMemberKey?: ReadonlyMap<string, string>
): string | undefined {
  const cleanOwnerUid = sanitizeCloudId(ownerUid);
  if (member.userId && member.userId === tripOwnerId && cleanOwnerUid) {
    return cleanOwnerUid;
  }
  if (member.userId && joinerUidByAppUserId.has(member.userId)) {
    return sanitizeCloudId(joinerUidByAppUserId.get(member.userId)!) ?? undefined;
  }
  if (member.id.startsWith('mem_cloud_')) {
    return sanitizeCloudId(member.id.slice('mem_cloud_'.length)) ?? undefined;
  }
  if (existingRosterUidByMemberKey) {
    const byId = existingRosterUidByMemberKey.get(`id:${member.id}`);
    if (byId) return sanitizeCloudId(byId) ?? undefined;
    if (member.userId) {
      const byAppUser = existingRosterUidByMemberKey.get(`user:${member.userId}`);
      if (byAppUser) return sanitizeCloudId(byAppUser) ?? undefined;
    }
  }
  return undefined;
}

export function buildCloudRosterMembers(
  trip: Trip,
  ownerUid: string,
  joinerUidByAppUserId: ReadonlyMap<string, string>,
  existingRosterMembers: readonly CloudRosterMember[] = []
): { memberUids: string[]; editorUids: string[]; members: CloudRosterMember[] } {
  const uidSet = new Set<string>();
  const editorUidSet = new Set<string>();
  const cleanOwnerUid = sanitizeCloudId(ownerUid);
  if (cleanOwnerUid) {
    uidSet.add(cleanOwnerUid);
    editorUidSet.add(cleanOwnerUid);
  }

  const existingUidMap = new Map<string, string>();
  for (const prev of existingRosterMembers) {
    if (!prev.uid) continue;
    const cleanPrevUid = sanitizeCloudId(prev.uid);
    if (!cleanPrevUid) continue;
    existingUidMap.set(`id:${prev.id}`, cleanPrevUid);
    if (prev.appUserId) {
      existingUidMap.set(`user:${prev.appUserId}`, cleanPrevUid);
    }
  }

  const members: CloudRosterMember[] = [];
  for (const m of trip.members.slice(0, CLOUD_MAX_ROSTER_MEMBERS)) {
    const cleanId = sanitizeCloudId(m.id) || `mem_${members.length + 1}`;
    const cleanAppUserId = m.userId ? sanitizeCloudId(m.userId) ?? undefined : undefined;
    const uid = resolveMemberCloudUid(
      m,
      trip.ownerId,
      ownerUid,
      joinerUidByAppUserId,
      existingUidMap
    );
    const role: TripRole =
      m.userId && m.userId === trip.ownerId
        ? 'owner'
        : m.role === 'owner'
        ? 'owner'
        : m.role === 'viewer'
        ? 'viewer'
        : 'editor';

    if (uid && uidSet.size < CLOUD_MAX_ROSTER_MEMBERS) {
      uidSet.add(uid);
      if (role === 'owner' || role === 'editor') {
        editorUidSet.add(uid);
      }
    }

    members.push({
      id: cleanId,
      ...(uid ? { uid } : {}),
      ...(cleanAppUserId ? { appUserId: cleanAppUserId } : {}),
      name: truncateCloudString(m.name, CLOUD_MAX_NAME_LENGTH, 'Trip Member'),
      role,
    });
  }

  return {
    memberUids: Array.from(uidSet).slice(0, CLOUD_MAX_ROSTER_MEMBERS),
    editorUids: Array.from(editorUidSet).slice(0, CLOUD_MAX_ROSTER_MEMBERS),
    members:
      members.length > 0
        ? members
        : [
            {
              id: 'mem_owner',
              ...(cleanOwnerUid ? { uid: cleanOwnerUid } : {}),
              name: 'Trip Organizer',
              role: 'owner',
            },
          ],
  };
}

/**
 * Collects active (non-undone) deleted member IDs & userIds from the trip activity log
 * so a cloud joiner who was intentionally removed by the owner is never ghost-re-added.
 */
function collectDeletedMemberKeys(trip: Trip): {
  deletedMemberIds: Set<string>;
  deletedUserIds: Set<string>;
} {
  const deletedMemberIds = new Set<string>();
  const deletedUserIds = new Set<string>();
  for (const entry of trip.activityLog ?? []) {
    if (entry.action !== 'member_deleted' || entry.undoneAt) continue;
    if (entry.entityId) {
      deletedMemberIds.add(entry.entityId);
    }
    if (entry.undoSnapshot?.kind === 'member') {
      deletedMemberIds.add(entry.undoSnapshot.member.id);
      if (entry.undoSnapshot.member.userId) {
        deletedUserIds.add(entry.undoSnapshot.member.userId);
      }
    }
  }
  return { deletedMemberIds, deletedUserIds };
}

/**
 * Pure merge: merges verified Cloud Firestore invite joiners into the Owner's Trip.
 * Preserves Owner's existing role edits, member deletions, and financial history while
 * ensuring every newly joined friend appears immediately in `trip.members` and `trip.participantUserIds`.
 */
export function mergeCloudJoinersIntoTrip(
  trip: Trip,
  joiners: CloudInviteJoiner[]
): { trip: Trip; addedMembers: Member[]; changed: boolean } {
  if (joiners.length === 0) {
    return { trip, addedMembers: [], changed: false };
  }

  let changed = false;
  const nextMembers = trip.members.map((m) => ({ ...m }));
  const nextParticipantIds = new Set<string>(trip.participantUserIds ?? []);
  const nextActivity = [...(trip.activityLog ?? [])];
  const addedMembers: Member[] = [];
  const { deletedMemberIds, deletedUserIds } = collectDeletedMemberKeys(trip);

  for (const joiner of joiners) {
    const cleanUid = sanitizeCloudId(joiner.uid);
    const cleanAppUserId = sanitizeCloudId(joiner.appUserId);
    if (!cleanUid || !cleanAppUserId) continue;
    if (trip.ownerId && cleanAppUserId === trip.ownerId) continue;

    const displayName = truncateCloudString(
      joiner.displayName,
      CLOUD_MAX_NAME_LENGTH,
      'Trip Member'
    );
    const assignedRole = normalizeCloudRole(joiner.role);
    const cloudMemberId = `mem_cloud_${cleanUid}`;

    const existingIdx = nextMembers.findIndex(
      (m) => m.userId === cleanAppUserId || m.id === cloudMemberId
    );
    if (existingIdx >= 0) {
      const existing = nextMembers[existingIdx];
      if (!existing.userId && existing.id === cloudMemberId) {
        nextMembers[existingIdx] = { ...existing, userId: cleanAppUserId };
        if (!nextParticipantIds.has(cleanAppUserId)) {
          nextParticipantIds.add(cleanAppUserId);
        }
        changed = true;
      }
      continue;
    }

    // Never ghost-re-add a member that the owner explicitly deleted
    if (deletedMemberIds.has(cloudMemberId) || deletedUserIds.has(cleanAppUserId)) {
      continue;
    }

    if (!nextParticipantIds.has(cleanAppUserId)) {
      nextParticipantIds.add(cleanAppUserId);
    }

    // Claim an unlinked placeholder with matching name if present
    const normalizedName = displayName.toLowerCase();
    const placeholderIdx = nextMembers.findIndex(
      (m) => !m.userId && m.name.trim().toLowerCase() === normalizedName
    );
    if (placeholderIdx >= 0) {
      const claimed: Member = {
        ...nextMembers[placeholderIdx],
        userId: cleanAppUserId,
        role: assignedRole,
      };
      nextMembers[placeholderIdx] = claimed;
      addedMembers.push(claimed);
      changed = true;
    } else {
      const created: Member = {
        id: cloudMemberId,
        userId: cleanAppUserId,
        name: displayName,
        email: '',
        phone: '',
        role: assignedRole,
        paymentHandles: {
          cashEnabled: true,
          stripeEnabled: true,
        },
        createdAt: joiner.joinedAtIso || new Date().toISOString(),
      };
      nextMembers.push(created);
      addedMembers.push(created);
      changed = true;
    }

    const roleLabel = assignedRole === 'viewer' ? 'Viewer' : 'Editor';
    const activityId = `act_cloud_join_${cleanUid}`;
    if (!nextActivity.some((a) => a.id === activityId)) {
      nextActivity.unshift({
        id: activityId,
        action: 'member_added',
        actorName: displayName,
        actorUserId: cleanAppUserId,
        subject: displayName,
        detail: `Joined "${trip.name}" via invite link as ${roleLabel}`,
        entityId: cloudMemberId,
        createdAt: joiner.joinedAtIso || new Date().toISOString(),
      });
    }
  }

  if (!changed) {
    return { trip, addedMembers: [], changed: false };
  }

  return {
    trip: {
      ...trip,
      members: nextMembers,
      participantUserIds: Array.from(nextParticipantIds),
      activityLog: nextActivity.slice(0, 200),
    },
    addedMembers,
    changed: true,
  };
}

function collectReferencedMemberIds(trip: Trip): Set<string> {
  const refs = new Set<string>();
  for (const e of trip.expenses) {
    refs.add(e.paidByMemberId);
    for (const pid of e.participantIds) refs.add(pid);
    for (const sh of e.shares) refs.add(sh.memberId);
  }
  for (const r of trip.recurringExpenses ?? []) {
    refs.add(r.paidByMemberId);
    for (const pid of r.participantIds) refs.add(pid);
    for (const sh of r.shares) refs.add(sh.memberId);
  }
  for (const s of trip.settlements) {
    refs.add(s.fromMemberId);
    refs.add(s.toMemberId);
  }
  return refs;
}

/**
 * Pure merge: merges Owner's authoritative CloudTripRoster into a non-owner member's Trip
 * so all members across different URLs/devices see newly joined teammates, renames,
 * role changes, rotated invite codes, and member removals (preserving any locally
 * referenced members or the current signed-in user).
 */
export function mergeCloudRosterIntoTrip(
  trip: Trip,
  roster: CloudTripRoster,
  currentUserId?: string
): { trip: Trip; addedMembers: Member[]; removedMemberIds: string[]; changed: boolean } {
  let changed = false;
  const nextMembers = trip.members.map((m) => ({ ...m }));
  const nextParticipantIds = new Set<string>(trip.participantUserIds ?? []);
  const addedMembers: Member[] = [];
  const matchedLocalIndices = new Set<number>();

  for (const rm of roster.members) {
    const cleanName = truncateCloudString(rm.name, CLOUD_MAX_NAME_LENGTH, 'Trip Member');
    const cleanAppUserId = rm.appUserId ? sanitizeCloudId(rm.appUserId) ?? undefined : undefined;
    const cleanUid = rm.uid ? sanitizeCloudId(rm.uid) ?? undefined : undefined;
    const targetRole: TripRole =
      rm.role === 'owner' ? 'owner' : rm.role === 'viewer' ? 'viewer' : 'editor';

    if (
      cleanAppUserId &&
      cleanAppUserId !== trip.ownerId &&
      !nextParticipantIds.has(cleanAppUserId)
    ) {
      nextParticipantIds.add(cleanAppUserId);
      changed = true;
    }

    const existingIdx = nextMembers.findIndex(
      (m) =>
        (cleanAppUserId && m.userId === cleanAppUserId) ||
        m.id === rm.id ||
        (cleanUid && m.id === `mem_cloud_${cleanUid}`) ||
        (!m.userId && m.name.trim().toLowerCase() === cleanName.toLowerCase())
    );

    if (existingIdx >= 0) {
      matchedLocalIndices.add(existingIdx);
      const existing = nextMembers[existingIdx];
      const nextRole = targetRole;
      const nameChanged = existing.name !== cleanName;
      const roleChanged = existing.role !== nextRole;
      const userIdAdded = Boolean(cleanAppUserId && !existing.userId);
      if (roleChanged || userIdAdded || nameChanged) {
        nextMembers[existingIdx] = {
          ...existing,
          ...(userIdAdded ? { userId: cleanAppUserId } : {}),
          name: cleanName,
          role: nextRole,
        };
        changed = true;
      }
      continue;
    }

    const created: Member = {
      id:
        sanitizeCloudId(rm.id) ||
        (cleanUid ? `mem_cloud_${cleanUid}` : `mem_roster_${nextMembers.length + 1}`),
      ...(cleanAppUserId ? { userId: cleanAppUserId } : {}),
      name: cleanName,
      email: '',
      phone: '',
      role: targetRole,
      paymentHandles: {
        cashEnabled: true,
        stripeEnabled: true,
      },
      createdAt: new Date().toISOString(),
    };
    matchedLocalIndices.add(nextMembers.length);
    nextMembers.push(created);
    addedMembers.push(created);
    changed = true;
  }

  // Sync member removals from authoritative roster (never drop members referenced in financial records or current user)
  const referencedIds = collectReferencedMemberIds(trip);
  const removedMemberIds: string[] = [];
  const finalMembers: Member[] = [];
  for (let i = 0; i < nextMembers.length; i += 1) {
    const member = nextMembers[i];
    const inRoster = matchedLocalIndices.has(i);
    if (inRoster) {
      finalMembers.push(member);
      continue;
    }
    const isCurrentUser = Boolean(currentUserId && member.userId === currentUserId);
    const isReferenced = referencedIds.has(member.id);
    if (isCurrentUser || isReferenced) {
      finalMembers.push(member);
      continue;
    }
    removedMemberIds.push(member.id);
    if (member.userId) {
      nextParticipantIds.delete(member.userId);
    }
    changed = true;
  }

  const nextDefaultRole = normalizeCloudRole(roster.defaultRole);
  if ((trip.inviteDefaultRole || 'editor') !== nextDefaultRole) {
    changed = true;
  }

  const cleanRosterInviteCode = sanitizeCloudInviteCode(roster.inviteCode);
  const inviteCodeChanged = Boolean(
    cleanRosterInviteCode && cleanRosterInviteCode !== trip.inviteCode
  );
  if (inviteCodeChanged) {
    changed = true;
  }

  const cleanTripName = truncateCloudString(roster.tripName, CLOUD_MAX_TRIP_NAME_LENGTH, trip.name);
  const tripNameChanged = Boolean(cleanTripName && cleanTripName !== trip.name);
  if (tripNameChanged) {
    changed = true;
  }

  if (!changed) {
    return { trip, addedMembers: [], removedMemberIds: [], changed: false };
  }

  return {
    trip: {
      ...trip,
      name: cleanTripName || trip.name,
      ...(cleanRosterInviteCode ? { inviteCode: cleanRosterInviteCode } : {}),
      members: finalMembers,
      participantUserIds: Array.from(nextParticipantIds),
      inviteDefaultRole: nextDefaultRole,
    },
    addedMembers,
    removedMemberIds,
    changed: true,
  };
}
