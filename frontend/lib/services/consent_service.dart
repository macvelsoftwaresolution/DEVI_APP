import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:uuid/uuid.dart';
import '../legal/terms_content.dart';
import 'api_service.dart';
import 'app_state.dart';
import 'onboarding_service.dart';

/// Sends consent records (Terms version, Privacy version, 18+) and withdrawals to the server's
/// consent log (POST /api/consent; legal review 26 Nov 2026, Issue 1).
///
/// The consent screen comes first, before the person is known to the server, so the record is
/// kept on the phone (OnboardingService) and sent once there is someone to record it for:
/// right after the screen when signed in, after the guest session starts, after sign in or sign
/// up, and on every launch until the server has it. It is sent once per person and acceptance.
/// A withdrawal that could not be sent is kept and sent first on the next of those moments.
/// Never blocks anything, and never stands in the way of an SOS.
class ConsentService {
  ConsentService._();

  static const String _keyLoggedFor = 'devi_consent_logged_for';
  static const String _keyPendingWithdrawal = 'devi_consent_withdraw_pending';
  static Future<bool>? _running;

  /// Who the record would be for now, or null when nobody is known yet
  @visibleForTesting
  static String? subjectKey({required bool isGuest, required String phone, required String? token}) {
    if (!isGuest && phone.isNotEmpty && token != null && token.isNotEmpty) return 'user:$phone';
    if (isGuest && RegExp(r'^GUEST_[0-9A-F]{32}$').hasMatch(phone)) return 'guest:$phone';
    return null;
  }

  static String? _currentSubject() {
    final app = AppState.instance;
    return subjectKey(isGuest: app.isGuest, phone: app.phone, token: ApiService.instance.authToken);
  }

  /// Sends what is due. True when the server has the current acceptance (now or before).
  /// Calls made while one is running share it, so nothing is sent twice at once.
  static Future<bool> sync() => _running ??= _sync()
      // Never stuck: a hung send must not stop the next launch's retry from running
      .timeout(const Duration(seconds: 20), onTimeout: () => false)
      .whenComplete(() => _running = null);

  @visibleForTesting
  static void resetForTest() => _running = null;

  static Future<bool> _sync() async {
    try {
      final subject = _currentSubject();
      if (subject == null) return false;
      final prefs = await SharedPreferences.getInstance();

      // An earlier withdrawal first, so the log keeps the order it happened in
      await _sendPendingWithdrawal(prefs, subject);

      if (!await OnboardingService.hasAcceptedCurrentTerms()) return false;
      final eventId = await OnboardingService.consentEventId();
      final key = '$subject|$eventId';
      if (prefs.getString(_keyLoggedFor) == key) return true;

      final ok = await ApiService.instance.recordConsent(
        eventId: eventId,
        termsVersion: TermsContent.version,
        privacyVersion: TermsContent.privacyVersion,
        acceptedAt: await OnboardingService.termsAcceptedAt(),
        platform: _platform(),
        appVersion: await _appVersion(),
        guestId: _guestIdOf(subject),
      );
      if (ok) await prefs.setString(_keyLoggedFor, key);
      return ok;
    } catch (e) {
      debugPrint('Consent: could not send the record: $e');
      return false;
    }
  }

  /// Settings → Withdraw consent. The consent on this phone is removed at once (the consent
  /// screen shows again before DEVI can be used); the withdrawal is recorded on the server now,
  /// or kept and sent later when offline. Returns true when the server has it now.
  static Future<bool> withdraw() async {
    final subject = _currentSubject();
    final prefs = await SharedPreferences.getInstance();
    var sent = false;

    if (subject != null && await OnboardingService.hasAcceptedCurrentTerms()) {
      // The acceptance first, if it never reached the server
      await sync();
      final event = {
        'eventId': const Uuid().v4(),
        'subject': subject,
        'termsVersion': TermsContent.version,
        'privacyVersion': TermsContent.privacyVersion,
        'at': DateTime.now().toUtc().toIso8601String(),
      };
      await prefs.setString(_keyPendingWithdrawal, jsonEncode(event));
      sent = await _sendPendingWithdrawal(prefs, subject);
    }

    await OnboardingService.clearConsent();
    await prefs.remove(_keyLoggedFor);
    return sent;
  }

  /// After Delete my data / Delete account: the server already recorded the withdrawal with the
  /// deletion, so only this phone's consent is cleared. The consent screen (step 1) shows next.
  static Future<void> clearAfterDeletion() async {
    final prefs = await SharedPreferences.getInstance();
    await OnboardingService.clearConsent();
    await prefs.remove(_keyLoggedFor);
    await prefs.remove(_keyPendingWithdrawal);
  }

  /// Sends the kept withdrawal when it belongs to [subject]. True when the server has it.
  static Future<bool> _sendPendingWithdrawal(SharedPreferences prefs, String subject) async {
    final raw = prefs.getString(_keyPendingWithdrawal);
    if (raw == null) return false;
    final Map<String, dynamic> event;
    try {
      event = Map<String, dynamic>.from(jsonDecode(raw) as Map);
    } catch (_) {
      await prefs.remove(_keyPendingWithdrawal);
      return false;
    }
    // Made for someone else (signed out since): it can only be sent as that person
    if (event['subject'] != subject) return false;

    final ok = await ApiService.instance.recordConsent(
      eventId: event['eventId'] as String,
      action: 'withdraw',
      termsVersion: event['termsVersion'] as String,
      privacyVersion: event['privacyVersion'] as String,
      acceptedAt: event['at'] as String?,
      platform: _platform(),
      appVersion: await _appVersion(),
      guestId: _guestIdOf(subject),
    );
    if (ok) await prefs.remove(_keyPendingWithdrawal);
    return ok;
  }

  /// True while a withdrawal waits to be sent (shown to no one; for tests)
  @visibleForTesting
  static Future<bool> hasPendingWithdrawal() async =>
      (await SharedPreferences.getInstance()).getString(_keyPendingWithdrawal) != null;

  static String? _guestIdOf(String subject) => subject.startsWith('guest:') ? subject.substring(6) : null;

  static String _platform() {
    if (kIsWeb) return 'web';
    if (defaultTargetPlatform == TargetPlatform.iOS) return 'ios';
    return 'android';
  }

  static Future<String?> _appVersion() async {
    try {
      final info = await PackageInfo.fromPlatform();
      return info.buildNumber.isEmpty ? info.version : '${info.version}+${info.buildNumber}';
    } catch (_) {
      return null;
    }
  }
}
