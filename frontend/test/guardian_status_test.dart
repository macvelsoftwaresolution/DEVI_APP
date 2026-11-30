import 'package:flutter_test/flutter_test.dart';
import 'package:devi/services/app_state.dart';

// Phase B Part 4: the guardian's status is shown in the app, never sent or saved.
void main() {
  test('declined and stopped guardians get no SOS; the others do', () {
    for (final s in ['declined', 'stopped']) {
      expect(GuardianModel(name: 'Selva', phone: '+919876543212', status: s).notAgreed, isTrue, reason: s);
    }
    for (final s in [null, 'accepted', 'waiting', 'not_asked', 'not_saved']) {
      expect(GuardianModel(name: 'Selva', phone: '+919876543212', status: s).notAgreed, isFalse, reason: '$s');
    }
  });

  test('the status is never sent to the server or saved on the phone', () {
    final g = GuardianModel(name: 'Selva', phone: '+919876543212', status: 'declined');
    expect(g.toMap(), {'name': 'Selva', 'phone': '+919876543212'});
    expect(GuardianModel.fromMap(g.toMap()).status, isNull);
  });
}
