import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:uuid/uuid.dart';
import '../utils/phone_utils.dart';
import 'api_service.dart';
import 'consent_service.dart';
import 'emergency_media_service.dart';
import 'onboarding_service.dart';

class GuardianModel {
  final String name;
  final String phone;

  /// Where the guardian stands on the server (POST /user/guardian-status): accepted, waiting,
  /// not_asked, declined, stopped or not_saved. Null until the app has asked. Never saved or sent.
  String? status;

  GuardianModel({required this.name, required this.phone, this.status});

  /// Declined, did not answer in 7 days, or chose stop: gets no SOS (the server skips them)
  bool get notAgreed => status == 'declined' || status == 'stopped';

  Map<String, String> toMap() => {'name': name, 'phone': phone};

  factory GuardianModel.fromMap(Map<String, dynamic> map) {
    return GuardianModel(
      name: map['name']?.toString() ?? '',
      phone: PhoneUtils.normalize(map['phone']?.toString() ?? ''),
    );
  }
}

class AppState extends ChangeNotifier {
  static final AppState instance = AppState._internal();

  /// Most guardians a user can have (the server sends SOS WhatsApp to at most this many)
  static const int maxGuardians = 3;
  factory AppState() => instance;
  AppState._internal();

  String name = '';
  String phone = '';
  String address1 = '';
  String address2 = '';
  String? profilePhotoPath;
  bool isGuest = false;
  bool isLoading = false;
  String? activeAlertId;
  bool isEmergencyActive = false;

  // Name + guardian from the first-run quick setup (kept on the device, used by
  // Instant SOS and merged into the account on sign in / pre-filled on sign up)
  String setupName = '';
  final List<GuardianModel> _setupGuardians = [];
  List<GuardianModel> get setupGuardians => List.unmodifiable(_setupGuardians);

  final List<GuardianModel> _guardians = [];

  List<GuardianModel> get rawGuardians => List.unmodifiable(_guardians);

  List<GuardianModel> get guardians => List.unmodifiable(_guardians);

  void setActiveEmergency(String? alertId) {
    activeAlertId = alertId;
    isEmergencyActive = alertId != null;
    notifyListeners();
  }

  void clearActiveEmergency() {
    activeAlertId = null;
    isEmergencyActive = false;
    notifyListeners();
  }

  void setProfilePhoto(String? path) {
    profilePhotoPath = path;
    notifyListeners();
  }

  void setGuestMode(bool guest) {
    isGuest = guest;
    if (guest) {
      initGuestSession();
    }
    notifyListeners();
  }

  void toggleGuestMode() {
    isGuest = !isGuest;
    if (isGuest) {
      initGuestSession();
    }
    notifyListeners();
  }

  // --- Persistent Session Management ---
  static const String _keyLoggedInPhone = 'devi_logged_in_phone';
  static const String _keyIsLoggedIn = 'devi_is_logged_in';
  static const String _keyProfilePhoto = 'devi_profile_photo';
  static const String _keyGuestId = 'devi_guest_id';
  static const String _keyGuestGuardians = 'devi_guest_guardians';
  // A signed-in user's guardians as last seen, so one who declined (and was removed on the server)
  // can still be shown to the user after a restart (Phase B Part 4)
  static const String _keyAccountGuardians = 'devi_account_guardians';
  static const String _keyAuthToken = 'devi_auth_token';
  static const String _keySetupName = 'devi_setup_name';
  // Control tokens of SOS alerts sent as a guest: proof for moving them to the account on sign in
  static const String _keyGuestAlerts = 'devi_guest_alert_tokens';

  // Auth token lives in encrypted storage (Android Keystore / iOS Keychain), not SharedPreferences
  static const FlutterSecureStorage _secureStorage = FlutterSecureStorage();

  Future<String?> _readAuthToken(SharedPreferences prefs) async {
    final token = await _secureStorage.read(key: _keyAuthToken);
    if (token != null && token.isNotEmpty) return token;

    // One-time migration of tokens saved by older app versions
    final legacyToken = prefs.getString(_keyAuthToken);
    if (legacyToken != null && legacyToken.isNotEmpty) {
      await _secureStorage.write(key: _keyAuthToken, value: legacyToken);
      await prefs.remove(_keyAuthToken);
    }
    return legacyToken;
  }

  // Guest guardians and the quick-setup name are personal data, so they also live in encrypted
  // storage. Values saved by older app versions in SharedPreferences move over on first read.
  Future<String?> _readPrivate(SharedPreferences prefs, String key) async {
    final value = await _secureStorage.read(key: key);
    if (value != null) return value;
    final legacy = prefs.getString(key);
    if (legacy != null) {
      await _secureStorage.write(key: key, value: legacy);
      await prefs.remove(key);
    }
    return legacy;
  }

  Future<void> _writePrivate(SharedPreferences prefs, String key, String value) async {
    await _secureStorage.write(key: key, value: value);
    await prefs.remove(key);
  }

  /// Initializes anonymous guest session with unique ID and syncs to Supabase
  Future<void> initGuestSession() async {
    isGuest = true;
    try {
      final prefs = await SharedPreferences.getInstance();
      final guestId = await _ensureGuestId(prefs);
      phone = guestId;
      if (name.isEmpty) name = setupName;

      // Restore locally saved guest guardians if any
      final localGuardiansJson = await _readPrivate(prefs, _keyGuestGuardians);
      if (localGuardiansJson != null && localGuardiansJson.isNotEmpty) {
        final list = jsonDecode(localGuardiansJson) as List<dynamic>?;
        if (list != null && list.isNotEmpty) {
          _guardians.clear();
          for (var item in list) {
            _guardians.add(GuardianModel.fromMap(Map<String, dynamic>.from(item as Map)));
          }
        }
      }

      notifyListeners();

      // Sync guest user with is_guest = true in Supabase. The name lets guardians see who asks
      // in their WhatsApp request.
      final guardiansPayload = _guardians.where((g) => !g.notAgreed).map((g) => g.toMap()).toList();
      await ApiService.instance.syncGuestUser(
        guestId: guestId,
        guardians: guardiansPayload,
        name: _guestName,
      );
      refreshGuardianStatuses();
      // The guest is known now: the consent given on the first screen can be recorded
      ConsentService.sync();
    } catch (e) {
      debugPrint('Error initializing guest session: $e');
    }
  }

  // The name a guest gave in quick setup (or later), for the guardian's WhatsApp request
  String? get _guestName {
    final n = (name.trim().isNotEmpty ? name : setupName).trim();
    return n.isEmpty || n == 'Guest User' ? null : n;
  }

  /// Random, not time-based: a guest ID must not be guessable. Older time-based IDs
  /// (e.g. GUEST_MVQCFVUF) are replaced; alerts sent with them stay reachable by their tokens.
  Future<String> _ensureGuestId(SharedPreferences prefs) async {
    final saved = prefs.getString(_keyGuestId);
    if (saved != null && RegExp(r'^GUEST_[0-9A-F]{32}$').hasMatch(saved)) return saved;
    final guestId = 'GUEST_${const Uuid().v4().replaceAll('-', '').toUpperCase()}';
    await prefs.setString(_keyGuestId, guestId);
    return guestId;
  }

  Future<void> saveSession(String userPhone, [String? token]) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setBool(_keyIsLoggedIn, true);
      await prefs.setString(_keyLoggedInPhone, userPhone);
      if (profilePhotoPath != null) {
        await prefs.setString(_keyProfilePhoto, profilePhotoPath!);
      }
      final tokenToSave = token ?? ApiService.instance.authToken;
      if (tokenToSave != null && tokenToSave.isNotEmpty) {
        await _secureStorage.write(key: _keyAuthToken, value: tokenToSave);
      }
      // Reset any previous emergency media banner for fresh user session
      EmergencyMediaService.instance.reset();
      // Signed in / signed up: the first-run quick setup is no longer needed
      await OnboardingService.markSetupDone();
      await OnboardingService.clearSignInReminder();
    } catch (e) {
      debugPrint('Error saving session: $e');
    }
    await claimGuestAlerts();
    // Signed in or signed up: record the consent for the account too
    ConsentService.sync();
  }

  /// Keeps the control token of an SOS sent as a guest, so the alert and its evidence
  /// can move to the account when the user signs in later.
  Future<void> rememberGuestAlert(String alertId) async {
    if (!isGuest) return;
    final token = ApiService.instance.sosControlToken(alertId);
    if (token == null) return;
    try {
      final alerts = await _readGuestAlerts();
      alerts[alertId] = token;
      await _secureStorage.write(key: _keyGuestAlerts, value: jsonEncode(alerts));
    } catch (e) {
      debugPrint('Error saving guest alert: $e');
    }
  }

  /// Alerts sent as a guest on this device (alert ID → control token), for the guest's history
  Future<Map<String, String>> guestAlertTokens() async {
    try {
      return await _readGuestAlerts();
    } catch (e) {
      debugPrint('Error reading guest alerts: $e');
      return {};
    }
  }

  Future<Map<String, String>> _readGuestAlerts() async {
    final json = await _secureStorage.read(key: _keyGuestAlerts);
    if (json == null || json.isEmpty) return {};
    return Map<String, String>.from(jsonDecode(json) as Map);
  }

  /// After sign in: moves the alerts sent as a guest on this device to the account.
  /// Kept on the device when the server cannot be reached, so the next sign in retries.
  Future<void> claimGuestAlerts() async {
    if (isGuest) return;
    try {
      final alerts = await _readGuestAlerts();
      if (alerts.isEmpty) return;
      final ok = await ApiService.instance.claimGuestAlerts(alerts);
      if (ok) await _secureStorage.delete(key: _keyGuestAlerts);
    } catch (e) {
      debugPrint('Error claiming guest alerts: $e');
    }
  }

  /// After the account was deleted on the server: signs out and also forgets the guardians,
  /// setup name and guest alerts kept on this phone. The consent is cleared separately
  /// (ConsentService.clearAfterDeletion), and quick setup is asked again.
  Future<void> clearAfterAccountDeleted() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      for (final key in [_keyGuestGuardians, _keySetupName, _keyGuestAlerts, _keyAccountGuardians]) {
        await _secureStorage.delete(key: key);
        await prefs.remove(key);
      }
      // The next start asks for name + guardian again (quick setup)
      await OnboardingService.clearSetupDone();
    } catch (e) {
      debugPrint('Error clearing local data after account deletion: $e');
    }
    setupName = '';
    _setupGuardians.clear();
    await clearSession();
  }

  Future<void> clearSession() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.remove(_keyIsLoggedIn);
      await prefs.remove(_keyLoggedInPhone);
      await prefs.remove(_keyProfilePhoto);
      await prefs.remove(_keyAuthToken);
      // Signed out: the next launch shows sign in, not the old guest session
      await prefs.remove(_keyGuestId);
      await _secureStorage.delete(key: _keyAuthToken);
      await _secureStorage.delete(key: _keyAccountGuardians);
    } catch (e) {
      debugPrint('Error clearing session: $e');
    }

    // Reset local state & any active emergency media banners
    ApiService.instance.setAuthToken(null);
    EmergencyMediaService.instance.reset();
    name = '';
    phone = '';
    address1 = '';
    address2 = '';
    profilePhotoPath = null;
    isGuest = false;
    _guardians.clear();
    notifyListeners();
  }

  Future<bool> checkAutoLogin() async {
    await _loadQuickSetup();
    ApiService.instance.loadAllowedCountries();
    try {
      final prefs = await SharedPreferences.getInstance();
      final isLoggedIn = prefs.getBool(_keyIsLoggedIn) ?? false;
      final savedPhone = PhoneUtils.normalize(prefs.getString(_keyLoggedInPhone) ?? '');
      final savedPhoto = prefs.getString(_keyProfilePhoto);
      final savedToken = await _readAuthToken(prefs);

      if (savedToken != null && savedToken.isNotEmpty) {
        ApiService.instance.setAuthToken(savedToken);
      }

      if (savedPhoto != null && savedPhoto.isNotEmpty) {
        profilePhotoPath = savedPhoto;
      }

      if (isLoggedIn && savedPhone.isNotEmpty) {
        phone = savedPhone;
        await prefs.setString(_keyLoggedInPhone, savedPhone);
        final session = await ApiService.instance.refreshSession();
        if (session == false) {
          // Signing in needs a code now, so this device cannot renew it alone: back to sign in
          await clearSession();
          return false;
        }
        if (session == true) {
          await _secureStorage.write(key: _keyAuthToken, value: ApiService.instance.authToken);
        }
        // Load latest profile from backend
        await loadUserProfile(savedPhone);
        return true;
      } else {
        // Restore guest session and local guardians if app was used in guest mode
        if (prefs.getString(_keyGuestId)?.isNotEmpty ?? false) {
          phone = await _ensureGuestId(prefs);
          isGuest = true;
          if (name.isEmpty) name = setupName;
          final localG = await _readPrivate(prefs, _keyGuestGuardians);
          if (localG != null && localG.isNotEmpty) {
            final list = jsonDecode(localG) as List<dynamic>?;
            if (list != null && list.isNotEmpty) {
              _guardians.clear();
              for (var item in list) {
                _guardians.add(GuardianModel.fromMap(Map<String, dynamic>.from(item as Map)));
              }
            }
          }
        }
      }
    } catch (e) {
      debugPrint('Error checking auto-login: $e');
    }
    return false;
  }

  // --- Dynamic Backend Sync: Load User Profile ---
  Future<void> loadUserProfile(String userPhone) async {
    if (userPhone.isEmpty) return;
    isLoading = true;
    notifyListeners();

    try {
      final data = await ApiService.instance.getProfile(userPhone);
      if (data != null) {
        phone = data['phone'] ?? userPhone;
        name = data['name'] ?? '';
        address1 = data['address1'] ?? '';
        address2 = data['address2'] ?? '';
        
        final list = data['guardians'] as List<dynamic>?;
        if (list != null) {
          final before = await _readAccountGuardians();
          _guardians.clear();
          for (var item in list) {
            _guardians.add(GuardianModel.fromMap(Map<String, dynamic>.from(item as Map)));
          }
          // A guardian seen before but no longer on the server is shown only when the server says
          // they declined or stopped (so the user knows). Never sent back: that would add them again.
          final gone = before.where((g) => !_guardians.any((x) => x.phone == g.phone)).toList();
          if (gone.isNotEmpty) {
            final statuses = await ApiService.instance.guardianStatuses(gone.map((g) => g.phone).toList());
            for (final g in gone) {
              g.status = statuses?[g.phone];
              if (g.notAgreed && _guardians.length < maxGuardians) _guardians.add(g);
            }
          }
        }
        isGuest = false;
        await refreshGuardianStatuses();
      }
    } catch (e) {
      debugPrint('Error loading user profile: $e');
    } finally {
      isLoading = false;
      notifyListeners();
    }
  }

  // --- Dynamic Backend Sync: Update Profile ---
  Future<bool> saveProfileToBackend({
    String? newName,
    String? newPhone,
    String? newAddress1,
    String? newAddress2,
    List<GuardianModel>? newGuardians,
    String? otp,
  }) async {
    final targetPhone = (newPhone != null && newPhone.isNotEmpty) ? newPhone : phone;
    if (targetPhone.isEmpty) return false;

    isLoading = true;
    notifyListeners();

    try {
      // A guardian who declined or stopped is not sent: sending them would add them again
      final guardiansPayload = (newGuardians ?? _guardians)
          .where((g) => !g.notAgreed)
          .map((g) => g.toMap())
          .toList();

      final success = await ApiService.instance.updateProfile(
        phone: targetPhone,
        name: newName ?? name,
        address1: newAddress1 ?? address1,
        address2: newAddress2 ?? address2,
        guardians: guardiansPayload,
        otp: otp,
      );

      if (success) {
        if (newName != null) name = newName;
        phone = targetPhone;
        if (newAddress1 != null) address1 = newAddress1;
        if (newAddress2 != null) address2 = newAddress2;
        if (newGuardians != null) {
          _guardians.clear();
          _guardians.addAll(newGuardians);
        }
        isGuest = false;
        await _writeAccountGuardians();
        notifyListeners();
        // The new guardian's WhatsApp request goes out just after the save
        Future.delayed(const Duration(seconds: 4), refreshGuardianStatuses);
        return true;
      }
    } catch (e) {
      debugPrint('Error saving profile to backend: $e');
    } finally {
      isLoading = false;
      notifyListeners();
    }
    return false;
  }

  // --- First-run quick setup ---
  Future<void> _loadQuickSetup() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      setupName = await _readPrivate(prefs, _keySetupName) ?? '';
      _setupGuardians.clear();
      final json = await _readPrivate(prefs, _keyGuestGuardians);
      if (json != null && json.isNotEmpty) {
        final list = jsonDecode(json) as List<dynamic>?;
        for (final item in list ?? const []) {
          _setupGuardians.add(GuardianModel.fromMap(Map<String, dynamic>.from(item as Map)));
        }
      }
    } catch (e) {
      debugPrint('Error loading quick setup: $e');
    }
  }

  /// Saves the quick-setup name and guardian on the device. The guardian goes first in
  /// the device guardian list, which Instant SOS (guest mode) uses.
  Future<void> saveQuickSetup({required String name, required GuardianModel guardian}) async {
    setupName = name;
    final merged = <GuardianModel>[guardian];
    for (final g in _setupGuardians) {
      if (g.phone != guardian.phone) merged.add(g);
    }
    _setupGuardians
      ..clear()
      ..addAll(merged);
    try {
      final prefs = await SharedPreferences.getInstance();
      await _writePrivate(prefs, _keySetupName, name);
      await _writePrivate(prefs, _keyGuestGuardians, jsonEncode(merged.map((g) => g.toMap()).toList()));
    } catch (e) {
      debugPrint('Error saving quick setup: $e');
    }
    notifyListeners();
  }

  /// After sign in: add quick-setup guardians the account does not have yet (max [maxGuardians] total)
  Future<void> mergeSetupGuardiansIntoAccount() async {
    if (_setupGuardians.isEmpty || isGuest || phone.isEmpty) return;
    final merged = List<GuardianModel>.from(_guardians);
    var changed = false;
    for (final g in _setupGuardians) {
      if (merged.length >= maxGuardians) break;
      if (g.phone == phone) continue; // never the user's own number
      if (merged.any((m) => m.phone == g.phone)) continue;
      merged.add(g);
      changed = true;
    }
    if (changed) {
      await saveProfileToBackend(newGuardians: merged);
    }
  }

  /// Set when a guardian could not be added (e.g. they chose stop for this user); the Settings
  /// screen shows it once and clears it
  String? guardianError;

  Future<void> addGuardian(String name, String phone) async {
    if (_guardians.length >= maxGuardians) return;
    final added = GuardianModel(name: name, phone: phone);
    _guardians.add(added);
    notifyListeners();
    if (!isGuest && this.phone.isNotEmpty) {
      // Signed in: the server may refuse this number (stopped, or asked 5 times already)
      if (!await saveProfileToBackend()) {
        final code = ApiService.instance.lastProfileErrorCode;
        if (code == 'GUARDIAN_DECLINED' || code == 'GUARDIAN_INVITE_LIMIT') {
          _guardians.remove(added);
          guardianError = ApiService.instance.lastProfileError;
          notifyListeners();
        }
      }
      return;
    }
    _autoSyncGuardians();
  }

  // Never the last one: an SOS with no guardian reaches nobody (the dashboard has no one watching).
  // A guardian who declined or stopped can always be removed: they get no SOS anyway.
  void removeGuardian(int index) {
    if (index < 0 || index >= _guardians.length) return;
    if (_guardians.length > 1 || _guardians[index].notAgreed) {
      _guardians.removeAt(index);
      notifyListeners();
      _autoSyncGuardians();
    }
  }

  /// Asks the server where each guardian stands, to show it next to them.
  /// Quiet on failure: the old statuses stay.
  Future<void> refreshGuardianStatuses() async {
    if (_guardians.isEmpty || phone.isEmpty) return;
    final statuses = await ApiService.instance.guardianStatuses(
      _guardians.map((g) => g.phone).toList(),
      guestId: isGuest ? phone : null,
    );
    if (statuses == null) return;
    for (final g in _guardians) {
      final s = statuses[g.phone];
      if (s != null) g.status = s;
    }
    if (!isGuest) await _writeAccountGuardians();
    notifyListeners();
  }

  Future<List<GuardianModel>> _readAccountGuardians() async {
    try {
      final json = await _secureStorage.read(key: _keyAccountGuardians);
      if (json == null || json.isEmpty) return [];
      return (jsonDecode(json) as List<dynamic>)
          .map((item) => GuardianModel.fromMap(Map<String, dynamic>.from(item as Map)))
          .toList();
    } catch (e) {
      debugPrint('Error reading saved guardians: $e');
      return [];
    }
  }

  Future<void> _writeAccountGuardians() async {
    if (isGuest) return;
    try {
      await _secureStorage.write(key: _keyAccountGuardians, value: jsonEncode(_guardians.map((g) => g.toMap()).toList()));
    } catch (e) {
      debugPrint('Error saving guardians: $e');
    }
  }

  void setGuardians(List<GuardianModel> list) {
    _guardians.clear();
    _guardians.addAll(list);
    notifyListeners();
    _autoSyncGuardians();
  }

  void _autoSyncGuardians() async {
    if (isGuest && phone.isNotEmpty) {
      // 1. Save guest guardians on the device (encrypted storage) so they never vanish on app restart
      try {
        final prefs = await SharedPreferences.getInstance();
        final list = _guardians.map((g) => g.toMap()).toList();
        await _writePrivate(prefs, _keyGuestGuardians, jsonEncode(list));
      } catch (e) {
        debugPrint('Error saving guest guardians locally: $e');
      }

      // 2. Sync to Supabase in background (without those who declined or stopped: sending them
      // would add them again), then show where each guardian stands
      final guardiansPayload = _guardians.where((g) => !g.notAgreed).map((g) => g.toMap()).toList();
      ApiService.instance
          .syncGuestUser(guestId: phone, guardians: guardiansPayload, name: _guestName)
          .then((_) => Future.delayed(const Duration(seconds: 4), refreshGuardianStatuses));
    } else if (phone.isNotEmpty && !isGuest) {
      // Signed in: at least one guardian must be sent, or the server refuses the save
      if (_guardians.any((g) => !g.notAgreed)) saveProfileToBackend();
    }
  }

  void updateProfile({
    String? newName,
    String? newPhone,
    String? newAddress1,
    String? newAddress2,
    List<GuardianModel>? newGuardians,
  }) {
    if (newName != null && newName.isNotEmpty) name = newName;
    if (newPhone != null && newPhone.isNotEmpty) phone = newPhone;
    if (newAddress1 != null && newAddress1.isNotEmpty) address1 = newAddress1;
    if (newAddress2 != null && newAddress2.isNotEmpty) address2 = newAddress2;
    if (newGuardians != null && newGuardians.isNotEmpty) {
      _guardians.clear();
      _guardians.addAll(newGuardians);
    }
    isGuest = false;
    notifyListeners();
    _autoSyncGuardians();
  }
}
