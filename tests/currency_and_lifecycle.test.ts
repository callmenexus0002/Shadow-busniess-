import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeTaxMinorUnits,
  convertMinorUnitsWithRate,
  formatMinorUnits,
  getCountryDefaults,
  getCountryMeta,
  getCurrencyDecimals,
  getCurrencyMeta,
  ISO_3166_COUNTRIES,
  ISO_4217_CURRENCIES,
  isValidCurrencyCode,
  majorToMinorUnits,
  minorToMajorUnits,
  searchCountries,
  searchCurrencies,
  unconfiguredFxProvider,
} from '../src/lib/internationalCurrency.ts';
import {
  computeProfileFieldDiff,
  computeScheduledPurgeDate,
  evaluateDeleteGuard,
  filterActiveStartups,
  filterArchivedStartups,
  filterPendingDeletionStartups,
  isCurrencyChangeConfirmationRequired,
  SOFT_DELETE_RETENTION_DAYS,
  validateLogoUrl,
} from '../src/lib/startupLifecycle.ts';

describe('Module 1: International Country & Currency Engine', () => {
  it('1. India defaults to INR, en-IN, Asia/Kolkata, April-March FY, GST', () => {
    const defaults = getCountryDefaults('IN');
    assert.ok(defaults);
    assert.equal(defaults.primaryCurrency, 'INR');
    assert.equal(defaults.defaultLocale, 'en-IN');
    assert.equal(defaults.defaultTimeZone, 'Asia/Kolkata');
    assert.equal(defaults.financialYearStart, '04-01');
    assert.equal(defaults.suggestedTaxName, 'GST');
    assert.equal(defaults.suggestedTaxRegime, 'gst_india');
  });

  it('2. Changing country updates suggested currency & tax config', () => {
    const us = getCountryDefaults('US');
    const jp = getCountryDefaults('JP');
    const kw = getCountryDefaults('KW');
    const ae = getCountryDefaults('AE');
    assert.equal(us?.primaryCurrency, 'USD');
    assert.equal(jp?.primaryCurrency, 'JPY');
    assert.equal(kw?.primaryCurrency, 'KWD');
    assert.equal(ae?.primaryCurrency, 'AED');
    assert.equal(getCountryMeta('DE')?.primaryCurrency, 'EUR');
  });

  it('3. Searchable ISO 3166-1 countries & ISO 4217 currencies cover broad global list', () => {
    assert.ok(ISO_3166_COUNTRIES.length >= 45);
    assert.ok(ISO_4217_CURRENCIES.length >= 55);
    assert.ok(searchCountries('india').some((c) => c.code === 'IN'));
    assert.ok(searchCountries('japan').some((c) => c.code === 'JP'));
    assert.ok(searchCurrencies('rupee').some((c) => c.code === 'INR'));
    assert.ok(searchCurrencies('dinar').some((c) => c.code === 'KWD'));
    assert.equal(isValidCurrencyCode('INR'), true);
    assert.equal(isValidCurrencyCode('ZZZ'), false);
    assert.equal(isValidCurrencyCode('invalid'), false);
  });

  it('4. Manual currency override uses exact metadata without altering country', () => {
    const inMeta = getCountryMeta('IN')!;
    assert.equal(inMeta.primaryCurrency, 'INR');
    // Override currency to USD while keeping country India
    const overrideCurrency = getCurrencyMeta('USD');
    assert.equal(overrideCurrency.code, 'USD');
    assert.equal(overrideCurrency.decimals, 2);
    assert.equal(formatMinorUnits(123456, 'USD', 'en-IN').includes('$'), true);
  });

  it('5. Formats ISO 4217 currencies without throwing', () => {
    for (const cur of ISO_4217_CURRENCIES) {
      const formatted = formatMinorUnits(12345, cur.code);
      assert.ok(formatted.length > 0, `Empty format for ${cur.code}`);
    }
  });

  it('6. Zero-decimal currencies (JPY, KRW, VND) never divide by 100', () => {
    assert.equal(getCurrencyDecimals('JPY'), 0);
    assert.equal(getCurrencyDecimals('KRW'), 0);
    assert.equal(getCurrencyDecimals('VND'), 0);
    assert.equal(majorToMinorUnits('1500', 'JPY'), 1500);
    assert.equal(minorToMajorUnits(1500, 'JPY'), 1500);
    const jpyStr = formatMinorUnits(1500, 'JPY', 'ja-JP');
    assert.ok(jpyStr.includes('1,500'), `Expected 1,500 in "${jpyStr}"`);
    assert.ok(!jpyStr.includes('.00'), `JPY must not show .00: "${jpyStr}"`);
  });

  it('7. Three-decimal currencies (KWD, BHD, OMR) calculate in fils (1000 minor units)', () => {
    assert.equal(getCurrencyDecimals('KWD'), 3);
    assert.equal(getCurrencyDecimals('BHD'), 3);
    assert.equal(getCurrencyDecimals('OMR'), 3);
    assert.equal(majorToMinorUnits('12.345', 'KWD'), 12345);
    assert.equal(minorToMajorUnits(12345, 'KWD'), 12.345);
    const kwdStr = formatMinorUnits(12345, 'KWD', 'en-US');
    assert.ok(kwdStr.includes('12.345'), `Expected 12.345 in "${kwdStr}"`);
  });

  it('8. INR invoice & GST minor-unit math uses integer half-up rounding without float drift', () => {
    const line1 = majorToMinorUnits('499.95', 'INR');
    const line2 = majorToMinorUnits('199.99', 'INR');
    assert.equal(line1, 49995);
    assert.equal(line2, 19999);
    const subtotal = line1 * 2 + line2; // 119989 paise = ₹1,199.89
    assert.equal(subtotal, 119989);
    // 18% GST -> 119989 * 18% = 21598.02 -> 21598 paise
    const gstPaise = computeTaxMinorUnits(subtotal, 18);
    assert.equal(gstPaise, 21598);
    assert.equal(minorToMajorUnits(subtotal + gstPaise, 'INR'), 1415.87);
    const inrFormatted = formatMinorUnits(subtotal + gstPaise, 'INR', 'en-IN');
    assert.ok(inrFormatted.includes('1,415.87'), `Expected 1,415.87 in "${inrFormatted}"`);
  });

  it('9. Multi-currency conversion requires explicit positive FX rate and never invents rates', async () => {
    const providerQuote = await unconfiguredFxProvider.fetchRate('USD', 'INR');
    assert.equal(providerQuote, null);

    // Converting 100.00 USD (10000 cents) -> INR at explicit rate 84.50 -> 8450.00 INR (845000 paise)
    const usdToInr = convertMinorUnitsWithRate({
      amountMinor: 10000,
      fromCurrency: 'USD',
      toCurrency: 'INR',
      rate: 84.5,
    });
    assert.equal(usdToInr.ok, true);
    assert.equal(usdToInr.convertedMinor, 845000);

    // Converting 100.00 USD -> JPY (0 decimals) at 150 -> 15000 JPY
    const usdToJpy = convertMinorUnitsWithRate({
      amountMinor: 10000,
      fromCurrency: 'USD',
      toCurrency: 'JPY',
      rate: 150,
    });
    assert.equal(usdToJpy.ok, true);
    assert.equal(usdToJpy.convertedMinor, 15000);

    // Reject missing/zero/negative rates
    assert.equal(
      convertMinorUnitsWithRate({ amountMinor: 10000, fromCurrency: 'USD', toCurrency: 'INR', rate: 0 }).ok,
      false,
    );
    assert.equal(
      convertMinorUnitsWithRate({ amountMinor: 10000, fromCurrency: 'USD', toCurrency: 'INR', rate: -5 }).ok,
      false,
    );
    assert.equal(
      convertMinorUnitsWithRate({ amountMinor: 10000, fromCurrency: 'USD', toCurrency: 'INR', rate: Number.NaN }).ok,
      false,
    );
  });
});

describe('Modules 2–7: Startup Profile, Archive, Currency Guard & Safe Deletion', () => {
  it('10. Currency change with existing transactions requires explicit confirmation', () => {
    assert.equal(
      isCurrencyChangeConfirmationRequired({
        previousCurrency: 'INR',
        nextCurrency: 'USD',
        transactionCount: 12,
        confirmed: false,
      }),
      true,
    );
    assert.equal(
      isCurrencyChangeConfirmationRequired({
        previousCurrency: 'INR',
        nextCurrency: 'USD',
        transactionCount: 12,
        confirmed: true,
      }),
      false,
    );
    // No confirmation needed if zero transactions exist
    assert.equal(
      isCurrencyChangeConfirmationRequired({
        previousCurrency: 'INR',
        nextCurrency: 'USD',
        transactionCount: 0,
        confirmed: false,
      }),
      false,
    );
    // No confirmation needed if currency unchanged
    assert.equal(
      isCurrencyChangeConfirmationRequired({
        previousCurrency: 'INR',
        nextCurrency: 'INR',
        transactionCount: 50,
        confirmed: false,
      }),
      false,
    );
  });

  it('11. Profile edit diff accurately captures rename, brand, country, currency, logo', () => {
    const diffs = computeProfileFieldDiff(
      {
        companyName: 'Old Corp',
        brandName: 'OldBrand',
        country: 'United States',
        currency: 'USD',
        logoUrl: '',
      },
      {
        companyName: 'Shadow Bharat Pvt Ltd',
        brandName: 'Shadow Bharat',
        country: 'India',
        currency: 'INR',
        logoUrl: 'data:image/png;base64,iVBORw0KGgo=',
      },
    );
    const fields = diffs.map((d) => d.field);
    assert.deepEqual(fields, ['companyName', 'brandName', 'logoUrl', 'country', 'currency']);
    const logoDiff = diffs.find((d) => d.field === 'logoUrl');
    assert.ok(String(logoDiff?.after).startsWith('[uploaded image'));
  });

  it('12. Logo URL validator allows safe https/raster images and rejects XSS schemes', () => {
    assert.equal(validateLogoUrl('').valid, true);
    assert.equal(validateLogoUrl('https://cdn.example.com/logo.png').valid, true);
    assert.equal(validateLogoUrl('data:image/png;base64,iVBORw0KGgo=').valid, true);
    assert.equal(validateLogoUrl('javascript:alert(1)').valid, false);
    assert.equal(validateLogoUrl('data:image/svg+xml;base64,PHN2Zz4=').valid, false);
    assert.equal(validateLogoUrl('data:text/html;base64,PHNjcmlwdD4=').valid, false);
  });

  it('13. Startup lifecycle filters separate active, archived, and pending-deletion orgs', () => {
    const orgs = [
      { id: 1, archivedAt: null, deletedAt: null },
      { id: 2, archivedAt: '2026-12-01T00:00:00.000Z', deletedAt: null },
      { id: 3, archivedAt: null, deletedAt: '2026-12-10T00:00:00.000Z' },
    ];
    assert.deepEqual(filterActiveStartups(orgs).map((o) => o.id), [1]);
    assert.deepEqual(filterArchivedStartups(orgs).map((o) => o.id), [2]);
    assert.deepEqual(filterPendingDeletionStartups(orgs).map((o) => o.id), [3]);
  });

  it('14. Non-owner is blocked from deleting startup (403 OWNER_ONLY)', () => {
    for (const role of ['admin', 'finance_manager', 'employee', 'viewer'] as const) {
      const res = evaluateDeleteGuard({
        roleKey: role,
        orgName: 'Acme Pvt Ltd',
        confirmName: 'Acme Pvt Ltd',
        hasVerifiedBackup: true,
        exportConfirmed: true,
        secondConfirmation: true,
        mode: 'soft_delete',
      });
      assert.equal(res.allowed, false);
      if (!res.allowed) {
        assert.equal(res.status, 403);
        assert.equal(res.code, 'OWNER_ONLY');
      }
    }
  });

  it('15. Wrong confirmation name is rejected (400 CONFIRM_NAME_MISMATCH)', () => {
    const res = evaluateDeleteGuard({
      roleKey: 'owner',
      orgName: 'Acme Pvt Ltd',
      confirmName: 'acme pvt ltd',
      hasVerifiedBackup: true,
      exportConfirmed: false,
      secondConfirmation: true,
      mode: 'soft_delete',
    });
    assert.equal(res.allowed, false);
    if (!res.allowed) {
      assert.equal(res.status, 400);
      assert.equal(res.code, 'CONFIRM_NAME_MISMATCH');
    }
  });

  it('16. Missing second confirmation is rejected (400 SECOND_CONFIRMATION_REQUIRED)', () => {
    const res = evaluateDeleteGuard({
      roleKey: 'owner',
      orgName: 'Acme Pvt Ltd',
      confirmName: 'Acme Pvt Ltd',
      hasVerifiedBackup: true,
      exportConfirmed: false,
      secondConfirmation: false,
      mode: 'soft_delete',
    });
    assert.equal(res.allowed, false);
    if (!res.allowed) {
      assert.equal(res.status, 400);
      assert.equal(res.code, 'SECOND_CONFIRMATION_REQUIRED');
    }
  });

  it('17. Deletion without verified backup or confirmed export is blocked (409 BACKUP_REQUIRED)', () => {
    const res = evaluateDeleteGuard({
      roleKey: 'owner',
      orgName: 'Acme Pvt Ltd',
      confirmName: 'Acme Pvt Ltd',
      hasVerifiedBackup: false,
      exportConfirmed: false,
      secondConfirmation: true,
      mode: 'soft_delete',
    });
    assert.equal(res.allowed, false);
    if (!res.allowed) {
      assert.equal(res.status, 409);
      assert.equal(res.code, 'BACKUP_REQUIRED');
    }
  });

  it('18. Valid owner soft-delete schedules 30-day retention recovery window', () => {
    const now = new Date('2026-12-21T00:00:00.000Z');
    const purgeAt = computeScheduledPurgeDate(now);
    const diffDays = (purgeAt.getTime() - now.getTime()) / (24 * 60 * 60 * 1000);
    assert.equal(diffDays, SOFT_DELETE_RETENTION_DAYS);

    const res = evaluateDeleteGuard({
      roleKey: 'owner',
      orgName: 'Acme Pvt Ltd',
      confirmName: 'Acme Pvt Ltd',
      hasVerifiedBackup: false,
      exportConfirmed: true,
      secondConfirmation: true,
      mode: 'soft_delete',
      now,
    });
    assert.deepEqual(res, { allowed: true, action: 'soft_delete' });
  });

  it('19. Permanent purge is blocked during 30-day retention window (409 RETENTION_ACTIVE)', () => {
    const now = new Date('2026-12-21T00:00:00.000Z');
    const purgeAt = computeScheduledPurgeDate(now, 30);

    const blocked = evaluateDeleteGuard({
      roleKey: 'owner',
      orgName: 'Acme Pvt Ltd',
      confirmName: 'Acme Pvt Ltd',
      hasVerifiedBackup: true,
      exportConfirmed: true,
      secondConfirmation: true,
      mode: 'purge',
      scheduledPurgeAt: purgeAt,
      now: new Date('2027-01-10T00:00:00.000Z'), // only 20 days elapsed
    });
    assert.equal(blocked.allowed, false);
    if (!blocked.allowed) {
      assert.equal(blocked.status, 409);
      assert.equal(blocked.code, 'RETENTION_ACTIVE');
    }

    const allowed = evaluateDeleteGuard({
      roleKey: 'owner',
      orgName: 'Acme Pvt Ltd',
      confirmName: 'Acme Pvt Ltd',
      hasVerifiedBackup: true,
      exportConfirmed: true,
      secondConfirmation: true,
      mode: 'purge',
      scheduledPurgeAt: purgeAt,
      now: new Date('2027-01-21T00:00:00.000Z'), // 31 days elapsed
    });
    assert.deepEqual(allowed, { allowed: true, action: 'purge' });
  });

  it('20. Purge without prior soft-delete trash state is blocked', () => {
    const blocked = evaluateDeleteGuard({
      roleKey: 'owner',
      orgName: 'Acme Pvt Ltd',
      confirmName: 'Acme Pvt Ltd',
      hasVerifiedBackup: true,
      exportConfirmed: true,
      secondConfirmation: true,
      mode: 'purge',
      scheduledPurgeAt: null,
    });
    assert.equal(blocked.allowed, false);
    if (!blocked.allowed) {
      assert.equal(blocked.status, 409);
      assert.equal(blocked.code, 'RETENTION_ACTIVE');
    }
  });
});
