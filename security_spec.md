# SettleTrip Firestore Security Specification

## 1. Client-Accessed Collections

All unmatched paths under `/databases/{database}/documents` are denied by default (`allow read, write: if false;`), and `firestore.rules` contains no permissive wildcard rules (`allow read, write: if true`). The client (`src/utils/firestoreTripBridge.ts`) accesses only the following collections and subcollections, exclusively after verified Firebase Authentication (`request.auth != null && request.auth.token.email_verified == true`):

| Collection / Subcollection Path | Client Operations | Access Policy |
| --- | --- | --- |
| `tripInvites/{inviteCode}` | `get`, `create`, `update`, `delete` | Verified users may `get` an invite by code; only `ownerUid` may `list`, `create`, `update` (until `status == 'revoked'`), or `delete`. |
| `tripInvites/{inviteCode}/joiners/{joinerUid}` | `get`, `list`, `create`, `delete` | Joining user (`joinerUid == request.auth.uid`) may `get` or `create` only while parent invite is `active` and `role == parent.defaultRole`; trip owner may `get`, `list`, and `delete`. |
| `tripRosters/{tripId}` | `get`, `list`, `create`, `update`, `delete` | Listed members (`request.auth.uid in resource.data.memberUids`) may `get`/`list`; only `ownerUid` may `create`, `update`, or `delete`. |
| `tripRosters/{tripId}/expenses/{expenseId}` | `get`, `list`, `create`, `update`, `delete` | Trip members may read; trip owner or listed `editorUids` may create/update; owner or `createdByUid` editor may delete. |
| `tripRosters/{tripId}/settlements/{settlementId}` | `get`, `list`, `create`, `update`, `delete` | Trip members may read; trip owner or listed `editorUids` may create/update; only trip owner may delete. |
| `tripRosters/{tripId}/chatMessages/{messageId}` | `get`, `list`, `create`, `delete` | Trip members may read and create messages (`authorUid == request.auth.uid`); author or trip owner may delete (updates are disabled). |

All primary relational persistence (users, auth sessions, passwords, private contacts, payment handles, QR/receipt blobs, rate limits, push subscriptions) lives in PostgreSQL behind the Express API, never in Firestore.

## 2. Data Invariants
1. **Default Deny**: Every unmatched path under `/databases/{database}/documents` is denied for all reads and writes.
2. **Verified Identity**: All writes require `request.auth != null && request.auth.token.email_verified == true`.
3. **Zero PII in Firestore**: No emails, phone numbers, or addresses are stored in `tripInvites`, `joiners`, or `tripRosters`.
4. **Owner Integrity & Immutability**: `ownerUid`, `tripId`, `inviteCode`, `createdAt`, `uid`, `appUserId`, and `joinedAt` are immutable after creation.
5. **Master Gate & Role Integrity on Join**: Creating `/tripInvites/{inviteCode}/joiners/{joinerUid}` requires the parent `/tripInvites/{inviteCode}` to exist with `status == 'active'`, `incoming().ownerUid == parent.ownerUid`, `incoming().tripId == parent.tripId`, and `incoming().role == parent.defaultRole` (joiners cannot self-escalate from `viewer` to `editor`).
6. **Terminal State Locking**: Once a `TripInvite` reaches `status == 'revoked'`, no further updates are permitted.
7. **Strict Boundaries & Bounded Lists**: Every string has `.size()` caps; IDs match `^[a-zA-Z0-9_-]+$` (`<= 128`); `memberUids` and `members` on `TripRoster` are strictly bounded (`1..50`).
8. **Secure List Queries (Zero `get()`/`exists()` in `allow list`)**: Every `allow list` validates `resource.data` directly against `request.auth.uid`.

## 3. The Dirty Dozen Adversarial Payloads (Must All Be Rejected)
1. **Unauthenticated Read/Write**: Reading or writing `/tripInvites/abc12345` with `request.auth == null`.
2. **Unverified Email Write**: Creating a `TripInvite` when `request.auth.token.email_verified == false`.
3. **Identity Spoofing on Create**: Creating `/tripInvites/abc12345` with `ownerUid != request.auth.uid`.
4. **Shadow Field Injection (Create)**: Creating `/tripInvites/abc12345` with extra ghost key `isAdmin: true`.
5. **Shadow Field Injection (Update)**: Updating `/tripInvites/abc12345` with extra ghost key `email: "leak@example.com"`.
6. **Privilege Escalation on Join**: Joining a `defaultRole: "viewer"` invite while submitting `role: "editor"`.
7. **Orphaned Joiner Write**: Writing `/tripInvites/nonexistent_code/joiners/{uid}` where parent invite does not exist.
8. **Revoked Invite Bypass**: Joining or updating a `TripInvite` whose `status == 'revoked'`.
9. **ID Poisoning**: Addressing a document ID containing invalid characters or exceeding 128 chars.
10. **Immutable Field Tampering**: Updating `ownerUid`, `tripId`, or `createdAt` on an existing `TripInvite` or `TripRoster`.
11. **Client Timestamp Forgery**: Creating or updating a document with a backdated `createdAt`/`updatedAt != request.time`.
12. **Unauthorized Roster Read / Unbounded List**: Reading `/tripRosters/{tripId}` as a non-member, or pushing > 50 entries into `memberUids`/`members`.
