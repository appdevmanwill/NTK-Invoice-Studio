> HISTORICAL REFERENCE — retained for provenance. Current release authority is docs/DEPLOYMENT.md and the 004A handoff. Do not execute older owner-bootstrap, attestation, billing or deployment commands from this document.

> Historical foundation document retained from 002D. Current corrective state and acceptance boundaries are in REVIEW_HANDOFF.md and docs/SYNC_PROTOCOL_002E.md. Earlier completion, version or release statements are historical.

# Firebase Spark Setup — Beginner Checklist

## Goal
Run NTK Invoice Studio using Firebase Spark without activating Blaze.

## 1. Create/select Firebase project
- Use the Firebase Console.
- Keep the project on the **Spark** plan.
- Do not attach a Cloud Billing account.

## 2. Register a Web App
- Add a Firebase Web App.
- Copy only the public Web App configuration.
- Copy `firebase-config.example.js` to `firebase-config.js` and fill the public values.

Firebase Web configuration is not a service-account secret. Never add private credentials.

## 3. Authentication
- Open Authentication → Sign-in method.
- Enable **Google**.
- Do not enable Studio email/password unless the product canon is explicitly changed later.
- Configure the authorized domain(s) used for Firebase Hosting/custom domain.

## 4. Firestore
- Create the Firestore database.
- Use Firebase Emulator Suite first for Rules testing.
- Test `firestore.rules` against `tests/FIRESTORE_SECURITY_TEST_MATRIX.md`.
- Deploy rules only after tests pass.

## 5. First real login
The first real Google account to initialize the empty Studio workspace becomes the first **Super Admin**.

Choose this account carefully. Use a long-term NTK Hub-controlled Google account, not a temporary personal/test account.

## 6. Second Super Admin recommendation
Once the system is stable, approve a second trusted Google account as Admin and deliberately promote it to Super Admin. Keep at least two trusted Super Admins for continuity.

## 7. Later staff
- Staff selects Continue with Google.
- New account receives Pending status.
- Super Admin opens Team & Access.
- Super Admin approves request.
- User becomes Admin.
- Promotion to Super Admin is a separate deliberate action.

## 8. App Check
Configure App Check if suitable for the Firebase web project. Do not introduce a paid backend merely for App Check. ZCode should verify the selected provider/settings remain compatible with the intended Spark deployment.

## 9. Never add these secrets to frontend
- Firebase Admin/service-account JSON
- Paystack secret key
- SMTP password/API secret
- NRS secret
- private OAuth client secret
- database/server passwords

## Emergency recovery
Normal role administration happens inside Studio. Developer-level emergency recovery remains outside Studio through the Firebase project/source/deployment administration process.

Document the actual project owner accounts securely after deployment. This is a disaster-recovery procedure, not a normal Super Admin feature.
