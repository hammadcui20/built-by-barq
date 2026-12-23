// Sample business data. Every person, company and price here is made up, and every address uses the
// reserved example domains, so nothing can reach a real person.
const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
export function seed(db) {
  db.set('company', { name: 'Sample Office Supply', email: 'sales@example.com', currency: 'USD', tax: 0, validDays: 14, sample: true });
  const P = [
    ['DSK-140', 'Oak desk 140 cm', 'desk', 32000, 64, 15, 60, 21, [[10, 30400], [25, 28800]], 'Harbour Joinery'], ['DSK-160', 'Oak desk 160 cm', 'desk', 38500, 22, 10, 40, 21, [[10, 36600], [25, 34700]], 'Harbour Joinery'],
    ['CHR-TSK', 'Task chair', 'chair', 18900, 140, 40, 160, 10, [[20, 17500], [50, 16200]], 'Seatworks'], ['CHR-MTG', 'Meeting chair', 'chair', 9400, 36, 40, 120, 10, [[20, 8700]], 'Seatworks'],
    ['ARM-01', 'Monitor arm', 'arm', 7200, 88, 25, 100, 7, [[20, 6500]], 'Deskware'], ['LMP-01', 'Desk lamp', 'lamp', 4600, 9, 20, 80, 7, [], 'Deskware'],
    ['WBD-120', 'Whiteboard 120 cm', 'whiteboard', 11500, 17, 8, 24, 14, [], 'Deskware'], ['PNL-01', 'Acoustic panel', 'panel', 5900, 210, 60, 240, 14, [[50, 5200]], 'Harbour Joinery'],
    ['LCK-04', 'Locker, four door', 'locker', 26400, 6, 6, 18, 28, [], 'Seatworks'], ['TRY-01', 'Cable tray', 'tray', 2100, 175, 50, 200, 7, [[50, 1800]], 'Deskware'],
  ];
  for (const [sku, name, noun, unit, on_hand, reorder_at, reorder_to, lead_days, breaks, supplier] of P) db.insert('products', { sku, name, noun, unit, on_hand, reorder_at, reorder_to, lead_days, breaks: JSON.stringify(breaks), supplier });
  for (const [name, email] of [['Harbour Joinery', 'orders@harbour.example'], ['Seatworks', 'orders@seatworks.example'], ['Deskware', 'orders@deskware.example']]) db.insert('suppliers', { name, email });
  for (const [email, name, company, discount, terms] of [['mira@fernhill.example', 'Mira Osei', 'Fernhill Studio', 5, 30], ['tom@quayside.example', 'Tom Alder', 'Quayside Clinic', 0, 14], ['priya@lumen.example', 'Priya Nair', 'Lumen Schools', 10, 30]]) db.insert('customers', { email, name, company, discount, terms });
  for (const [id, email, amount, due, paid] of [['INV-2041', 'tom@quayside.example', 184500, day(-19), 0], ['INV-2044', 'priya@lumen.example', 962000, day(-6), 0], ['INV-2047', 'mira@fernhill.example', 73200, day(9), 0], ['INV-2038', 'mira@fernhill.example', 240800, day(-34), 1]]) db.insert('invoices', { id, email, amount, due, paid });
}
