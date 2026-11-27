import 'package:url_launcher/url_launcher.dart';

/// Opens a DEVI page (Terms of Use, Privacy Policy) inside the app: an in-app browser view
/// (Android Custom Tab, iOS Safari view) with a close button back to DEVI. When the phone has no
/// in-app browser, the normal browser opens instead. On the web it is a new tab.
/// Returns false only when nothing could open the page.
Future<bool> openInAppPage(String url) async {
  final uri = Uri.parse(url);
  try {
    if (await launchUrl(uri, mode: LaunchMode.inAppBrowserView)) return true;
  } catch (_) {}
  try {
    return await launchUrl(uri, mode: LaunchMode.externalApplication);
  } catch (_) {
    return false;
  }
}
