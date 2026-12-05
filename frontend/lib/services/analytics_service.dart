import 'package:firebase_analytics/firebase_analytics.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/foundation.dart';

/// Firebase Analytics wrapper kept OFF by default until Privacy Policy and Play Store Data Safety
/// are updated for analytics collection.
///
/// To turn analytics on for a release:
/// 1. Update web/public/privacy/index.html and Google Play Console Data Safety.
/// 2. Set `firebase_analytics_collection_enabled` to `true` in AndroidManifest.xml.
/// 3. Set [enabled] below to `true`.
class AnalyticsService {
  AnalyticsService._();

  static const bool enabled = false;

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

