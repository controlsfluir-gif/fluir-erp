import test from 'node:test';
import assert from 'node:assert/strict';
import { r2, documentTotals, setOff, validGstin, gstinCheckDigit } from '../server/gst.js';

test('rounds half a paisa up, both signs', () => { assert.equal(r2(1.005), 1.01); assert.equal(r2(-1.005), -1.01); assert.equal(r2(2.675), 2.68); assert.equal(r2(0.1 + 0.2), 0.3); });
test('splits tax inside the state and uses IGST outside it', () => {
  const l = () => [{ qty: 3, rate: 1000.55, discount_pct: 10, gst_rate: 18 }];
  const a = documentTotals(l(), 'intra'); // 2701.485 -> 2701.49; 9% = 243.1341 -> 243.13 each
  assert.deepEqual(a, { taxable: 2701.49, cgst: 243.13, sgst: 243.13, igst: 0, total: 3188, round_off: 0.25 });
  const b = documentTotals(l(), 'inter'); assert.equal(b.igst, 486.27); assert.equal(b.cgst, 0);
  assert.equal(documentTotals(l(), 'zero').total, 2701);
});
test('sets off input credit in the statutory order', () => {
  const a = setOff({ igst: 100, cgst: 50, sgst: 50 }, { igst: 130, cgst: 10, sgst: 40 });
  assert.deepEqual(a.payable, { igst: 0, cgst: 10, sgst: 10 });
  assert.equal(r2(a.payable.igst + a.payable.cgst + a.payable.sgst), 20); // 200 due less 180 credit
  const b = setOff({ igst: 0, cgst: 0, sgst: 100 }, { igst: 0, cgst: 100, sgst: 0 });
  assert.equal(b.payable.sgst, 100, 'CGST credit must never pay SGST'); assert.equal(b.carry.cgst, 100);
  const c = setOff({ igst: 100, cgst: 0, sgst: 0 }, { igst: 0, cgst: 60, sgst: 60 }); assert.equal(c.payable.igst, 0); assert.equal(c.carry.sgst, 20);
});
test('checks the GSTIN check digit', () => {
  assert.equal(validGstin('27AAPFU0939F1ZV'), true); // widely published sample number
  assert.equal(validGstin('27AAPFU0939F1ZW'), false); assert.equal(validGstin('27AAPFU0939F1Z'), false);
  assert.equal(gstinCheckDigit('27AAPFU0939F1Z'), 'V');
});
