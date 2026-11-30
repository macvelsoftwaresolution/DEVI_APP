import 'dart:io';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:package_info_plus/package_info_plus.dart';
import '../legal/terms_content.dart';
import '../services/api_service.dart';
import '../services/app_state.dart';
import '../services/consent_service.dart';
import '../theme/app_colors.dart';
import '../utils/link_utils.dart';
import '../utils/phone_utils.dart';
import '../widgets/add_guardian_dialog.dart';
import '../widgets/otp_sheet.dart';
import 'login_screen.dart';
import 'onboarding/onboarding_flow.dart';
import 'profile_screen.dart';

class SettingsScreen extends StatefulWidget {
  const SettingsScreen({super.key});

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  final AppState _appState = AppState.instance;
  // Shown at the bottom, so support can ask which build a user has. From pubspec.yaml via the build.
  String? _appVersion;

  @override
  void initState() {
    super.initState();
    _appState.addListener(_onStateChange);
    // Who accepted, who is still to answer, who declined
    _appState.refreshGuardianStatuses();
    PackageInfo.fromPlatform().then((info) {
      if (mounted) setState(() => _appVersion = 'DEVI v${info.version} (${info.buildNumber})');
    }).catchError((_) {});
  }

  @override
  void dispose() {
    _appState.removeListener(_onStateChange);
    super.dispose();
  }

  void _onStateChange() {
    if (!mounted) return;
    setState(() {});
    // A guardian the server refused (chose stop, or asked 5 times already): told once
    final error = _appState.guardianError;
    if (error != null) {
      _appState.guardianError = null;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _showSnack(error);
      });
    }
  }

  // What the guardian's status means for the user, and its colour. Null: nothing to show.
  static (String, Color)? _statusLine(GuardianModel g) {
    switch (g.status) {
      case 'accepted':
        return ('Accepted', const Color(0xFF15803D));
      case 'waiting':
        return ('Waiting for them to accept on WhatsApp', const Color(0xFFB45309));
      case 'declined':
        return ('Did not accept. Gets no SOS. Remove and choose someone else.', AppColors.emergencyRed);
      case 'stopped':
        return ('Stopped DEVI alerts. Gets no SOS. Remove and choose someone else.', AppColors.emergencyRed);
      default:
        return null;
    }
  }

  void _showAddGuardianDialog() {
    if (_appState.rawGuardians.length >= AppState.maxGuardians) {
      ScaffoldMessenger.of(context).hideCurrentSnackBar();
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          behavior: SnackBarBehavior.floating,
          content: Text('You can add up to ${AppState.maxGuardians} guardians only'),
          duration: Duration(seconds: 2),
        ),
      );
      return;
    }
    AddGuardianDialog.show(
      context,
      onGuardianAdded: (name, phone) => _appState.addGuardian(name, phone),
      currentUserPhone: _appState.phone,
      existingPhones: _appState.rawGuardians.map((g) => g.phone).toList(),
    );
  }

  void _showDeleteGuardianDialog(int index, String name) {
    // An SOS with no guardian reaches nobody: the last one stays until another is added.
    // One who declined or stopped gets no SOS anyway, so they can always be removed.
    final notAgreed = index < _appState.rawGuardians.length && _appState.rawGuardians[index].notAgreed;
    if (_appState.rawGuardians.length <= 1 && !notAgreed) {
      _showSnack('You need at least one guardian for SOS. Add another guardian first, then remove $name.');
      return;
    }
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: Colors.white,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
        title: const Text('Remove Guardian?'),
        content: Text('Are you sure you want to remove $name from your emergency contacts?'),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(),
            child: const Text('Cancel', style: TextStyle(color: AppColors.textMuted)),
          ),
          ElevatedButton(
            onPressed: () {
              _appState.removeGuardian(index);
              Navigator.of(ctx).pop();
            },
            style: ElevatedButton.styleFrom(
              backgroundColor: AppColors.emergencyRed,
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
            ),
            child: const Text('Remove', style: TextStyle(color: Colors.white)),
          ),
        ],
      ),
    );
  }

  void _onLogout() {
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: Colors.white,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
        title: const Text('Sign Out'),
        content: const Text('Are you sure you want to log out?'),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(),
            child: const Text('Cancel', style: TextStyle(color: AppColors.textMuted)),
          ),
          ElevatedButton(
            onPressed: () async {
              Navigator.of(ctx).pop();
              await AppState.instance.clearSession();
              if (!mounted) return;
              Navigator.of(context).pushAndRemoveUntil(
                MaterialPageRoute(builder: (context) => const LoginScreen()),
                (route) => false,
              );
            },
            style: ElevatedButton.styleFrom(
              backgroundColor: AppColors.emergencyRed,
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
            ),
            child: const Text('Log Out', style: TextStyle(color: Colors.white)),
          ),
        ],
      ),
    );
  }

  void _showSnack(String text) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).hideCurrentSnackBar();
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(behavior: SnackBarBehavior.floating, content: Text(text)),
    );
  }

  Future<void> _openPrivacyPolicy() async {
    if (!await openInAppPage(TermsContent.privacyUrl)) _showSnack('Open ${TermsContent.privacyUrl} in your browser.');
  }

  Future<void> _openTerms() async {
    if (!await openInAppPage(TermsContent.termsUrl)) _showSnack('Open ${TermsContent.termsUrl} in your browser.');
  }

  /// Withdraw consent (legal review, Issue 1: in-app withdrawal). Recorded in the server's consent
  /// log; on this phone the consent screen is shown again before DEVI can be used. Data is not
  /// deleted by this: that is Delete account.
  Future<void> _onWithdrawConsent() async {
    if (_appState.isEmergencyActive) {
      _showSnack('Your SOS is still active. Mark yourself safe first, then withdraw consent.');
      return;
    }
    final isGuest = _appState.isGuest;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: Colors.white,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
        title: const Text('Withdraw consent?'),
        content: Text(
          'DEVI needs your consent to the Terms of Use and Privacy Policy to send an SOS. '
          'If you withdraw it, SOS will not work on this phone until you agree again.\n\n'
          'Your withdrawal is recorded. ${isGuest ? 'Your guest data is' : 'Your account, guardians and SOS history are'} '
          'not deleted by this. ${isGuest ? 'To delete it, use Delete my data.' : 'To delete them, use Delete account.'}',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Cancel', style: TextStyle(color: AppColors.textMuted)),
          ),
          ElevatedButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            style: ElevatedButton.styleFrom(
              backgroundColor: AppColors.emergencyRed,
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
            ),
            child: const Text('Withdraw', style: TextStyle(color: Colors.white)),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;

    final recorded = await ConsentService.withdraw();
    if (!mounted) return;
    final next = await OnboardingFlow.firstScreen(isLoggedIn: !_appState.isGuest && _appState.phone.isNotEmpty);
    if (!mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    OnboardingFlow.replaceWith(context, next);
    messenger.showSnackBar(
      SnackBar(
        behavior: SnackBarBehavior.floating,
        content: Text(recorded
            ? 'Consent withdrawn. Agree again to use DEVI.'
            : 'Consent withdrawn on this phone. It will be recorded when you are back online.'),
      ),
    );
  }

  /// A guest deletes their own data (Phase D): confirm, then the server deletes their guardians,
  /// SOS history and evidence. No code: the guest ID on this phone is the proof. Then DEVI starts
  /// fresh, as on a new install.
  Future<void> _onDeleteGuestData() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: Colors.white,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
        title: const Text('Delete my data?'),
        content: const Text(
          'This permanently deletes your guardians and your SOS history, on this phone and on '
          'our server. It cannot be undone.\n\n'
          'Your guardians will stop getting your SOS until you set DEVI up again.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Cancel', style: TextStyle(color: AppColors.textMuted)),
          ),
          ElevatedButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            style: ElevatedButton.styleFrom(
              backgroundColor: AppColors.emergencyRed,
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
            ),
            child: const Text('Delete', style: TextStyle(color: Colors.white)),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;

    final error = await ApiService.instance.deleteGuestData(_appState.phone);
    if (!mounted) return;
    if (error != null) {
      _showSnack(error);
      return;
    }

    await AppState.instance.clearAfterAccountDeleted();
    final next = await OnboardingFlow.firstScreen(isLoggedIn: false);
    if (!mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    OnboardingFlow.replaceWith(context, next);
    messenger.showSnackBar(
      const SnackBar(
        behavior: SnackBarBehavior.floating,
        content: Text('Your guest data has been deleted.'),
      ),
    );
  }

  /// Play Store account deletion: confirm, WhatsApp code, then the server deletes the account,
  /// guardians and SOS history. The same flow is on the web at TermsContent.deleteAccountUrl.
  Future<void> _onDeleteAccount() async {
    final phone = _appState.phone;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: Colors.white,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
        title: const Text('Delete account?'),
        content: const Text(
          'This permanently deletes your profile, your guardians and your SOS history. '
          'It cannot be undone.\n\n'
          'We will send a code to your number on WhatsApp to confirm it is you.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Cancel', style: TextStyle(color: AppColors.textMuted)),
          ),
          ElevatedButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            style: ElevatedButton.styleFrom(
              backgroundColor: AppColors.emergencyRed,
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
            ),
            child: const Text('Send code', style: TextStyle(color: Colors.white)),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;

    final sent = await ApiService.instance.sendOtp(phone, 'login');
    if (!mounted) return;
    if (sent['success'] != true) {
      _showSnack(sent['message']?.toString() ?? 'Could not send the code. Please try again.');
      return;
    }

    final deleted = await showOtpSheet(
      context,
      phone: phone,
      onVerify: (code) => ApiService.instance.deleteAccount(phone, code),
      onResend: () async {
        final again = await ApiService.instance.sendOtp(phone, 'login');
        return again['success'] == true ? null : again['message']?.toString();
      },
    );
    if (deleted != true || !mounted) return;

    await AppState.instance.clearAfterAccountDeleted();
    if (!mounted) return;
    Navigator.of(context).pushAndRemoveUntil(
      MaterialPageRoute(builder: (context) => const LoginScreen()),
      (route) => false,
    );
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(
        behavior: SnackBarBehavior.floating,
        content: Text('Your DEVI account and its data have been deleted.'),
      ),
    );
  }

  Widget _buildPrivacyTile({
    required IconData icon,
    required String title,
    required String subtitle,
    required VoidCallback onTap,
    Color color = AppColors.primaryNavy,
  }) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 10.0),
      child: Material(
        color: Colors.white,
        borderRadius: BorderRadius.circular(18),
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(18),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
            child: Row(
              children: [
                Icon(icon, color: color, size: 22),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(title, style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w700, color: color)),
                      const SizedBox(height: 2),
                      Text(subtitle, style: const TextStyle(fontSize: 12, color: AppColors.textMuted)),
                    ],
                  ),
                ),
                const Icon(Icons.chevron_right_rounded, color: AppColors.textMuted),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildAvatarImage() {
    final photo = _appState.profilePhotoPath;
    final isGuest = _appState.isGuest;
    if (photo != null && photo.isNotEmpty && !isGuest) {
      if (photo.startsWith('assets/')) {
        return Image.asset(photo, fit: BoxFit.cover, errorBuilder: (context, error, stackTrace) => _buildAvatarFallback());
      } else if (kIsWeb) {
        return Image.network(photo, fit: BoxFit.cover, errorBuilder: (context, error, stackTrace) => _buildAvatarFallback());
      } else {
        final file = File(photo);
        if (file.existsSync()) {
          return Image.file(file, fit: BoxFit.cover, errorBuilder: (context, error, stackTrace) => _buildAvatarFallback());
        }
      }
    }
    return _buildAvatarFallback();
  }

  Widget _buildAvatarFallback() {
    final isGuest = _appState.isGuest;
    return Center(
      child: Text(
        isGuest ? 'G' : (_appState.name.isNotEmpty ? _appState.name[0].toUpperCase() : 'S'),
        style: const TextStyle(
          fontSize: 22,
          fontWeight: FontWeight.w800,
          color: Color(0xFFDB2777),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final guardians = _appState.guardians;
    final isGuest = _appState.isGuest;

    final mediaQuery = MediaQuery.of(context);
    final isSmallScreen = mediaQuery.size.width < 360;
    final horizontalPad = isSmallScreen ? 12.0 : 18.0;

    return Scaffold(
      backgroundColor: const Color(0xFFF9FAFC),
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        leading: IconButton(
          icon: const Icon(Icons.arrow_back, color: AppColors.primaryNavy, size: 22),
          onPressed: () => Navigator.of(context).pop(),
        ),
        title: const Text(
          'Settings',
          style: TextStyle(
            fontSize: 18,
            fontWeight: FontWeight.w800,
            color: AppColors.primaryNavy,
            letterSpacing: -0.3,
          ),
        ),
        centerTitle: false,
        actions: [
          if (isGuest)
            Padding(
              padding: const EdgeInsets.only(right: 8.0),
              child: TextButton.icon(
                // Sign in hides its Instant SOS button: they are already a guest
                onPressed: () => Navigator.of(context).push(
                  MaterialPageRoute(builder: (context) => const LoginScreen(allowInstantSos: false)),
                ),
                icon: const Icon(Icons.login_rounded, size: 18, color: Color(0xFF0D9488)),
                label: const Text(
                  'Sign In',
                  style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700, color: Color(0xFF0D9488)),
                ),
              ),
            ),
          if (!isGuest)
            Padding(
              padding: const EdgeInsets.only(right: 16.0),
              child: InkWell(
                onTap: _onLogout,
                borderRadius: BorderRadius.circular(12),
                child: Container(
                  width: 38,
                  height: 38,
                  decoration: BoxDecoration(
                    color: const Color(0xFFFEE2E2),
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: const Icon(
                    Icons.logout_rounded,
                    color: Color(0xFFEF4444),
                    size: 20,
                  ),
                ),
              ),
            ),
        ],
      ),
      body: SafeArea(
        child: Align(
          alignment: Alignment.topCenter,
          child: SingleChildScrollView(
            padding: EdgeInsets.symmetric(horizontal: horizontalPad, vertical: 16.0),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 440),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                // Profile Card (Matches Image 1)
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(16.0),
                  decoration: BoxDecoration(
                    color: Colors.white,
                    borderRadius: BorderRadius.circular(22),
                    boxShadow: [
                      BoxShadow(
                        color: Colors.black.withValues(alpha: 0.04),
                        blurRadius: 14,
                        offset: const Offset(0, 4),
                      ),
                    ],
                  ),
                  child: LayoutBuilder(
                    builder: (context, cardConstraints) {
                      final isNarrow = cardConstraints.maxWidth < 340;

                      final avatarWidget = Stack(
                        clipBehavior: Clip.none,
                        children: [
                          Container(
                            width: 50,
                            height: 50,
                            decoration: const BoxDecoration(
                              color: Color(0xFFFCE7F3),
                              shape: BoxShape.circle,
                            ),
                            child: ClipOval(
                              child: _buildAvatarImage(),
                            ),
                          ),
                          Positioned(
                            bottom: -2,
                            right: -2,
                            child: Container(
                              width: 18,
                              height: 18,
                              decoration: BoxDecoration(
                                color: isGuest ? Colors.grey : const Color(0xFF0D9488),
                                shape: BoxShape.circle,
                                border: Border.all(color: Colors.white, width: 2),
                              ),
                              child: const Icon(
                                Icons.check,
                                color: Colors.white,
                                size: 10,
                              ),
                            ),
                          ),
                        ],
                      );

                      final infoWidget = Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            isGuest ? 'Instant SOS User' : _appState.name,
                            style: const TextStyle(
                              fontSize: 16,
                              fontWeight: FontWeight.w800,
                              color: AppColors.primaryNavy,
                              letterSpacing: -0.2,
                            ),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                          const SizedBox(height: 3),
                          Text(
                            isGuest ? 'Direct Emergency Mode • Instant SOS' : '${PhoneUtils.display(_appState.phone)} • Registered',
                            style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w600,
                              color: isGuest ? const Color(0xFFE53E5B) : AppColors.textMuted,
                            ),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ],
                      );

                      final buttonWidget = InkWell(
                        onTap: () async {
                          await Navigator.of(context).push(
                            MaterialPageRoute(
                              builder: (context) => ProfileScreen(isEditing: !isGuest),
                            ),
                          );
                          if (mounted) setState(() {});
                        },
                        borderRadius: BorderRadius.circular(18),
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 7),
                          decoration: BoxDecoration(
                            color: isGuest
                                ? const Color(0xFF0D9488)
                                : const Color(0xFFFFF1F2),
                            borderRadius: BorderRadius.circular(18),
                            border: Border.all(
                              color: isGuest ? const Color(0xFF0D9488) : const Color(0xFFFECDD3),
                              width: 1,
                            ),
                            boxShadow: isGuest
                                ? [
                                    BoxShadow(
                                      color: const Color(0xFF0D9488).withValues(alpha: 0.25),
                                      blurRadius: 6,
                                      offset: const Offset(0, 2),
                                    ),
                                  ]
                                : null,
                          ),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Icon(
                                isGuest ? Icons.person_add_rounded : Icons.edit_outlined,
                                size: 14,
                                color: isGuest ? Colors.white : const Color(0xFFE11D48),
                              ),
                              const SizedBox(width: 5),
                              Text(
                                isGuest ? 'Sign Up' : 'Edit',
                                style: TextStyle(
                                  fontSize: 12.5,
                                  fontWeight: FontWeight.w700,
                                  color: isGuest ? Colors.white : const Color(0xFFE11D48),
                                ),
                              ),
                            ],
                          ),
                        ),
                      );

                      if (isNarrow) {
                        return Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                avatarWidget,
                                const SizedBox(width: 12),
                                Expanded(child: infoWidget),
                              ],
                            ),
                            const SizedBox(height: 10),
                            Align(
                              alignment: Alignment.centerRight,
                              child: buttonWidget,
                            ),
                          ],
                        );
                      }

                      return Row(
                        children: [
                          avatarWidget,
                          const SizedBox(width: 14),
                          Expanded(child: infoWidget),
                          const SizedBox(width: 8),
                          buttonWidget,
                        ],
                      );
                    },
                  ),
                ),

                // Guests see their quick-setup guardian and its status too (read-only: sign in to change)
                if (!isGuest || guardians.isNotEmpty) ...[
                  const SizedBox(height: 24),

                  // Registered User Section Header: "MY GUARDIANS" & "+ Add Guardian" Button
                  Wrap(
                    alignment: WrapAlignment.spaceBetween,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      const Text(
                        'MY GUARDIANS',
                        style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w800,
                          color: AppColors.textMuted,
                          letterSpacing: 0.6,
                        ),
                      ),

                      // + Add Guardian Button (Pill shaped with crimson bg). Guests sign in first.
                      if (!isGuest) InkWell(
                        onTap: _showAddGuardianDialog,
                        borderRadius: BorderRadius.circular(20),
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 7),
                          decoration: BoxDecoration(
                            color: const Color(0xFF9F1239),
                            borderRadius: BorderRadius.circular(20),
                            boxShadow: [
                              BoxShadow(
                                color: const Color(0xFF9F1239).withValues(alpha: 0.25),
                                blurRadius: 8,
                                offset: const Offset(0, 2),
                              ),
                            ],
                          ),
                          child: const Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Icon(
                                Icons.group_add_outlined,
                                size: 14,
                                color: Colors.white,
                              ),
                              SizedBox(width: 5),
                              Text(
                                '+ Add Guardian',
                                style: TextStyle(
                                  fontSize: 11.5,
                                  fontWeight: FontWeight.w700,
                                  color: Colors.white,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ],
                  ),

                  if (isGuest) ...[
                    const SizedBox(height: 6),
                    const Text(
                      'Sign in to add or change guardians.',
                      style: TextStyle(fontSize: 12, color: AppColors.textMuted),
                    ),
                  ],

                  const SizedBox(height: 14),

                  // Everyone who can still get an SOS declined or stopped: say so plainly
                  if (guardians.isNotEmpty && guardians.every((g) => g.notAgreed))
                    Container(
                      width: double.infinity,
                      margin: const EdgeInsets.only(bottom: 12),
                      padding: const EdgeInsets.all(14),
                      decoration: BoxDecoration(
                        color: const Color(0xFFFEF2F2),
                        borderRadius: BorderRadius.circular(16),
                        border: Border.all(color: const Color(0xFFFCA5A5)),
                      ),
                      child: Text(
                        'None of your guardians will get your SOS. Add someone who agrees to be your guardian'
                        '${isGuest ? ' (sign in first)' : ''}.',
                        style: const TextStyle(fontSize: 13, height: 1.35, fontWeight: FontWeight.w700, color: Color(0xFF7F1D1D)),
                      ),
                    ),

                  // Guardians List for Registered Users
                  if (guardians.isEmpty)
                    Container(
                      width: double.infinity,
                      padding: const EdgeInsets.all(24),
                      decoration: BoxDecoration(
                        color: Colors.white,
                        borderRadius: BorderRadius.circular(20),
                      ),
                      child: Column(
                        children: [
                          const Icon(Icons.shield_outlined, size: 36, color: AppColors.textMuted),
                          const SizedBox(height: 8),
                          const Text(
                            'No Guardians Added Yet',
                            style: TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w700,
                              color: AppColors.primaryNavy,
                            ),
                          ),
                          const SizedBox(height: 4),
                          const Text(
                            'Add emergency contacts to receive instant WhatsApp & GPS alerts.',
                            textAlign: TextAlign.center,
                            style: TextStyle(fontSize: 12, color: AppColors.textMuted),
                          ),
                        ],
                      ),
                    )
                  else
                    ...List.generate(guardians.length, (index) {
                      final guardian = guardians[index];
                      final initial = guardian.name.isNotEmpty ? guardian.name[0].toUpperCase() : 'G';
                      // Alternate pastel colors for avatars
                      final avatarBg = index % 2 == 0
                          ? const Color(0xFFFCE7F3)
                          : const Color(0xFFE0E7FF);
                      final avatarTextColor = index % 2 == 0
                          ? const Color(0xFFDB2777)
                          : const Color(0xFF4338CA);

                      return Padding(
                        padding: const EdgeInsets.only(bottom: 12.0),
                        child: Container(
                          width: double.infinity,
                          padding: const EdgeInsets.symmetric(horizontal: 16.0, vertical: 14.0),
                          decoration: BoxDecoration(
                            color: Colors.white,
                            borderRadius: BorderRadius.circular(20),
                            boxShadow: [
                              BoxShadow(
                                color: Colors.black.withValues(alpha: 0.03),
                                blurRadius: 10,
                                offset: const Offset(0, 3),
                              ),
                            ],
                          ),
                          child: Row(
                            children: [
                              // Circular Initial Avatar
                              Container(
                                width: 44,
                                height: 44,
                                decoration: BoxDecoration(
                                  color: avatarBg,
                                  shape: BoxShape.circle,
                                ),
                                child: Center(
                                  child: Text(
                                    initial,
                                    style: TextStyle(
                                      fontSize: 17,
                                      fontWeight: FontWeight.w800,
                                      color: avatarTextColor,
                                    ),
                                  ),
                                ),
                              ),

                              const SizedBox(width: 14),

                              // Name & Phone
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      guardian.name,
                                      style: const TextStyle(
                                        fontSize: 15,
                                        fontWeight: FontWeight.w700,
                                        color: AppColors.primaryNavy,
                                      ),
                                    ),
                                    const SizedBox(height: 2),
                                    Text(
                                      PhoneUtils.display(guardian.phone),
                                      style: const TextStyle(
                                        fontSize: 12.5,
                                        fontWeight: FontWeight.w500,
                                        color: AppColors.textMuted,
                                      ),
                                    ),
                                    if (_statusLine(guardian) case (final text, final color)) ...[
                                      const SizedBox(height: 4),
                                      Text(
                                        text,
                                        style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: color),
                                      ),
                                    ],
                                  ],
                                ),
                              ),

                              // Trash / Delete button (signed-in users only)
                              if (!isGuest) IconButton(
                                icon: const Icon(
                                  Icons.delete_outline_rounded,
                                  color: AppColors.textMuted,
                                  size: 20,
                                ),
                                onPressed: () => _showDeleteGuardianDialog(index, guardian.name),
                              ),
                            ],
                          ),
                        ),
                      );
                    }),
                ],

                const SizedBox(height: 24),
                const Text(
                  'PRIVACY & ACCOUNT',
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w800,
                    color: AppColors.textMuted,
                    letterSpacing: 0.6,
                  ),
                ),
                const SizedBox(height: 12),
                _buildPrivacyTile(
                  icon: Icons.description_outlined,
                  title: 'Terms of use',
                  subtitle: 'What DEVI does and does not do',
                  onTap: _openTerms,
                ),
                _buildPrivacyTile(
                  icon: Icons.privacy_tip_outlined,
                  title: 'Privacy policy',
                  subtitle: 'What DEVI collects and who sees it',
                  onTap: _openPrivacyPolicy,
                ),
                _buildPrivacyTile(
                  icon: Icons.undo_rounded,
                  title: 'Withdraw consent',
                  subtitle: 'Stop agreeing to the Terms and Privacy Policy',
                  onTap: _onWithdrawConsent,
                ),
                if (!isGuest)
                  _buildPrivacyTile(
                    icon: Icons.delete_forever_outlined,
                    title: 'Delete account',
                    subtitle: 'Delete your profile, guardians and SOS history',
                    color: AppColors.emergencyRed,
                    onTap: _onDeleteAccount,
                  ),
                if (isGuest)
                  _buildPrivacyTile(
                    icon: Icons.delete_forever_outlined,
                    title: 'Delete my data',
                    subtitle: 'Delete your guardians and SOS history',
                    color: AppColors.emergencyRed,
                    onTap: _onDeleteGuestData,
                  ),

                if (_appVersion != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 24),
                    child: Center(
                      child: Text(
                        _appVersion!,
                        style: TextStyle(fontSize: 12, color: AppColors.textMuted),
                      ),
                    ),
                  ),

                const SizedBox(height: 20),
              ],
            ),
          ),
        ),
      ),
    ),
  );
}
}
