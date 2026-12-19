import { type ManagementSearchField, matchesManagementSearch } from './search.util';

describe('management column search', () => {
  const customer: ManagementSearchField[] = [
    { key: 'name', value: 'Sarah Johnson' },
    { key: 'phone', value: '555-123-4567', kind: 'phone' },
    { key: 'email', value: 'sarah@example.com' },
    { key: 'notes', value: 'Eggs pickup' }
  ];
  const product: ManagementSearchField[] = [
    { key: 'name', value: 'Eggs' },
    { key: 'inventory', value: 4, kind: 'number' },
    { key: 'status', value: 'Low Stock', kind: 'status' },
    { key: 'price', value: 5, kind: 'money' }
  ];
  const order: ManagementSearchField[] = [
    { key: 'order', value: '1014', kind: 'identifier' },
    { key: 'customer', value: 'Sarah Johnson' },
    { key: 'date', value: '2026-12-08T00:00:00.000Z', kind: 'date' },
    { key: 'item', value: 'Eggs x4' },
    { key: 'amount', value: 20, kind: 'money' },
    { key: 'status', value: 'Unpaid', kind: 'status' },
    { key: 'payment-date', value: null, kind: 'date' }
  ];

  it('preserves ordinary search behavior and empty queries', () => {
    expect(matchesManagementSearch('srah', customer)).toBeTrue();
    expect(matchesManagementSearch('', customer)).toBeTrue();
    expect(matchesManagementSearch('Eggs', product)).toBeTrue();
  });

  it('limits customer searches to the chosen column', () => {
    expect(matchesManagementSearch('name:sarah', customer)).toBeTrue();
    expect(matchesManagementSearch('name:Eggs', customer)).toBeFalse();
    expect(matchesManagementSearch('phone:(555) 123', customer)).toBeTrue();
    expect(matchesManagementSearch('phone:Sarah', customer)).toBeFalse();
    expect(matchesManagementSearch('email:example.com', customer)).toBeTrue();
    expect(matchesManagementSearch('notes:pickup', customer)).toBeTrue();
    expect(matchesManagementSearch('notes:example.com', customer)).toBeFalse();
  });

  it('matches an entire field when using quotation marks', () => {
    expect(matchesManagementSearch('"Sarah Johnson"', customer)).toBeTrue();
    expect(matchesManagementSearch('"Sarah"', customer)).toBeFalse();
    expect(matchesManagementSearch('"5551234567"', customer)).toBeTrue();
    expect(matchesManagementSearch('""', customer)).toBeFalse();
    expect(matchesManagementSearch('"12/8/26"', order)).toBeTrue();
    expect(matchesManagementSearch('"12/8"', order)).toBeFalse();
  });

  it('supports exact numeric values and stock statuses', () => {
    expect(matchesManagementSearch('inventory:4', product)).toBeTrue();
    expect(matchesManagementSearch('inventory:5', product)).toBeFalse();
    expect(matchesManagementSearch('price:$5.00', product)).toBeTrue();
    expect(matchesManagementSearch('price:', product)).toBeFalse();
    expect(matchesManagementSearch('price:$', product)).toBeFalse();
    expect(matchesManagementSearch('price:0x5', product)).toBeFalse();
    expect(matchesManagementSearch('price:Infinity', product)).toBeFalse();
    expect(matchesManagementSearch('status:low stock', product)).toBeTrue();
    expect(matchesManagementSearch('status:critical level', product)).toBeFalse();
    expect(matchesManagementSearch('price:0', [{ key: 'price', value: 0, kind: 'money' }])).toBeTrue();
    expect(matchesManagementSearch('price:0', [{ key: 'price', value: null, kind: 'money' }])).toBeFalse();
  });

  it('isolates order number, customer, items and total', () => {
    expect(matchesManagementSearch('order:1014', order)).toBeTrue();
    expect(matchesManagementSearch('order:101', order)).toBeFalse();
    expect(matchesManagementSearch('customer:Sarah', order)).toBeTrue();
    expect(matchesManagementSearch('customer:Eggs', order)).toBeFalse();
    expect(matchesManagementSearch('item:Eggs x4', order)).toBeTrue();
    expect(matchesManagementSearch('amount:20', order)).toBeTrue();
    expect(matchesManagementSearch('amount:4', order)).toBeFalse();
    expect(matchesManagementSearch('$20.00', order)).toBeTrue();
  });

  it('matches order date formats without mixing up payment dates', () => {
    expect(matchesManagementSearch('date:12/8/26', order)).toBeTrue();
    expect(matchesManagementSearch('date:2026-12-08', order)).toBeTrue();
    expect(matchesManagementSearch('date:2026/12', order)).toBeTrue();
    expect(matchesManagementSearch('date:12/9/26', order)).toBeFalse();
    expect(matchesManagementSearch('payment-date:12/8/26', order)).toBeFalse();
    const paidOrder = order.map(field => field.key === 'payment-date'
      ? { ...field, value: '2026-12-10T00:00:00.000Z' } : field);
    expect(matchesManagementSearch('payment-date:12/10/26', paidOrder)).toBeTrue();
    expect(matchesManagementSearch('date:12/10/26', paidOrder)).toBeFalse();
  });

  it('does not treat Unpaid as a Paid match', () => {
    expect(matchesManagementSearch('status:paid', order)).toBeFalse();
    expect(matchesManagementSearch('status:unpaid', order)).toBeTrue();
    expect(matchesManagementSearch('paid', order)).toBeFalse();
    expect(matchesManagementSearch('unpaid', order)).toBeTrue();
    expect(matchesManagementSearch('"Paid"', order)).toBeFalse();
    const paidOrder = order.map(field => field.key === 'status'
      ? { ...field, value: 'Paid' } : field);
    expect(matchesManagementSearch('paid', paidOrder)).toBeTrue();
    expect(matchesManagementSearch('status:unpaid', paidOrder)).toBeFalse();
  });
});
