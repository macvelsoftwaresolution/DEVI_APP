import 'dart:async';
import 'package:flutter/material.dart';
import '../services/api_service.dart';
import '../services/app_state.dart';
import '../theme/app_colors.dart';

class HistoryScreen extends StatefulWidget {
  const HistoryScreen({super.key});

  @override
  State<HistoryScreen> createState() => _HistoryScreenState();
}

class _HistoryScreenState extends State<HistoryScreen> {
  List<Map<String, dynamic>> _alerts = [];
  bool _isLoading = true;
  Timer? _pollTimer;

  @override
  void initState() {
    super.initState();
    _fetchHistory();
    // Auto-refresh every 4 seconds if there is an active/unresolved alert
    _pollTimer = Timer.periodic(const Duration(seconds: 4), (_) {
      if (mounted && _alerts.any((a) => (a['status'] ?? '').toString().toUpperCase() != 'RESOLVED')) {
        _fetchHistory(isSilent: true);
      }
    });
  }

  @override
  void dispose() {
    _pollTimer?.cancel();
    super.dispose();
  }

  Future<void> _fetchHistory({bool isSilent = false}) async {
    if (!isSilent) setState(() => _isLoading = true);
    final state = AppState.instance;
    final results = state.isGuest
        ? await ApiService.instance.getGuestHistory(await state.guestAlertTokens())
        : await ApiService.instance.getHistory(state.phone);

    if (mounted) {
      setState(() {
        _alerts = results;
        if (!isSilent) _isLoading = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final isSmallScreen = MediaQuery.of(context).size.width < 360;
    final horizontalPad = isSmallScreen ? 12.0 : 18.0;

    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        automaticallyImplyLeading: false,
        title: Row(
          children: [
            Container(
              width: 32,
              height: 32,
              decoration: const BoxDecoration(
                color: AppColors.guestShieldBg,
                shape: BoxShape.circle,
              ),
              child: const Center(
                child: Icon(
                  Icons.shield_outlined,
                  color: AppColors.guestShieldRed,
                  size: 18,
                ),
              ),
            ),
            const SizedBox(width: 10),
            const Text(
              'History',
              style: TextStyle(
                fontSize: 18,
                fontWeight: FontWeight.w700,
                color: AppColors.primaryNavy,
              ),
            ),
          ],
        ),
        actions: [
          IconButton(
            icon: const Icon(Icons.refresh, color: AppColors.primaryNavy, size: 20),
            onPressed: _fetchHistory,
            tooltip: 'Refresh',
          ),
          IconButton(
            icon: const Icon(Icons.arrow_back, color: AppColors.primaryNavy),
            onPressed: () => Navigator.of(context).pop(),
          ),
          const SizedBox(width: 8),
        ],
      ),
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 420),
            child: _isLoading
                ? const Center(
                    child: CircularProgressIndicator(
                      valueColor: AlwaysStoppedAnimation<Color>(AppColors.primaryNavy),
                    ),
                  )
                : RefreshIndicator(
                    onRefresh: _fetchHistory,
                    color: AppColors.primaryNavy,
                    child: _alerts.isEmpty
                        ? ListView(
                            children: const [
                              SizedBox(height: 120),
                              Center(
                                child: Column(
                                  children: [
                                    Icon(
                                      Icons.history_outlined,
                                      size: 56,
                                      color: AppColors.textLight,
                                    ),
                                    SizedBox(height: 12),
                                    Text(
                                      'No emergency alerts recorded yet',
                                      style: TextStyle(
                                        fontSize: 15,
                                        fontWeight: FontWeight.w600,
                                        color: AppColors.textMuted,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ],
                          )
                        : ListView.separated(
                            padding: EdgeInsets.symmetric(horizontal: horizontalPad, vertical: 12.0),
                            itemCount: _alerts.length,
                            separatorBuilder: (context, index) => const SizedBox(height: 12),
                            itemBuilder: (context, index) {
                              final item = _alerts[index];
                              final timeStr = _formatLocalDisplayTime(item['timestamp'], item['displayTime']);

                              // Status determination:
                              // 1. RESOLVED
                              // 2. ACTIVE (Triggered, admin monitoring)
                              final rawStatus = (item['status'] ?? 'ACTIVE').toString().toUpperCase();
                              final isResolved = rawStatus == 'RESOLVED';

                              // Badge configuration
                              final Color badgeBg;
                              final Color badgeText;
                              final IconData statusIcon;

                              if (isResolved) {
                                badgeBg = const Color(0xFFDCFCE7);
                                badgeText = const Color(0xFF15803D);
                                statusIcon = Icons.check_circle_rounded;
                              } else {
                                badgeBg = const Color(0xFFE0F2FE);
                                badgeText = const Color(0xFF0369A1);
                                statusIcon = Icons.crisis_alert_rounded;
                              }

                              return Container(
                                width: double.infinity,
                                decoration: BoxDecoration(
                                  color: Colors.white,
                                  borderRadius: BorderRadius.circular(16),
                                  border: Border.all(
                                    color: isResolved
                                        ? const Color(0xFFE2E8F0)
                                        : AppColors.emergencyRed.withValues(alpha: 0.3),
                                    width: 1.2,
                                  ),
                                  boxShadow: [
                                    BoxShadow(
                                      color: Colors.black.withValues(alpha: 0.02),
                                      blurRadius: 8,
                                      offset: const Offset(0, 2),
                                    ),
                                  ],
                                ),
                                child: Padding(
                                  padding: const EdgeInsets.symmetric(horizontal: 14.0, vertical: 12.0),
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      // Header Row: Icon + Date
                                      Row(
                                        children: [
                                          Container(
                                            width: 32,
                                            height: 32,
                                            decoration: BoxDecoration(
                                              color: badgeBg,
                                              shape: BoxShape.circle,
                                            ),
                                            child: Icon(statusIcon, size: 16, color: badgeText),
                                          ),
                                          const SizedBox(width: 10),
                                          Expanded(
                                            child: Text(
                                              timeStr,
                                              style: const TextStyle(
                                                fontSize: 13.5,
                                                fontWeight: FontWeight.w700,
                                                color: AppColors.primaryNavy,
                                                letterSpacing: -0.2,
                                              ),
                                              overflow: TextOverflow.ellipsis,
                                            ),
                                          ),
                                        ],
                                      ),

                                      const SizedBox(height: 10),

                                      // SOS Triggered Section with Time
                                      Container(
                                        width: double.infinity,
                                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                                        decoration: BoxDecoration(
                                          color: const Color(0xFFF8FAFC),
                                          borderRadius: BorderRadius.circular(12),
                                          border: Border.all(color: const Color(0xFFE2E8F0)),
                                        ),
                                        child: Row(
                                          children: [
                                            Container(
                                              width: 22,
                                              height: 22,
                                              decoration: BoxDecoration(
                                                color: const Color(0xFFEF4444).withValues(alpha: 0.12),
                                                shape: BoxShape.circle,
                                                border: Border.all(
                                                  color: const Color(0xFFEF4444),
                                                  width: 1.2,
                                                ),
                                              ),
                                              child: const Icon(Icons.notifications_active_rounded, size: 12, color: Color(0xFFEF4444)),
                                            ),
                                            const SizedBox(width: 10),
                                            const Expanded(
                                              child: Text(
                                                'SOS Triggered',
                                                style: TextStyle(
                                                  fontSize: 12,
                                                  fontWeight: FontWeight.w700,
                                                  color: AppColors.primaryNavy,
                                                ),
                                              ),
                                            ),
                                            Text(
                                              _formatLocalTimeOnly(item['timestamp'], item['displayTime'] ?? 'Initiated'),
                                              style: const TextStyle(
                                                fontSize: 11,
                                                fontWeight: FontWeight.w600,
                                                color: Color(0xFFEF4444),
                                              ),
                                            ),
                                          ],
                                        ),
                                      ),
                                      ..._buildDelivery(item['delivery']),
                                    ],
                                  ),
                                ),
                              );
                            },
                          ),
                  ),
          ),
        ),
      ),
    );
  }



  // --- Who this SOS reached (server: delivery, one line per guardian; last 4 digits only) ---
  List<Widget> _buildDelivery(dynamic delivery) {
    if (delivery is! List || delivery.isEmpty) return const [];
    final guardians = AppState.instance.guardians;
    return [
      const SizedBox(height: 10),
      const Text(
        'WHO WAS ALERTED',
        style: TextStyle(fontSize: 10.5, fontWeight: FontWeight.w800, color: AppColors.textMuted, letterSpacing: 0.5),
      ),
      const SizedBox(height: 6),
      for (final line in delivery.whereType<Map>()) _deliveryLine(line, guardians),
    ];
  }

  Widget _deliveryLine(Map line, List<GuardianModel> guardians) {
    final end = (line['phoneEnd'] ?? '').toString();
    final match = end.isEmpty ? null : guardians.where((g) => g.phone.endsWith(end)).firstOrNull;
    final who = match != null && match.name.trim().isNotEmpty ? match.name.trim() : 'Number ending $end';
    final (text, color) = deliveryText(line);
    return Padding(
      padding: const EdgeInsets.only(bottom: 4),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(Icons.circle, size: 8, color: color),
          const SizedBox(width: 8),
          Expanded(
            child: Text.rich(
              TextSpan(children: [
                TextSpan(text: '$who: ', style: const TextStyle(fontWeight: FontWeight.w700, color: AppColors.primaryNavy)),
                TextSpan(text: text, style: TextStyle(color: color)),
              ]),
              style: const TextStyle(fontSize: 12, height: 1.3),
            ),
          ),
        ],
      ),
    );
  }

  /// What one delivery line means, in words, and its colour
  static (String, Color) deliveryText(Map line) {
    const green = Color(0xFF15803D);
    const amber = Color(0xFFB45309);
    const red = Color(0xFFB91C1C);
    const grey = AppColors.textMuted;
    final confirmed = line['confirmed'] == true;
    final reason = line['reason']?.toString();
    final String wa;
    final Color color;
    switch (line['whatsapp']) {
      case 'read':
        (wa, color) = ('WhatsApp read', green);
      case 'delivered':
        (wa, color) = ('WhatsApp delivered', green);
      case 'sent':
      case 'accepted':
        (wa, color) = ('WhatsApp sent', amber);
      case 'failed':
        (wa, color) = ('WhatsApp failed${reason != null ? ' ($reason)' : ''}', red);
      case 'not_sent':
        (wa, color) = (
          switch (reason) {
            'OPTED_OUT' => 'Not alerted: had not agreed to be your guardian',
            'FOREIGN_NEEDS_LOGIN' => 'Not alerted: sign in to alert numbers outside India',
            _ => 'Not alerted (limit reached)',
          },
          red,
        );
      default:
        (wa, color) = ('No delivery record', grey);
    }
    if (confirmed) return ('$wa. Confirmed on the call (pressed 1)', green);
    return (wa, color);
  }

  String _formatLocalDisplayTime(dynamic rawIso, dynamic fallback) {
    if (rawIso != null) {
      try {
        final str = rawIso.toString();
        if (str.contains('T') || str.endsWith('Z')) {
          final dt = DateTime.parse(str).toLocal();
          final hour = dt.hour % 12 == 0 ? 12 : dt.hour % 12;
          final minute = dt.minute.toString().padLeft(2, '0');
          final ampm = dt.hour >= 12 ? 'PM' : 'AM';
          const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
          final day = dt.day.toString().padLeft(2, '0');
          final month = months[dt.month - 1];
          final year = dt.year;
          return '$day $month $year, $hour:$minute $ampm';
        }
      } catch (_) {}
    }
    return fallback?.toString() ?? 'Recent';
  }

  String _formatLocalTimeOnly(dynamic rawIso, dynamic fallback) {
    if (rawIso != null) {
      try {
        final str = rawIso.toString();
        if (str.contains('T') || str.endsWith('Z')) {
          final dt = DateTime.parse(str).toLocal();
          final hour = dt.hour % 12 == 0 ? 12 : dt.hour % 12;
          final minute = dt.minute.toString().padLeft(2, '0');
          final ampm = dt.hour >= 12 ? 'PM' : 'AM';
          return '$hour:$minute $ampm';
        }
      } catch (_) {}
    }
    return fallback?.toString() ?? '';
  }
}

/// What one delivery line of the history means, in words, and its colour (for tests too)
(String, Color) historyDeliveryText(Map line) => _HistoryScreenState.deliveryText(line);
