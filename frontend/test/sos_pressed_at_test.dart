import 'package:flutter_test/flutter_test.dart';
import 'package:devi/services/api_service.dart';

// Offline SOS test, 30 Nov 2026: the press time goes with the saved request, so a resend from an
// offline phone (sos_screen restore, sos_background) still carries it.
void main() {
  test('the SOS request carries the press time in UTC', () {
    final pressed = DateTime.utc(2026, 11, 30, 10, 28);
    final body = ApiService.sosPayload(
      userPhone: '+919876543210',
      location: 'GPS 9.45, 77.80',
      idempotencyKey: 'k1',
      pressedAt: pressed.toLocal(),
      contactsAlerted: const ['+919876543212'],
    );
    expect(body['pressed_at'], '2026-11-30T10:28:00.000Z');
  });

  test('no press time: the field is left out and the server uses its own time', () {
    final body = ApiService.sosPayload(
      userPhone: '+919876543210',
      location: 'GPS 9.45, 77.80',
      contactsAlerted: const ['+919876543212'],
    );
    expect(body.containsKey('pressed_at'), isFalse);
  });
}
