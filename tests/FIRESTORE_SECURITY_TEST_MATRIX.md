# Required Firestore Security Test Matrix

ZCode must implement emulator tests for at least these cases.

## Bootstrap
- first authenticated Google user can atomically create workspace + own `super_admin` membership;
- a second user cannot repeat bootstrap;
- first user cannot bootstrap another UID as Super Admin.

## Pending access
- later authenticated user can create only their own pending request;
- pending user cannot read business records;
- pending user cannot choose `admin` or `super_admin` role;
- rejected user may request again only as pending.

## Admin
- approved Admin can read/write operational business records;
- Admin cannot write members;
- Admin cannot approve access requests;
- Admin cannot change workspace governance;
- Admin cannot promote themselves.

## Super Admin
- Super Admin can approve pending request as Admin;
- Super Admin can promote Admin to Super Admin with atomic count increment;
- Super Admin can demote another Super Admin only if count remains >= 1;
- final active Super Admin cannot be demoted or suspended;
- promotion/demotion without matching workspace count update fails;
- Super Admin governance action writes an immutable audit event.

## Suspended
- suspended Admin/Super Admin cannot read private operational records;
- reactivation by active Super Admin restores access.

## Guest
- unauthenticated user cannot access any private workspace Firestore record;
- guest Quick Invoice requires no Firestore access.
