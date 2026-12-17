import 'package:firebase_analytics/firebase_analytics.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/foundation.dart';

/// Firebase Analytics wrapper. ON: the Privacy Policy covers analytics.
/// Before publishing a build with it on: Play Console Data Safety must declare analytics, and the
/// public privacy page (web/public/privacy) must be the final Privacy Policy.
///
/// To turn analytics off: set [enabled] below to `false` AND
/// `firebase_analytics_collection_enabled` to `false` in AndroidManifest.xml.
class AnalyticsService {
  AnalyticsService._();

  static const bool enabled = true;

  static bool get _isSupported => !kIsWeb && defaultTargetPlatform == TargetPlatform.android;

  /// Initializes Firebase on Android without slowing down SOS start-up.
  static Future<void> init() async {
    if (!_isSupported) return;
    try {
      await Firebase.initializeApp();
      await FirebaseAnalytics.instance.setAnalyticsCollectionEnabled(enabled);
    } catch (_) {
      // Analytics must never block or crash an emergency SOS start-up.
    }
  }
}

