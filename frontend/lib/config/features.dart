/// Feature switches decided by the product team.
library;

/// 2-minute camera + microphone evidence recording during an SOS.
/// Off until Phase 2: no recording, no upload, and camera, microphone and notifications
/// (used only by the recording service) are not asked for: 3 fewer permission prompts
/// on first run. The code is kept as it is.
///
/// Phase 2: set this to true AND restore the commented camera/microphone/notification lines
/// in android/app/src/main/AndroidManifest.xml and MainActivity.kt (search "PHASE 2"), and put
/// recording back in lib/legal/terms_content.dart (bump its version) and web/public/privacy.
const bool kEvidenceRecordingEnabled = false;

/// Guest mode (Instant SOS without an account) for NEW installs.
/// Off: after the terms, a new user sees Sign In / Sign Up. No quick setup (name + guardian),
/// and no "Guest User" button on the sign-in screen.
/// Users who are already guests (from an older version) are NOT affected: their guest session
/// is restored on launch and they go straight to the SOS screen as before. Sign in / sign up
/// still moves their guardians and guest alerts to the account.
/// The guest code is kept as it is: set this to true to bring the old first-run flow back.
const bool kGuestModeEnabled = false;
