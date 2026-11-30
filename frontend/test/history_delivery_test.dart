import 'package:flutter_test/flutter_test.dart';
import 'package:devi/screens/history_screen.dart';

// Phase E: each history line says plainly whether the guardian was reached.
void main() {
  String text(Map line) => historyDeliveryText(line).$1;

  test('delivered, read, sent and failed', () {
    expect(text({'whatsapp': 'delivered'}), 'WhatsApp delivered');
    expect(text({'whatsapp': 'read'}), 'WhatsApp read');
    expect(text({'whatsapp': 'accepted'}), 'WhatsApp sent');
    expect(text({'whatsapp': 'failed', 'reason': 'Number not on WhatsApp'}), 'WhatsApp failed (Number not on WhatsApp)');
    expect(text({'whatsapp': 'unknown'}), 'No delivery record');
  });

  test('held back: a guardian who had not agreed, a number abroad, a limit', () {
    expect(text({'whatsapp': 'not_sent', 'reason': 'OPTED_OUT'}), 'Not alerted: had not agreed to be your guardian');
    expect(text({'whatsapp': 'not_sent', 'reason': 'FOREIGN_NEEDS_LOGIN'}), 'Not alerted: sign in to alert numbers outside India');
    expect(text({'whatsapp': 'not_sent', 'reason': 'RECIPIENT_LIMIT'}), 'Not alerted (limit reached)');
  });

  test('press 1 on the call is shown', () {
    expect(text({'whatsapp': 'delivered', 'confirmed': true}), 'WhatsApp delivered. Confirmed on the call (pressed 1)');
  });
}
