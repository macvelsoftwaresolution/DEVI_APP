import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:uuid/uuid.dart';
import '../legal/terms_content.dart';

/// First-run steps: terms → quick setup (name + guardian) → Instant SOS as a guest.
/// Each step is stored on the device so it is shown only once.
class OnboardingService {
  OnboardingService._();

  static const String _keyTermsVersion = 'devi_terms_version';
  static const String _keyPrivacyVersion = 'devi_privacy_version';
  static const String _keyAgeConfirmed = 'devi_age_confirmed';
  static const String _keyConsentEventId = 'devi_consent_event_id';
  static const String _keyTermsAcceptedAt = 'devi_terms_accepted_at';
  static const String _keySetupDone = 'devi_quick_setup_done';
  static const String _keyDisclosureAccepted = 'devi_permission_disclosure_accepted';
  static const String _keySignInReminder = 'devi_sign_in_reminder';
  static const String _keySignInLastAsked = 'devi_sign_in_last_asked';

  /// True only when the CURRENT Terms and Privacy Policy versions were both accepted and the
  /// user confirmed they are 18 or older. A new version of either is shown again.
  static Future<bool> hasAcceptedCurrentTerms() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      return prefs.getString(_keyTermsVersion) == TermsContent.version &&
          prefs.getString(_keyPrivacyVersion) == TermsContent.privacyVersion &&
          (prefs.getBool(_keyAgeConfirmed) ?? false);
    } catch (e) {
      debugPrint('Onboarding: could not read terms state: $e');
      return false;
    }
  }

  /// Called only after all three consent checkboxes are ticked: Terms, Privacy Policy, 18+
  static Future<void> acceptTerms() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_keyTermsVersion, TermsContent.version);
    await prefs.setString(_keyPrivacyVersion, TermsContent.privacyVersion);
    await prefs.setBool(_keyAgeConfirmed, true);
    // One ID per acceptance: the server stores a resend once, and a later re-accept separately
    await prefs.setString(_keyConsentEventId, const Uuid().v4());
    await prefs.setString(_keyTermsAcceptedAt, DateTime.now().toUtc().toIso8601String());
  }

  /// The current acceptance's event ID (sent with its consent record). Made now when missing.
  static Future<String> consentEventId() async {
    final prefs = await SharedPreferences.getInstance();
    final saved = prefs.getString(_keyConsentEventId);
    if (saved != null && saved.isNotEmpty) return saved;
    final id = const Uuid().v4();
    await prefs.setString(_keyConsentEventId, id);
    return id;
  }

  /// Consent withdrawn (Settings): the consent screen is shown again before DEVI can be used
  static Future<void> clearConsent() async {
    final prefs = await SharedPreferences.getInstance();
    for (final key in [_keyTermsVersion, _keyPrivacyVersion, _keyAgeConfirmed, _keyTermsAcceptedAt, _keyConsentEventId]) {
      await prefs.remove(key);
    }
  }

  /// When the current consent was given (UTC, ISO 8601), or null
  static Future<String?> termsAcceptedAt() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      return prefs.getString(_keyTermsAcceptedAt);
    } catch (_) {
      return null;
    }
  }

  /// True once the user tapped Continue on the location/camera/microphone disclosure
  static Future<bool> hasAcceptedPermissionDisclosure() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      return prefs.getBool(_keyDisclosureAccepted) ?? false;
    } catch (e) {
      debugPrint('Onboarding: could not read disclosure state: $e');
      return false;
    }
  }

  static Future<void> acceptPermissionDisclosure() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool(_keyDisclosureAccepted, true);
  }

  static Future<bool> isSetupDone() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      return prefs.getBool(_keySetupDone) ?? false;
    } catch (e) {
      debugPrint('Onboarding: could not read setup state: $e');
      return false;
    }
  }

  static Future<void> markSetupDone() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool(_keySetupDone, true);
  }

  /// Data or account deleted: the next start is a new user again, so quick setup (name + guardian)
  /// is shown again. Without this a new guest reaches SOS with no guardian.
  static Future<void> clearSetupDone() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_keySetupDone);
  }

  /// Guest tapped "Later" on the sign in prompt after an SOS: ask once more on the next app open
  static Future<void> setSignInReminder() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool(_keySignInReminder, true);
  }

  /// True once after [setSignInReminder]; reading it clears it, so the reminder is never repeated
  static Future<bool> takeSignInReminder() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final pending = prefs.getBool(_keySignInReminder) ?? false;
      if (pending) await prefs.remove(_keySignInReminder);
      return pending;
    } catch (e) {
      debugPrint('Onboarding: could not read sign in reminder: $e');
      return false;
    }
  }

  static Future<void> clearSignInReminder() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_keySignInReminder);
  }

  /// How often a guest is asked again to sign in / sign up, on app open (never during an SOS)
  static const Duration signInReminderInterval = Duration(days: 7);

  /// True when a guest was never asked to sign in, or was last asked [signInReminderInterval] ago
  static Future<bool> isPeriodicSignInReminderDue({DateTime? now}) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final last = DateTime.tryParse(prefs.getString(_keySignInLastAsked) ?? '');
      if (last == null) return true;
      return (now ?? DateTime.now()).toUtc().difference(last) >= signInReminderInterval;
    } catch (e) {
      debugPrint('Onboarding: could not read periodic sign in reminder: $e');
      return false;
    }
  }

  /// The sign in sheet was shown (after an SOS or as the periodic reminder): the next periodic
  /// ask is [signInReminderInterval] from now
  static Future<void> markSignInAsked({DateTime? now}) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_keySignInLastAsked, (now ?? DateTime.now()).toUtc().toIso8601String());
    } catch (e) {
      debugPrint('Onboarding: could not save periodic sign in reminder: $e');
    }
  }
}
