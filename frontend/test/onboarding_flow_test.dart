import 'dart:convert';

import 'package:devi/config/features.dart';
import 'package:devi/legal/terms_content.dart';
import 'package:devi/screens/login_screen.dart';
import 'package:devi/screens/onboarding/onboarding_flow.dart';
import 'package:devi/screens/onboarding/quick_setup_screen.dart';
import 'package:devi/screens/onboarding/terms_screen.dart';
import 'package:devi/screens/sos_screen.dart';
import 'package:devi/services/app_state.dart';
import 'package:devi/services/consent_service.dart';
import 'package:devi/services/onboarding_service.dart';
import 'package:devi/widgets/devi_button.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Ticks the Terms, Privacy Policy and 18+ checkboxes on the consent screen
Future<void> tickAllConsents(WidgetTester tester) async {
  for (final key in ['consent-terms', 'consent-privacy', 'consent-age']) {
    final box = find.descendant(of: find.byKey(ValueKey(key)), matching: find.byType(Checkbox));
    // The checkboxes scroll with the notice: on a small screen they start below the fold
    await tester.ensureVisible(box);
    await tester.pump();
    await tester.tap(box);
  }
  await tester.pump();
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() {
    ConsentService.resetForTest();
    SharedPreferences.setMockInitialValues({});
    FlutterSecureStorage.setMockInitialValues({});
    // Native permission channel: answer "granted" so the terms step can continue
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('com.devi.app/sms'), (call) async => true);
  });

  testWidgets('first run (guest mode off): terms → sign in / sign up, no Guest User button', (tester) async {
    tester.view.physicalSize = const Size(1440, 3200);
    tester.view.devicePixelRatio = 2.75;
    addTearDown(tester.view.reset);

    final first = await OnboardingFlow.firstScreen(isLoggedIn: false);
    expect(first, isA<TermsScreen>());
    await tester.pumpWidget(MaterialApp(home: first));

    // Step 1: consent — three separate checkboxes (Terms, Privacy, 18+), not one bundled tap
    expect(find.byType(TermsScreen), findsOneWidget);
    expect(find.byType(Checkbox), findsNWidgets(3));
    expect(find.text('I agree to the Terms of Use'), findsOneWidget);
    expect(find.text('Read the Terms of Use'), findsOneWidget);
    expect(find.text('I agree to the Privacy Policy'), findsOneWidget);
    expect(find.text('Read the Privacy Policy'), findsOneWidget);
    expect(find.text('I confirm I am 18 years or older'), findsOneWidget);
    expect(find.text('Agree & Continue'), findsNothing);

    // The permission disclosure is its own step after the terms, not on this page
    expect(find.text('Location, calls & contacts'), findsNothing);
    expect(find.textContaining('Permissions are asked next'), findsOneWidget);
    // Honest about what DEVI is: no one watches alerts, call 112 in danger
    expect(find.text('DEVI is not an emergency service'), findsOneWidget);
    expect(find.textContaining('No one at DEVI watches SOS alerts'), findsOneWidget);
    expect(find.textContaining('call 112'), findsOneWidget);
    // Short notice only: key points here, the full texts behind the links
    expect(find.text('Key points'), findsOneWidget);
    for (final point in TermsContent.keyPoints) {
      expect(find.text(point), findsOneWidget);
    }
    expect(find.text('What we collect and why'), findsNothing);
    expect(await OnboardingService.hasAcceptedPermissionDisclosure(), isFalse);

    // All three ticked + Continue accepts, then the prominent disclosure (Google Play) opens
    await tickAllConsents(tester);
    await tester.tap(find.text('Continue'));
    await tester.pumpAndSettle();
    // No separate 112 popup: the notice is on the consent screen itself
    expect(find.text('I understand'), findsNothing);
    expect(find.text('Location, calls & contacts'), findsOneWidget);
    expect(find.textContaining('never uploaded'), findsOneWidget);
    expect(find.textContaining('Only once, no tracking'), findsOneWidget);
    // Evidence recording is off until Phase 2: no camera / microphone line
    expect(find.textContaining('Video and audio'), findsNothing);
    expect(await OnboardingService.hasAcceptedPermissionDisclosure(), isFalse);

    await tester.tap(find.descendant(of: find.byType(AlertDialog), matching: find.text('Continue')));
    await tester.pumpAndSettle();
    expect(await OnboardingService.hasAcceptedPermissionDisclosure(), isTrue);

    // Step 2: guest mode is off for new installs: sign in / sign up, no quick setup, no Instant SOS
    expect(find.byType(QuickSetupScreen), findsNothing);
    expect(find.byType(LoginScreen), findsOneWidget);
    expect(find.byType(GuestUserButton), findsNothing);
    expect(find.text('OR'), findsNothing);
    expect(find.text('Sign Up'), findsOneWidget);
    expect(AppState.instance.isGuest, isFalse);
    expect(await OnboardingService.hasAcceptedCurrentTerms(), isTrue);
    expect(await OnboardingFlow.firstScreen(isLoggedIn: false), isA<LoginScreen>());
  });

  testWidgets('quick setup screen (kept for when guest mode is on): validation → SOS as a guest', (tester) async {
    tester.view.physicalSize = const Size(1440, 3200);
    tester.view.devicePixelRatio = 2.75;
    addTearDown(tester.view.reset);
    await OnboardingService.acceptTerms();
    await tester.pumpWidget(const MaterialApp(home: QuickSetupScreen()));

    expect(find.byType(QuickSetupScreen), findsOneWidget);
    await tester.tap(find.text('Save & Continue'));
    await tester.pump();
    expect(find.text('Enter your name'), findsOneWidget);
    // One message for every country now that numbers outside India are accepted
    expect(find.text('Enter a valid mobile number'), findsOneWidget);

    // Order: your name → guardian mobile → guardian name (filled from contacts)
    final fields = find.byType(TextField);
    await tester.enterText(fields.at(0), 'Priya');
    await tester.enterText(fields.at(1), '5876543210');
    await tester.enterText(fields.at(2), 'Amma');
    await tester.tap(find.text('Save & Continue'));
    await tester.pump();
    expect(find.text('Enter a valid mobile number'), findsOneWidget);

    await tester.enterText(fields.at(1), '9876543210');
    await tester.tap(find.text('Save & Continue'));
    // The SOS screen animates forever, so pump frames instead of settling
    await tester.pump(const Duration(seconds: 1));
    await tester.pump(const Duration(seconds: 1));
    expect(find.byType(SosScreen), findsOneWidget);
    expect(AppState.instance.isGuest, isTrue);

    // Saved on the device; name and guardians only in encrypted storage, never plain SharedPreferences
    expect(await OnboardingService.hasAcceptedCurrentTerms(), isTrue);
    expect(await OnboardingService.isSetupDone(), isTrue);
    const secure = FlutterSecureStorage();
    expect(await secure.read(key: 'devi_setup_name'), 'Priya');
    final guardians = jsonDecode((await secure.read(key: 'devi_guest_guardians'))!) as List;
    expect(guardians.single, {'name': 'Amma', 'phone': '+919876543210'});
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.getString('devi_setup_name'), isNull);
    expect(prefs.getString('devi_guest_guardians'), isNull);
    expect(AppState.instance.setupGuardians.single.phone, '+919876543210');

    // An existing guest is not affected by guest mode being off: next launch goes straight to SOS
    expect(await OnboardingFlow.firstScreen(isLoggedIn: false), isA<SosScreen>());

    // After sign out the guest session is gone: sign in is shown instead
    await AppState.instance.clearSession();
    await AppState.instance.checkAutoLogin();
    expect(await OnboardingFlow.firstScreen(isLoggedIn: false), isA<LoginScreen>());

    // The consent record send started with the guest session ends (no server in tests)
    await tester.pump(const Duration(seconds: 21));
  });

  testWidgets('"Already have an account?" opens sign in without Instant SOS', (tester) async {
    await OnboardingService.acceptTerms();
    expect(await OnboardingFlow.firstScreen(isLoggedIn: false), isA<LoginScreen>());

    tester.view.physicalSize = const Size(1440, 3200);
    tester.view.devicePixelRatio = 2.75;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(const MaterialApp(home: QuickSetupScreen()));
    await tester.tap(find.text('Already have an account? Sign in'));
    await tester.pumpAndSettle();

    final login = tester.widget<LoginScreen>(find.byType(LoginScreen));
    expect(login.allowInstantSos, isFalse);
    expect(find.text('OR'), findsNothing);
    // Backing out without signing in keeps setup pending
    expect(await OnboardingService.isSetupDone(), isFalse);
  });

  testWidgets('no permission is asked before Continue on the disclosure; Continue asks them, then sign in', (tester) async {
    var permissionCalls = 0;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('com.devi.app/sms'), (call) async {
      permissionCalls++;
      return true;
    });
    tester.view.physicalSize = const Size(1440, 3200);
    tester.view.devicePixelRatio = 2.75;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(const MaterialApp(home: TermsScreen(isLoggedIn: false)));
    await tester.pumpAndSettle();
    expect(permissionCalls, 0, reason: 'no system prompt before the disclosure is accepted');
    expect(await OnboardingService.hasAcceptedPermissionDisclosure(), isFalse);

    await tickAllConsents(tester);
    await tester.tap(find.text('Continue'));
    await tester.pumpAndSettle();
    expect(permissionCalls, 0, reason: 'the disclosure is shown first, still no system prompt');

    await tester.tap(find.descendant(of: find.byType(AlertDialog), matching: find.text('Continue')));
    await tester.pumpAndSettle();
    expect(permissionCalls, greaterThan(0), reason: 'the tap that accepts the disclosure asks for the permissions');
    expect(await OnboardingService.hasAcceptedPermissionDisclosure(), isTrue);
    expect(find.byType(LoginScreen), findsOneWidget);
  });

  testWidgets('"Not now" on the disclosure asks no permission and still goes to sign in', (tester) async {
    var permissionCalls = 0;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('com.devi.app/sms'), (call) async {
      permissionCalls++;
      return true;
    });
    tester.view.physicalSize = const Size(1440, 3200);
    tester.view.devicePixelRatio = 2.75;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(const MaterialApp(home: TermsScreen(isLoggedIn: false)));
    await tickAllConsents(tester);
    await tester.tap(find.text('Continue'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Not now'));
    await tester.pumpAndSettle();

    expect(permissionCalls, 0);
    expect(await OnboardingService.hasAcceptedPermissionDisclosure(), isFalse);
    expect(await OnboardingService.hasAcceptedCurrentTerms(), isTrue);
    expect(find.byType(LoginScreen), findsOneWidget);
  });

  test('logged-in users skip quick setup; a new terms version is asked again', () async {
    expect(await OnboardingFlow.firstScreen(isLoggedIn: true), isA<TermsScreen>());

    SharedPreferences.setMockInitialValues({'devi_terms_version': 'v0-old'});
    expect(await OnboardingFlow.firstScreen(isLoggedIn: true), isA<TermsScreen>());
  });

  test('after Delete my data / Delete account, sign in / sign up is shown (guest mode off)', () async {
    SharedPreferences.setMockInitialValues({'devi_guest_id': 'GUEST_${'A' * 32}'});
    await OnboardingService.acceptTerms();
    await OnboardingService.markSetupDone();

    await AppState.instance.clearAfterAccountDeleted();

    expect(await OnboardingService.isSetupDone(), isFalse);
    expect(await OnboardingFlow.firstScreen(isLoggedIn: false), isA<LoginScreen>());
  });

  test('Delete my data / Delete account also clears consent: step 1 (consent), then sign in', () async {
    SharedPreferences.setMockInitialValues({'devi_guest_id': 'GUEST_${'A' * 32}'});
    await OnboardingService.acceptTerms();
    await OnboardingService.markSetupDone();

    await ConsentService.clearAfterDeletion();
    await AppState.instance.clearAfterAccountDeleted();

    expect(await OnboardingService.hasAcceptedCurrentTerms(), isFalse);
    expect(await ConsentService.hasPendingWithdrawal(), isFalse, reason: 'the server recorded it with the deletion');
    expect(await OnboardingFlow.firstScreen(isLoggedIn: false), isA<TermsScreen>());

    await OnboardingService.acceptTerms();
    expect(await OnboardingFlow.firstScreen(isLoggedIn: false), isA<LoginScreen>());
  });

  test('the old bundled consent (terms only) is asked again; each version and 18+ count', () async {
    // v4 users accepted with one "Agree & Continue": no privacy version, no 18+ record
    SharedPreferences.setMockInitialValues({'devi_terms_version': TermsContent.version});
    expect(await OnboardingService.hasAcceptedCurrentTerms(), isFalse);

    SharedPreferences.setMockInitialValues({
      'devi_terms_version': TermsContent.version,
      'devi_privacy_version': 'v0-old',
      'devi_age_confirmed': true,
    });
    expect(await OnboardingService.hasAcceptedCurrentTerms(), isFalse, reason: 'new privacy version');

    SharedPreferences.setMockInitialValues({
      'devi_terms_version': TermsContent.version,
      'devi_privacy_version': TermsContent.privacyVersion,
    });
    expect(await OnboardingService.hasAcceptedCurrentTerms(), isFalse, reason: '18+ not confirmed');

    await OnboardingService.acceptTerms();
    expect(await OnboardingService.hasAcceptedCurrentTerms(), isTrue);
    expect(await OnboardingFlow.firstScreen(isLoggedIn: true), isA<SosScreen>());
  });

  testWidgets('Continue stays disabled until all three are ticked; no permission is asked', (tester) async {
    var permissionCalls = 0;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('com.devi.app/sms'), (call) async {
      permissionCalls++;
      return true;
    });
    tester.view.physicalSize = const Size(1440, 3200);
    tester.view.devicePixelRatio = 2.75;
    addTearDown(tester.view.reset);

    // Each one alone, and any two, are not enough
    const partial = [
      ['consent-terms'],
      ['consent-privacy'],
      ['consent-age'],
      ['consent-terms', 'consent-privacy'],
      ['consent-terms', 'consent-age'],
      ['consent-privacy', 'consent-age'],
    ];
    for (final ticked in partial) {
      await tester.pumpWidget(const SizedBox());
      await tester.pumpWidget(const MaterialApp(home: TermsScreen(isLoggedIn: false)));
      for (final key in ticked) {
        await tester.tap(find.descendant(of: find.byKey(ValueKey(key)), matching: find.byType(Checkbox)));
      }
      await tester.pump();
      await tester.tap(find.text('Continue'));
      await tester.pumpAndSettle();
      expect(find.text('Location, calls & contacts'), findsNothing, reason: 'ticked only $ticked');
      expect(await OnboardingService.hasAcceptedCurrentTerms(), isFalse, reason: 'ticked only $ticked');
    }
    expect(permissionCalls, 0);

    // Tapping the label text ticks too; un-ticking one disables Continue again
    await tester.pumpWidget(const SizedBox());
    await tester.pumpWidget(const MaterialApp(home: TermsScreen(isLoggedIn: false)));
    for (final label in [
      'I agree to the Terms of Use',
      'I agree to the Privacy Policy',
      'I confirm I am 18 years or older',
      'I confirm I am 18 years or older', // ticked, then un-ticked
    ]) {
      await tester.tap(find.text(label));
      await tester.pump();
    }
    await tester.tap(find.text('Continue'));
    await tester.pumpAndSettle();
    expect(find.text('Location, calls & contacts'), findsNothing);

    await tester.tap(find.text('I confirm I am 18 years or older'));
    await tester.pump();
    await tester.tap(find.text('Continue'));
    await tester.pumpAndSettle();
    expect(find.text('Location, calls & contacts'), findsOneWidget);
    expect(permissionCalls, 0, reason: 'still the disclosure first');
    expect(await OnboardingService.hasAcceptedCurrentTerms(), isTrue);
  });

  test('consent record: sent for a signed-in user or a guest, never before anyone is known', () async {
    const guest = 'GUEST_0123456789ABCDEF0123456789ABCDEF';
    expect(ConsentService.subjectKey(isGuest: false, phone: '+919876543210', token: 'jwt'), 'user:+919876543210');
    expect(ConsentService.subjectKey(isGuest: true, phone: guest, token: null), 'guest:$guest');
    // First screen: no account, no guest session yet
    expect(ConsentService.subjectKey(isGuest: false, phone: '', token: null), isNull);
    expect(ConsentService.subjectKey(isGuest: false, phone: '+919876543210', token: null), isNull);
    expect(ConsentService.subjectKey(isGuest: true, phone: 'GUEST_OLD', token: null), isNull);

    // Nothing is sent before the consent screen was accepted
    await AppState.instance.clearSession();
    expect(await ConsentService.sync(), isFalse);
    // Accepted, but nobody to record it for yet: kept on the phone for later
    await OnboardingService.acceptTerms();
    expect(await ConsentService.sync(), isFalse);
    expect(await OnboardingService.termsAcceptedAt(), isNotNull);
  });

  test('withdrawing consent clears it on the phone and keeps the withdrawal until it is recorded', () async {
    const guest = 'GUEST_0123456789ABCDEF0123456789ABCDEF';
    SharedPreferences.setMockInitialValues({'devi_guest_id': guest});
    await AppState.instance.checkAutoLogin();
    expect(AppState.instance.isGuest, isTrue);
    await OnboardingService.acceptTerms();
    final firstEvent = await OnboardingService.consentEventId();
    expect(await OnboardingService.hasAcceptedCurrentTerms(), isTrue);

    // No server in tests: the send fails, so the withdrawal waits on the phone
    final recorded = await ConsentService.withdraw();
    expect(recorded, isFalse);
    expect(await ConsentService.hasPendingWithdrawal(), isTrue);
    // The consent screen is shown again before DEVI can be used
    expect(await OnboardingService.hasAcceptedCurrentTerms(), isFalse);
    expect(await OnboardingFlow.firstScreen(isLoggedIn: false), isA<TermsScreen>());

    // Agreeing again is a new event, stored as its own row next to the first acceptance
    await OnboardingService.acceptTerms();
    expect(await OnboardingService.consentEventId(), isNot(firstEvent));
    expect(await ConsentService.hasPendingWithdrawal(), isTrue, reason: 'still sent first, on the next sync');
  });

  testWidgets('the consent screen fits a small phone (360x640) without overflow', (tester) async {
    tester.view.physicalSize = const Size(1080, 1920);
    tester.view.devicePixelRatio = 3.0;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(const MaterialApp(home: TermsScreen(isLoggedIn: true)));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    expect(find.text('UPDATED TERMS'), findsOneWidget);
    await tickAllConsents(tester);
    expect(tester.takeException(), isNull);
  });

  testWidgets('first-run consent screen shows no "STEP 1 OF 2" label while guest mode is off', (tester) async {
    await tester.pumpWidget(const MaterialApp(home: TermsScreen(isLoggedIn: false)));
    await tester.pumpAndSettle();
    expect(find.text('Terms & Privacy'), findsOneWidget);
    expect(find.text('STEP 1 OF 2'), kGuestModeEnabled ? findsOneWidget : findsNothing);
    expect(find.text('UPDATED TERMS'), findsNothing);
  });

  testWidgets('the Terms and Privacy links open the public pages and do not tick the boxes', (tester) async {
    tester.view.physicalSize = const Size(1440, 3200);
    tester.view.devicePixelRatio = 2.75;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(const MaterialApp(home: TermsScreen(isLoggedIn: false)));
    await tester.tap(find.text('Read the Terms of Use'));
    await tester.tap(find.text('Read the Privacy Policy'));
    await tester.pumpAndSettle();

    final boxes = tester.widgetList<Checkbox>(find.byType(Checkbox));
    expect(boxes.every((b) => b.value == false), isTrue);
    expect(TermsContent.termsUrl, 'https://devi.macvelsoftware.com/terms/');
    expect(TermsContent.privacyUrl, 'https://devi.macvelsoftware.com/privacy/');
  });

  test('guest name and guardians saved by an older app move to encrypted storage', () async {
    final oldGuardians = jsonEncode([{'name': 'Amma', 'phone': '9876543210'}]);
    SharedPreferences.setMockInitialValues({
      'devi_guest_id': 'GUEST_0123456789ABCDEF0123456789ABCDEF',
      'devi_setup_name': 'Priya',
      'devi_guest_guardians': oldGuardians,
    });

    await AppState.instance.checkAutoLogin();

    expect(AppState.instance.setupName, 'Priya');
    expect(AppState.instance.guardians.single.phone, '+919876543210');
    const secure = FlutterSecureStorage();
    expect(await secure.read(key: 'devi_setup_name'), 'Priya');
    expect(await secure.read(key: 'devi_guest_guardians'), oldGuardians);
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.getString('devi_setup_name'), isNull, reason: 'plain copy removed');
    expect(prefs.getString('devi_guest_guardians'), isNull, reason: 'plain copy removed');
  });

  test('guest from an older version keeps Instant SOS after the update (guest mode off)', () async {
    // Older version: quick setup done, guest session saved on the phone
    SharedPreferences.setMockInitialValues({'devi_guest_id': 'GUEST_0123456789ABCDEF0123456789ABCDEF'});
    await OnboardingService.acceptTerms();
    await OnboardingService.markSetupDone();
    await AppState.instance.checkAutoLogin();
    expect(AppState.instance.isGuest, isTrue);
    expect(await OnboardingFlow.firstScreen(isLoggedIn: false), isA<SosScreen>());

    // Even a very old guest who never did quick setup is not sent to sign in
    await OnboardingService.clearSetupDone();
    expect(await OnboardingFlow.firstScreen(isLoggedIn: false), isA<SosScreen>());
  });

  test('periodic sign in reminder: due when never asked, then every 7 days', () async {
    final start = DateTime.utc(2026, 12, 17, 10);
    expect(await OnboardingService.isPeriodicSignInReminderDue(now: start), isTrue, reason: 'never asked');

    await OnboardingService.markSignInAsked(now: start);
    expect(await OnboardingService.isPeriodicSignInReminderDue(now: start), isFalse);
    expect(await OnboardingService.isPeriodicSignInReminderDue(now: start.add(const Duration(days: 6, hours: 23))), isFalse);
    expect(await OnboardingService.isPeriodicSignInReminderDue(now: start.add(const Duration(days: 7))), isTrue);

    // Shown again: the next one is 7 days after that
    await OnboardingService.markSignInAsked(now: start.add(const Duration(days: 8)));
    expect(await OnboardingService.isPeriodicSignInReminderDue(now: start.add(const Duration(days: 10))), isFalse);
    expect(await OnboardingService.isPeriodicSignInReminderDue(now: start.add(const Duration(days: 15))), isTrue);
  });

  testWidgets('a new guest from quick setup is not asked to sign in right away', (tester) async {
    tester.view.physicalSize = const Size(1440, 3200);
    tester.view.devicePixelRatio = 2.75;
    addTearDown(tester.view.reset);
    await OnboardingService.acceptTerms();
    await tester.pumpWidget(const MaterialApp(home: QuickSetupScreen()));
    final fields = find.byType(TextField);
    await tester.enterText(fields.at(0), 'Priya');
    await tester.enterText(fields.at(1), '9876543210');
    await tester.enterText(fields.at(2), 'Amma');
    await tester.tap(find.text('Save & Continue'));
    await tester.pump(const Duration(seconds: 1));
    await tester.pump(const Duration(seconds: 1));

    expect(find.byType(SosScreen), findsOneWidget);
    expect(await OnboardingService.isPeriodicSignInReminderDue(), isFalse);
    expect(find.text('Create your DEVI account'), findsNothing);
    await tester.pump(const Duration(seconds: 21));
  });

  test('sign in reminder after "Later" is asked only once', () async {
    expect(await OnboardingService.takeSignInReminder(), isFalse);
    await OnboardingService.setSignInReminder();
    expect(await OnboardingService.takeSignInReminder(), isTrue);
    expect(await OnboardingService.takeSignInReminder(), isFalse);
  });
}
