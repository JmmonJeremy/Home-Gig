export function matchesSearchQuery(query: string, ...fields: unknown[]): boolean {
  const needle = query.trim().toLowerCase();

  if (!needle) {
    return true;
  }

  return fields.some((field) =>
    getSearchableValues(field).some((haystack) => matchesNeedle(haystack, needle))
  );
}

function getSearchableValues(value: unknown): string[] {
  if (value === null || value === undefined) {
    return [];
  }

  const values = new Set<string>();
  const raw = String(value).trim();

  if (raw) {
    values.add(raw.toLowerCase());
    addDigitVariants(values, raw.toLowerCase());
  }

  if (typeof value === 'number' && !Number.isNaN(value)) {
    addNumericVariants(values, value);
  } else {
    const numericValue = Number(raw);
    if (raw !== '' && !Number.isNaN(numericValue)) {
      addNumericVariants(values, numericValue);
    }
  }

  const parsedDate = new Date(raw);
  if (!Number.isNaN(parsedDate.getTime())) {
    values.add(parsedDate.toLocaleDateString('en-US').toLowerCase());
    values.add(parsedDate.toISOString().toLowerCase());
    values.add(parsedDate.toISOString().split('T')[0].toLowerCase());
  }

  return Array.from(values);
}

function addNumericVariants(values: Set<string>, numericValue: number): void {
  values.add(String(numericValue).toLowerCase());
  values.add(numericValue.toFixed(2).toLowerCase());
  values.add(
    new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD'
    })
      .format(numericValue)
      .toLowerCase()
  );
  addDigitVariants(values, String(numericValue));
  addDigitVariants(values, numericValue.toFixed(2));
}

function addDigitVariants(values: Set<string>, text: string): void {
  const digitsOnly = text.replace(/\D/g, '');
  if (digitsOnly) {
    values.add(digitsOnly);
  }
}

function matchesNeedle(haystack: string, needle: string): boolean {
  if (matchesOrderedSubsequence(haystack, needle)) {
    return true;
  }

  const needleDigits = needle.replace(/\D/g, '');
  const haystackDigits = haystack.replace(/\D/g, '');

  if (!needleDigits || !haystackDigits) {
    return false;
  }

  return matchesOrderedSubsequence(haystackDigits, needleDigits);
}

function matchesOrderedSubsequence(haystack: string, needle: string): boolean {
  if (!needle) {
    return true;
  }

  let needleIndex = 0;

  for (let i = 0; i < haystack.length && needleIndex < needle.length; i++) {
    if (haystack[i] === needle[needleIndex]) {
      needleIndex++;
    }
  }

  return needleIndex === needle.length;
}

// Column-aware searches for Customers, Products, and Orders. Quick Sales
// retains its existing specialized search implementation.
export interface ManagementSearchField {
  key: string;
  value: unknown;
  kind?: 'text' | 'phone' | 'number' | 'money' | 'date' | 'status' | 'identifier';
}

export function matchesManagementSearch(
  query: string,
  fields: readonly ManagementSearchField[]
): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) {
    return true;
  }

  if (needle.startsWith('"') && needle.endsWith('"')) {
    const term = needle.slice(1, -1).trim();
    return term !== '' && fields.some(field => matchesManagementField(field, term, true));
  }

  const colon = needle.indexOf(':');
  if (colon >= 0) {
    const field = fields.find(entry => entry.key === needle.slice(0, colon));
    if (field) {
      const term = needle.slice(colon + 1).trim();
      return term !== '' && matchesManagementField(field, term, false);
    }
  }

  // In Orders, a standalone Paid/Unpaid search must not match the other status.
  const paymentStatus = fields.find(field => field.key === 'status' && field.kind === 'status');
  if (paymentStatus && fields.some(field => field.key === 'payment-date') &&
      (needle === 'paid' || needle === 'unpaid')) {
    return matchesManagementField(paymentStatus, needle, true);
  }

  // Preserve the existing general search behavior for unqualified searches.
  return matchesSearchQuery(needle, ...fields.map(field => field.value));
}

function matchesManagementField(
  field: ManagementSearchField,
  term: string,
  exact: boolean
): boolean {
  if (field.value === null || field.value === undefined) {
    return false;
  }

  const raw = String(field.value).trim().toLowerCase();
  if (!raw) {
    return false;
  }

  switch (field.kind) {
    case 'number':
    case 'money': {
      const cleaned = field.kind === 'money' ? term.replace(/[$,]/g, '').trim() : term;
      // Do not interpret an empty, malformed, or non-finite value as zero.
      return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(cleaned) &&
        Number.isFinite(Number(raw)) &&
        Number(raw) === Number(cleaned);
    }

    case 'date':
      return managementDateVariants(raw, exact).includes(term.replace(/-/g, '/'));

    case 'phone': {
      if (!/^[\d().+\s-]+$/.test(term)) {
        return false;
      }
      const digits = term.replace(/\D/g, '');
      const phone = raw.replace(/\D/g, '');
      return digits !== '' && (exact ? phone === digits : phone.includes(digits));
    }

    case 'identifier':
      return raw === term.replace(/^#\s*/, '');

    case 'status':
      return raw === term;

    default:
      return exact ? raw === term : raw.includes(term);
  }
}

// Dates are displayed in UTC in the Orders list. Match the stored calendar
// date without converting it to the browser's local time zone.
function managementDateVariants(raw: string, exact: boolean): string[] {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|t)/.exec(raw);
  if (!match) {
    return [];
  }
  const [, year, month, day] = match;
  const shortYear = year.slice(-2);
  const months = new Set([month, String(Number(month))]);
  const days = new Set([day, String(Number(day))]);
  const formats = new Set<string>(exact ? [] : [year, shortYear, ...months, ...days]);
  for (const m of months) {
    if (!exact) formats.add(year + '/' + m);
    for (const d of days) {
      if (!exact) formats.add(m + '/' + d);
      formats.add(m + '/' + d + '/' + shortYear);
      formats.add(m + '/' + d + '/' + year);
      formats.add(year + '/' + m + '/' + d);
    }
  }
  return [...formats];
}
