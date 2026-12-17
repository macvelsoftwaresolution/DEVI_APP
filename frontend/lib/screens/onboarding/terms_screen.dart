import 'package:flutter/material.dart';
import '../../config/features.dart';
import '../../legal/terms_content.dart';
import '../../services/consent_service.dart';
import '../../services/onboarding_service.dart';
import '../../services/permission_service.dart';
import '../../theme/app_colors.dart';
import '../../utils/link_utils.dart';
import '../../widgets/devi_button.dart';
import '../../widgets/permission_disclosure_dialog.dart';
import 'onboarding_flow.dart';

/// Consent step (legal review, 26 Nov 2026): the notice above, then three separate checkboxes:
/// Terms of Use (with its public URL), Privacy Policy (with its public URL) and 18 or older.
/// Continue works only when all three are ticked. Permissions are asked only after that.
class TermsScreen extends StatefulWidget {
  final bool isLoggedIn;
  const TermsScreen({super.key, required this.isLoggedIn});

  @override
  State<TermsScreen> createState() => _TermsScreenState();
}

class _TermsScreenState extends State<TermsScreen> {
  bool _saving = false;
  bool _termsAccepted = false;
  bool _privacyAccepted = false;
  bool _ageConfirmed = false;

  bool get _canContinue => _termsAccepted && _privacyAccepted && _ageConfirmed && !_saving;

  Future<void> _accept() async {
    // The button is disabled until all three are ticked; checked again so no path skips consent
    if (!(_termsAccepted && _privacyAccepted && _ageConfirmed)) return;
    setState(() => _saving = true);
    await OnboardingService.acceptTerms();
    // Recorded on the server now when signed in; a guest's is sent once the guest session starts
    ConsentService.sync();

    // Order: consent first (above; the 112 notice is on that screen), then the prominent
    // disclosure (Google Play User Data policy) as its own dialog, then the system prompts.
    // "Not now" asks nothing; a denied permission is asked again where it is needed (the SOS
    // screen asks for location, the contacts icon for contacts, each with its own disclosure).
    if (!mounted) return;
    final allowed = await showPermissionDisclosureDialog(context);
    if (allowed) {
      await OnboardingService.acceptPermissionDisclosure();
      try {
        await PermissionService.requestAllSafetyPermissions();
      } catch (e) {
        debugPrint('Error requesting safety permissions after terms: $e');
      }
    }

    final next = await OnboardingFlow.afterTerms(isLoggedIn: widget.isLoggedIn);
    if (!mounted) return;
    OnboardingFlow.replaceWith(context, next);
  }

  Future<void> _open(String url) async {
    if (await openInAppPage(url)) return;
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('Open $url in your browser.')));
  }

  @override
  Widget build(BuildContext context) {
    return OnboardingScaffold(
      // With guest mode off there is no step 2 (quick setup): the Sign In screen comes next,
      // so "STEP 1 OF 2" would be wrong. The label is hidden then.
      step: widget.isLoggedIn ? 'UPDATED TERMS' : (kGuestModeEnabled ? 'STEP 1 OF 2' : null),
      title: 'Terms & Privacy',
      subtitle: 'Please read how DEVI keeps you safe and what it shares in an emergency.',
      // Only Continue stays fixed; the notice and the three checkboxes scroll together
      bottom: DeviPrimaryButton(
        text: 'Continue',
        onPressed: _canContinue ? _accept : null,
      ),
      child: SingleChildScrollView(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            // Short notice (key points); the full texts are behind the links below
            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: AppColors.borderCard),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const _SafetyNotice(),
                  const SizedBox(height: 14),
                  const Text(
                    'Key points',
                    style: TextStyle(fontSize: 15, fontWeight: FontWeight.w800, color: AppColors.textDark),
                  ),
                  const SizedBox(height: 8),
                  for (var i = 0; i < TermsContent.keyPoints.length; i++)
                    _KeyPoint(icon: _keyPointIcons[i % _keyPointIcons.length], text: TermsContent.keyPoints[i]),
                  const SizedBox(height: 6),
                  Text(
                    // No date here: the effective and last-update dates are on the Terms and Privacy
                    // pages, which can be updated without an app release
                    '${TermsContent.company}'
                    '${TermsContent.contactEmail.isNotEmpty ? ' · ${TermsContent.contactEmail}' : ''}',
                    style: const TextStyle(fontSize: 12, color: AppColors.textMuted),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 12),
            _ConsentRow(
              key: const ValueKey('consent-terms'),
              value: _termsAccepted,
              label: 'I agree to the Terms of Use',
              linkText: 'Read the Terms of Use',
              onChanged: _saving ? null : (v) => setState(() => _termsAccepted = v),
              onOpenLink: () => _open(TermsContent.termsUrl),
            ),
            _ConsentRow(
              key: const ValueKey('consent-privacy'),
              value: _privacyAccepted,
              label: 'I agree to the Privacy Policy',
              linkText: 'Read the Privacy Policy',
              onChanged: _saving ? null : (v) => setState(() => _privacyAccepted = v),
              onOpenLink: () => _open(TermsContent.privacyUrl),
            ),
            _ConsentRow(
              key: const ValueKey('consent-age'),
              value: _ageConfirmed,
              label: 'I confirm I am 18 years or older',
              onChanged: _saving ? null : (v) => setState(() => _ageConfirmed = v),
            ),
            const Padding(
              padding: EdgeInsets.fromLTRB(8, 6, 8, 4),
              child: Center(
                child: Text(
                  'Tick all three to continue. Permissions are asked next, one step at a time.',
                  textAlign: TextAlign.center,
                  style: TextStyle(fontSize: 13, height: 1.4, color: AppColors.textMuted),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

// One icon per line of TermsContent.keyPoints, in the same order
const _keyPointIcons = [
  Icons.share_location_rounded,
  Icons.location_off_rounded,
  Icons.people_alt_rounded,
  Icons.lock_rounded,
];

/// The 112 notice, highlighted at the top of the consent screen
class _SafetyNotice extends StatelessWidget {
  const _SafetyNotice();

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: const Color(0xFFFFF1F2),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: const Color(0xFFFECDD3)),
      ),
      child: const Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(Icons.warning_amber_rounded, color: AppColors.emergencyRed, size: 22),
          SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  TermsContent.safetyTitle,
                  style: TextStyle(fontSize: 15, fontWeight: FontWeight.w800, color: AppColors.emergencyRed),
                ),
                SizedBox(height: 4),
                Text(
                  TermsContent.safetyBody,
                  style: TextStyle(fontSize: 13.5, height: 1.45, color: AppColors.textDark),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _KeyPoint extends StatelessWidget {
  final IconData icon;
  final String text;
  const _KeyPoint({required this.icon, required this.text});

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, size: 18, color: AppColors.primaryNavy),
          const SizedBox(width: 10),
          Expanded(
            child: Text(text, style: const TextStyle(fontSize: 13.5, height: 1.45, color: Color(0xFF374151))),
          ),
        ],
      ),
    );
  }
}

/// One consent line: a checkbox, its label (tapping it ticks the box) and, when given, a link
/// to the public page that opens in the browser without changing the checkbox.
class _ConsentRow extends StatelessWidget {
  final bool value;
  final String label;
  final String? linkText;
  final ValueChanged<bool>? onChanged;
  final VoidCallback? onOpenLink;

  const _ConsentRow({
    super.key,
    required this.value,
    required this.label,
    this.linkText,
    required this.onChanged,
    this.onOpenLink,
  });

  @override
  Widget build(BuildContext context) {
    final toggle = onChanged == null ? null : () => onChanged!(!value);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 2),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.center,
        children: [
          Checkbox(
            value: value,
            onChanged: onChanged == null ? null : (v) => onChanged!(v ?? false),
            activeColor: AppColors.primaryNavy,
            materialTapTargetSize: MaterialTapTargetSize.padded,
          ),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                InkWell(
                  onTap: toggle,
                  borderRadius: BorderRadius.circular(6),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: Text(
                      label,
                      style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: AppColors.textDark),
                    ),
                  ),
                ),
                if (linkText != null && onOpenLink != null)
                  InkWell(
                    onTap: onOpenLink,
                    borderRadius: BorderRadius.circular(6),
                    child: Padding(
                      padding: const EdgeInsets.only(bottom: 4),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Flexible(
                            child: Text(
                              linkText!,
                              style: const TextStyle(
                                fontSize: 13,
                                fontWeight: FontWeight.w600,
                                color: AppColors.emergencyRed,
                                decoration: TextDecoration.underline,
                                decorationColor: AppColors.emergencyRed,
                              ),
                            ),
                          ),
                          const SizedBox(width: 4),
                          const Icon(Icons.open_in_new_rounded, size: 14, color: AppColors.emergencyRed),
                        ],
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
