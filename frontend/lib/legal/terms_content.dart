/// Terms of Use & Privacy notice shown on first launch.
///
/// The binding texts are the legal advisor's final Terms of Service and Privacy Policy
/// (docs/Devi Safety App - Terms of Service.docx, docs/Devi Safety App - Privacy Policy 2026.docx),
/// published word for word at [termsUrl] and [privacyUrl]. When either changes in a way users must
/// re-accept, bump [version] / [privacyVersion] here AND TERMS_VERSION / PRIVACY_VERSION in
/// backend/src/config/legal.js: every user sees the consent screen again on their next launch.
class TermsContent {
  TermsContent._();

  // v3: evidence recording (camera + microphone) removed until Phase 2
  // v4: no one at DEVI watches alerts; guardians are the ones who help; call 112 in danger
  // v5: separate consent (legal review, 26 Nov 2026): Terms, Privacy Policy and 18+ are three
  //     checkboxes; the single "Agree & Continue" consent of v4 is asked again. Final text: the
  //     legal advisor's Terms of Service (effective 6 December 2026, last update 15 December 2026)
  static const String version = 'v5';

  /// Privacy Policy version, accepted with its own checkbox. Bump it when the policy at
  /// [privacyUrl] changes in a way users must re-accept (independent of the Terms [version]).
  static const String privacyVersion = 'v5';
  static const String company = 'Macvel Software Solutions Private Limited';

  static const String contactEmail = 'macvelsoftwaresolution@gmail.com';

  // Public pages on the web portal (web/public/terms, web/public/privacy, web/public/delete-account)
  static const String termsUrl = 'https://devi.macvelsoftware.com/terms/';
  static const String privacyUrl = 'https://devi.macvelsoftware.com/privacy/';
  static const String deleteAccountUrl = 'https://devi.macvelsoftware.com/delete-account/';

  /// Short notice on the consent screen, right above the checkboxes (legal review: the notice must
  /// accompany the consent). The 112 notice comes first and is highlighted.
  static const String safetyTitle = 'DEVI is not an emergency service';
  static const String safetyBody =
      'No one at DEVI watches SOS alerts. In danger, call 112 (emergency) or 181 (women\'s '
      'helpline) yourself, as well as pressing SOS.';
  static const List<String> keyPoints = [
    'Only when you press SOS, your name and your location at that moment go to your guardians '
        'by WhatsApp and an automated call.',
    'No location tracking. DEVI does not use your camera or microphone.',
    'Add only people who have agreed to be your guardians.',
    'We never sell your data. The full Terms of Use and Privacy Policy are linked below.',
  ];

  /// Short plain-words version of the terms, kept for reference (not shown in the app). The binding
  /// text is the final Terms of Service at [termsUrl]; the consent screen shows only [safetyTitle],
  /// [safetyBody] and [keyPoints].
  static const List<TermsSection> sections = [
    TermsSection(
      'What DEVI does',
      'DEVI helps you ask for help in an emergency. When you press SOS, DEVI sends a WhatsApp '
          'message with your location at that moment to the guardians you add, and calls them. '
          'Your guardians are the people who help you.',
    ),
    TermsSection(
      'DEVI is not an emergency service',
      'No one at DEVI watches SOS alerts or answers them, day or night. DEVI does not send '
          'police or an ambulance. DEVI depends on your phone, battery, GPS, mobile network, '
          'internet and WhatsApp, and an alert can be delayed or fail to reach someone.\n'
          'In danger, call 112 (emergency) or 181 (women\'s helpline) yourself, as well as '
          'pressing SOS.',
    ),
    TermsSection(
      'What we collect and why',
      '• Your name and mobile number, to identify you in an alert.\n'
          '• Your guardians\' names and mobile numbers, to alert them.\n'
          '• Your location, read once when you press SOS, so your guardians know where you '
          'were. DEVI does not track your location after that.\n'
          '• DEVI does not use your camera or microphone and does not record video or audio.',
    ),
    TermsSection(
      'Who can see your SOS data',
      'Your guardians (a WhatsApp message with a map link to your SOS location), and authorised DEVI '
          'staff when they look into a problem or a request from you. Every such access is logged. '
          'We do not sell your data. Police may receive it only when '
          'you or your guardians ask for help, or when the law requires it.',
    ),
    TermsSection(
      'Your guardians',
      'Add only people who have agreed to be your emergency contacts. They will receive '
          'WhatsApp messages from DEVI with your name and location during an SOS.',
    ),
    TermsSection(
      'False alarms',
      'A 5-second countdown lets you cancel an accidental SOS. Please do not trigger SOS '
          'for testing on real contacts without telling them first.',
    ),
    TermsSection(
      'Age',
      'DEVI is for people aged 18 or older. You confirm below that you are 18 or older.',
    ),
    TermsSection(
      'Your choices',
      'You can change or remove your guardians at any time in Settings. You can ask us to '
          'delete your account and SOS history. You can withdraw your consent at any time in '
          'Settings → Withdraw consent; SOS then stops working until you agree again. SOS '
          'features need location access to work.',
    ),
  ];
}

class TermsSection {
  final String title;
  final String body;
  const TermsSection(this.title, this.body);
}
