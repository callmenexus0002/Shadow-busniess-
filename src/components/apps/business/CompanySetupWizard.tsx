import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Check,
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type { BizModuleId, BusinessType, CompanyProfile } from '../../../types/enterprise.ts';
import { BUSINESS_TYPE_OPTIONS, getDefaultModulesForType } from '../../../lib/rbac.ts';
import {
  getCountryDefaults,
  getCurrencyMeta,
  type CountryMetadata,
  type CurrencyMetadata,
} from '../../../lib/internationalCurrency.ts';
import { MAX_LOGO_DATA_URL_BYTES, validateLogoUrl } from '../../../lib/startupLifecycle.ts';
import {
  SearchableCountrySelect,
  SearchableCurrencySelect,
} from './CurrencyCountryPickers.tsx';

export interface CompanyWizardSavePayload extends Partial<CompanyProfile> {
  confirmCurrencyChange?: boolean;
}

interface CompanySetupWizardProps {
  mode?: 'create' | 'edit';
  initialProfile: CompanyProfile | null;
  hasFinancialTransactions?: boolean;
  onCreateBackup?: () => Promise<void>;
  onSave: (payload: CompanyWizardSavePayload, finish: boolean) => Promise<void> | void;
  onClose: () => void;
}

const ALL_MODULES: Array<{ id: BizModuleId; label: string }> = [
  { id: 'overview', label: 'Executive Overview' },
  { id: 'products', label: 'Product Intelligence' },
  { id: 'orders', label: 'Order Intelligence' },
  { id: 'pos', label: 'POS & Billing' },
  { id: 'customers', label: 'Customer Intelligence' },
  { id: 'inventory', label: 'Inventory & POs' },
  { id: 'finance', label: 'Financial Intelligence' },
  { id: 'accounting', label: 'Accounting & Ledger' },
  { id: 'marketing', label: 'Marketing & Growth' },
  { id: 'logistics', label: 'Delivery & Logistics' },
  { id: 'workforce', label: 'Workforce Management' },
  { id: 'data_hub', label: 'Data Hub & Excel' },
  { id: 'automation', label: 'Automation Engine' },
  { id: 'approvals', label: 'Approval Center' },
  { id: 'ai_agents', label: 'Multi-AI Agents' },
  { id: 'knowledge', label: 'Knowledge Base' },
  { id: 'integrations', label: 'Integrations' },
  { id: 'audit', label: 'Audit Logs' },
];

const CHANNEL_OPTIONS = [
  'Direct / Walk-in',
  'Online Store',
  'Marketplace',
  'WhatsApp / Social',
  'B2B Wholesale',
  'Phone / Email',
];

const FY_PRESETS = [
  { value: '04-01', label: '1 April – 31 March (India / UK / Japan)' },
  { value: '01-01', label: '1 January – 31 December (Calendar Year)' },
  { value: '07-01', label: '1 July – 30 June (Australia / Pakistan)' },
  { value: '10-01', label: '1 October – 30 September' },
];

export const CompanySetupWizard: React.FC<CompanySetupWizardProps> = ({
  mode = 'edit',
  initialProfile,
  hasFinancialTransactions = false,
  onCreateBackup,
  onSave,
  onClose,
}) => {
  const [step, setStep] = useState(mode === 'create' ? 0 : (initialProfile?.onboardingStep && initialProfile.onboardingStep < 3 ? initialProfile.onboardingStep : 0));
  const [saving, setSaving] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [logoError, setLogoError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [showUnsavedPrompt, setShowUnsavedPrompt] = useState(false);
  const [confirmCurrencyChange, setConfirmCurrencyChange] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const initialCurrency = (initialProfile?.currency ?? 'USD').toUpperCase();

  const [companyName, setCompanyName] = useState(initialProfile?.companyName ?? '');
  const [brandName, setBrandName] = useState(initialProfile?.brandName ?? '');
  const [logoUrl, setLogoUrl] = useState(initialProfile?.logoUrl ?? '');
  const [businessType, setBusinessType] = useState<BusinessType>(
    initialProfile?.businessType ?? 'small_business',
  );
  const [industry, setIndustry] = useState(initialProfile?.industry ?? '');
  const [description, setDescription] = useState(initialProfile?.description ?? '');
  const [productsServices, setProductsServices] = useState(initialProfile?.productsServices ?? '');
  const [website, setWebsite] = useState(initialProfile?.website ?? '');
  const [country, setCountry] = useState(initialProfile?.country ?? '');
  const [countryCode, setCountryCode] = useState(initialProfile?.countryCode ?? '');
  const [location, setLocation] = useState(initialProfile?.location ?? '');
  const [currency, setCurrency] = useState(initialCurrency);
  const [locale, setLocale] = useState(initialProfile?.locale ?? 'en-US');
  const [timeZone, setTimeZone] = useState(initialProfile?.timeZone ?? 'UTC');
  const [financialYearStart, setFinancialYearStart] = useState(
    initialProfile?.financialYearStart ?? '04-01',
  );
  const [taxName, setTaxName] = useState(initialProfile?.taxName ?? 'GST / Tax');
  const [taxRegime, setTaxRegime] = useState(initialProfile?.taxRegime ?? 'standard');
  const [gstNumber, setGstNumber] = useState(initialProfile?.gstNumber ?? '');
  const [taxRatePercent, setTaxRatePercent] = useState(String(initialProfile?.taxRatePercent ?? 0));
  const [operatingHours, setOperatingHours] = useState(initialProfile?.operatingHours ?? '09:00 - 18:00');
  const [teamSize, setTeamSize] = useState(initialProfile?.teamSize ?? '1-5');
  const [salesChannels, setSalesChannels] = useState<string[]>(initialProfile?.salesChannels ?? []);
  const [existingSystems, setExistingSystems] = useState((initialProfile?.existingSystems ?? []).join(', '));
  const [enabledModules, setEnabledModules] = useState<BizModuleId[]>(
    initialProfile?.enabledModules ??
      getDefaultModulesForType(initialProfile?.businessType ?? 'small_business'),
  );
  const [suggestedNote, setSuggestedNote] = useState('');

  const initialSnapshot = useMemo(
    () =>
      JSON.stringify({
        companyName: initialProfile?.companyName ?? '',
        brandName: initialProfile?.brandName ?? '',
        logoUrl: initialProfile?.logoUrl ?? '',
        businessType: initialProfile?.businessType ?? 'small_business',
        industry: initialProfile?.industry ?? '',
        description: initialProfile?.description ?? '',
        productsServices: initialProfile?.productsServices ?? '',
        website: initialProfile?.website ?? '',
        country: initialProfile?.country ?? '',
        countryCode: initialProfile?.countryCode ?? '',
        location: initialProfile?.location ?? '',
        currency: initialCurrency,
        locale: initialProfile?.locale ?? 'en-US',
        timeZone: initialProfile?.timeZone ?? 'UTC',
        financialYearStart: initialProfile?.financialYearStart ?? '04-01',
        taxName: initialProfile?.taxName ?? 'GST / Tax',
        taxRegime: initialProfile?.taxRegime ?? 'standard',
        gstNumber: initialProfile?.gstNumber ?? '',
        taxRatePercent: String(initialProfile?.taxRatePercent ?? 0),
        operatingHours: initialProfile?.operatingHours ?? '09:00 - 18:00',
        teamSize: initialProfile?.teamSize ?? '1-5',
        salesChannels: [...(initialProfile?.salesChannels ?? [])].sort(),
        existingSystems: (initialProfile?.existingSystems ?? []).join(', '),
        enabledModules: [
          ...(initialProfile?.enabledModules ??
            getDefaultModulesForType(initialProfile?.businessType ?? 'small_business')),
        ].sort(),
      }),
    [initialProfile, initialCurrency],
  );

  const currentSnapshot = JSON.stringify({
    companyName,
    brandName,
    logoUrl,
    businessType,
    industry,
    description,
    productsServices,
    website,
    country,
    countryCode,
    location,
    currency,
    locale,
    timeZone,
    financialYearStart,
    taxName,
    taxRegime,
    gstNumber,
    taxRatePercent,
    operatingHours,
    teamSize,
    salesChannels: [...salesChannels].sort(),
    existingSystems,
    enabledModules: [...enabledModules].sort(),
  });

  const isDirty = currentSnapshot !== initialSnapshot;
  const isCurrencyChanged =
    mode === 'edit' && currency.toUpperCase() !== initialCurrency;
  const needsCurrencyConfirm = isCurrencyChanged && hasFinancialTransactions;
  const currencyMeta = getCurrencyMeta(currency);

  const steps = ['Identity & Brand', 'Country, Currency & Tax', 'Channels & Modules'];

  const handleSelectType = (type: BusinessType) => {
    setBusinessType(type);
    setEnabledModules(getDefaultModulesForType(type));
  };

  const handleSelectCountry = (c: CountryMetadata) => {
    const defaults = getCountryDefaults(c.code) ?? c;
    setCountry(c.name);
    setCountryCode(c.code);
    setCurrency(defaults.primaryCurrency);
    setLocale(defaults.defaultLocale);
    setTimeZone(defaults.defaultTimeZone);
    setFinancialYearStart(defaults.financialYearStart);
    setTaxName(defaults.suggestedTaxName);
    setTaxRegime(defaults.suggestedTaxRegime);
    setConfirmCurrencyChange(false);
    setSuggestedNote(
      `Suggested for ${c.name}: ${defaults.primaryCurrency} (${getCurrencyMeta(defaults.primaryCurrency).symbol}), ${defaults.defaultTimeZone}, FY ${defaults.financialYearLabel}, ${defaults.suggestedTaxName}. You can override any field below.`,
    );
  };

  const handleSelectCurrency = (cur: CurrencyMetadata) => {
    setCurrency(cur.code);
    setConfirmCurrencyChange(false);
  };

  const handleLogoFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLogoError('');
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
      setLogoError('Upload a PNG, JPEG, WebP, or GIF image.');
      return;
    }
    if (file.size > 240 * 1024) {
      setLogoError('Logo image must be smaller than 240 KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (dataUrl.length > MAX_LOGO_DATA_URL_BYTES) {
        setLogoError('Encoded logo exceeds size limit.');
        return;
      }
      setLogoUrl(dataUrl);
    };
    reader.readAsDataURL(file);
  };

  const toggleChannel = (ch: string) => {
    setSalesChannels((prev) =>
      prev.includes(ch) ? prev.filter((c) => c !== ch) : [...prev, ch],
    );
  };

  const toggleModule = (mod: BizModuleId) => {
    if (mod === 'overview' || mod === 'settings') return;
    setEnabledModules((prev) =>
      prev.includes(mod) ? prev.filter((m) => m !== mod) : [...prev, mod],
    );
  };

  const buildPayload = (finish: boolean): CompanyWizardSavePayload => ({
    companyName: companyName.trim() || 'My Company',
    brandName: brandName.trim() || companyName.trim() || 'My Brand',
    logoUrl: logoUrl.trim(),
    businessType,
    industry: industry.trim(),
    description: description.trim(),
    productsServices: productsServices.trim(),
    website: website.trim(),
    country: country.trim(),
    countryCode: countryCode.trim().toUpperCase(),
    location: location.trim(),
    currency: currency.trim().toUpperCase() || 'USD',
    locale: locale.trim() || 'en-US',
    timeZone: timeZone.trim() || 'UTC',
    financialYearStart: financialYearStart.trim() || '04-01',
    taxName: taxName.trim() || 'Tax',
    taxRegime: taxRegime.trim() || 'standard',
    gstNumber: gstNumber.trim(),
    taxRatePercent: Math.max(0, Math.min(50, parseFloat(taxRatePercent) || 0)),
    operatingHours: operatingHours.trim(),
    teamSize,
    salesChannels,
    existingSystems: existingSystems
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    enabledModules: Array.from(new Set<BizModuleId>(['overview', 'settings', ...enabledModules])),
    onboardingCompleted: finish,
    onboardingStep: finish ? 3 : step,
    ...(needsCurrencyConfirm && confirmCurrencyChange ? { confirmCurrencyChange: true } : {}),
  });

  const handleRequestClose = () => {
    if (isDirty) {
      setShowUnsavedPrompt(true);
      return;
    }
    onClose();
  };

  const handleFinish = async (finish: boolean) => {
    setSaveError('');
    const logoCheck = validateLogoUrl(logoUrl);
    if (!logoCheck.valid) {
      setLogoError(logoCheck.error || 'Invalid logo URL.');
      setStep(0);
      return;
    }
    if (needsCurrencyConfirm && !confirmCurrencyChange) {
      setSaveError(
        `Confirm the base currency change from ${initialCurrency} to ${currency} before saving.`,
      );
      setStep(1);
      return;
    }
    setSaving(true);
    try {
      await onSave(buildPayload(finish), finish);
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save company profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleBackupNow = async () => {
    if (!onCreateBackup) return;
    setBackupBusy(true);
    try {
      await onCreateBackup();
    } finally {
      setBackupBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm flex items-center justify-center p-3">
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden text-slate-900 dark:text-slate-100">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
          <div className="flex items-center gap-2.5">
            <Building2 size={18} className="text-sky-500" />
            <div>
              <h3 className="font-display text-sm font-bold flex items-center gap-2">
                {mode === 'create' ? 'Create New Startup' : 'Edit Company Profile & Settings'}
                {isDirty && (
                  <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300">
                    Unsaved changes
                  </span>
                )}
              </h3>
              <p className="text-[11px] text-slate-500">
                Step {step + 1} of {steps.length} — {steps[step]}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleRequestClose}
            aria-label="Close setup wizard"
            className="p-2 rounded-lg text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto os-scroll p-5 space-y-4 text-xs">
          {saveError && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-[11px] text-rose-700 dark:text-rose-300">
              {saveError}
            </div>
          )}

          {showUnsavedPrompt && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-800 dark:text-amber-200">
              <span>You have unsaved changes. Discard them and close?</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowUnsavedPrompt(false)}
                  className="px-2.5 py-1 rounded-lg border border-amber-500/40 bg-white dark:bg-slate-900"
                >
                  Keep Editing
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-medium"
                >
                  Discard &amp; Close
                </button>
              </div>
            </div>
          )}

          {step === 0 && (
            <div className="space-y-4">
              {/* Brand Logo */}
              <div className="flex flex-wrap items-center gap-3 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40">
                {logoUrl ? (
                  <img
                    src={logoUrl}
                    alt="Company logo preview"
                    className="w-14 h-14 rounded-xl object-cover border border-slate-300 dark:border-slate-700 bg-white shrink-0"
                  />
                ) : (
                  <div className="w-14 h-14 rounded-xl bg-slate-200 dark:bg-slate-800 flex items-center justify-center text-slate-500 shrink-0">
                    <ImagePlus size={18} />
                  </div>
                )}
                <div className="flex-1 min-w-[200px] space-y-1.5">
                  <div className="font-medium text-slate-700 dark:text-slate-200">
                    Company Logo (optional)
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <input
                      value={logoUrl.startsWith('data:') ? '' : logoUrl}
                      onChange={(e) => {
                        setLogoError('');
                        setLogoUrl(e.target.value);
                      }}
                      placeholder="https://example.com/logo.png or upload image"
                      className="flex-1 min-w-[160px] min-h-[34px] px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
                    />
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      onChange={handleLogoFile}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                    >
                      <ImagePlus size={12} /> Upload
                    </button>
                    {logoUrl && (
                      <button
                        type="button"
                        onClick={() => setLogoUrl('')}
                        aria-label="Remove logo"
                        className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10"
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                  {logoError && (
                    <div className="text-[11px] text-rose-600 dark:text-rose-400">{logoError}</div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-medium text-slate-600 dark:text-slate-300">Company Name *</span>
                  <input value={companyName} onChange={(e) => setCompanyName(e.target.value)} placeholder="e.g. Shadow Retail Pvt Ltd" className="w-full min-h-[38px] px-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700" />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-600 dark:text-slate-300">Brand Name</span>
                  <input value={brandName} onChange={(e) => setBrandName(e.target.value)} placeholder="Public-facing brand" className="w-full min-h-[38px] px-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700" />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-600 dark:text-slate-300">Industry</span>
                  <input value={industry} onChange={(e) => setIndustry(e.target.value)} placeholder="e.g. Consumer Electronics" className="w-full min-h-[38px] px-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700" />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-600 dark:text-slate-300">Website (optional)</span>
                  <input value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://example.com" className="w-full min-h-[38px] px-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700" />
                </label>
              </div>

              <div className="space-y-2">
                <div className="font-medium text-slate-600 dark:text-slate-300">
                  Business Type (configures recommended workspace modules)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {BUSINESS_TYPE_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleSelectType(opt.id)}
                      className={`p-2.5 rounded-xl border text-left transition-colors ${
                        businessType === opt.id
                          ? 'border-sky-500 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                          : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900'
                      }`}
                    >
                      <div className="font-semibold">{opt.label}</div>
                      <div className="text-[10px] opacity-75 line-clamp-2 mt-0.5">{opt.description}</div>
                    </button>
                  ))}
                </div>
              </div>

              <label className="block space-y-1">
                <span className="font-medium text-slate-600 dark:text-slate-300">Business Description</span>
                <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Briefly describe what your company sells and who you serve..." className="w-full p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700" />
              </label>
              <label className="block space-y-1">
                <span className="font-medium text-slate-600 dark:text-slate-300">Core Products / Services</span>
                <input value={productsServices} onChange={(e) => setProductsServices(e.target.value)} placeholder="e.g. Apparel, hardware accessories, consulting retainers" className="w-full min-h-[38px] px-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700" />
              </label>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-4">
              {suggestedNote && (
                <div className="rounded-xl border border-sky-500/35 bg-sky-500/10 p-2.5 text-[11px] text-sky-800 dark:text-sky-200">
                  {suggestedNote}
                </div>
              )}

              {needsCurrencyConfirm && (
                <div className="rounded-xl border border-amber-500/50 bg-amber-500/10 p-3 space-y-2 text-[11px] text-amber-900 dark:text-amber-200">
                  <div className="flex items-start gap-2 font-semibold">
                    <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                    <span>
                      Base currency change detected: {initialCurrency} → {currency} ({currencyMeta.decimals} decimals)
                    </span>
                  </div>
                  <p>
                    Existing orders and expenses stay preserved in their original currency ({initialCurrency}) and will NOT be silently rewritten. We recommend creating an encrypted backup before changing your base reporting currency.
                  </p>
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    {onCreateBackup && (
                      <button
                        type="button"
                        disabled={backupBusy}
                        onClick={() => void handleBackupNow()}
                        className="px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-medium inline-flex items-center gap-1"
                      >
                        <ShieldCheck size={12} /> {backupBusy ? 'Backing up…' : 'Create Backup Now'}
                      </button>
                    )}
                    <label className="flex items-center gap-1.5 cursor-pointer font-medium">
                      <input
                        type="checkbox"
                        checked={confirmCurrencyChange}
                        onChange={(e) => setConfirmCurrencyChange(e.target.checked)}
                      />
                      <span>I understand historical transactions keep their original currency</span>
                    </label>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <span className="font-medium text-slate-600 dark:text-slate-300">
                    Registered Country (ISO 3166-1)
                  </span>
                  <SearchableCountrySelect
                    valueCode={countryCode}
                    valueName={country}
                    onSelect={handleSelectCountry}
                  />
                </div>
                <div className="space-y-1">
                  <span className="font-medium text-slate-600 dark:text-slate-300">
                    Base Business Currency (ISO 4217)
                  </span>
                  <SearchableCurrencySelect
                    value={currency}
                    onSelect={handleSelectCurrency}
                  />
                </div>
                <label className="space-y-1">
                  <span className="font-medium text-slate-600 dark:text-slate-300">Business Location / City</span>
                  <input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="e.g. Bengaluru" className="w-full min-h-[38px] px-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700" />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-600 dark:text-slate-300">Locale Formatting</span>
                  <input value={locale} onChange={(e) => setLocale(e.target.value)} placeholder="e.g. en-IN, en-US, ja-JP" className="w-full min-h-[38px] px-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700" />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-600 dark:text-slate-300">Time Zone</span>
                  <input value={timeZone} onChange={(e) => setTimeZone(e.target.value)} placeholder="e.g. Asia/Kolkata" className="w-full min-h-[38px] px-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700" />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-600 dark:text-slate-300">Financial Year Start</span>
                  <select value={financialYearStart} onChange={(e) => setFinancialYearStart(e.target.value)} className="w-full min-h-[38px] px-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700">
                    {FY_PRESETS.map((fy) => (
                      <option key={fy.value} value={fy.value}>{fy.label}</option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-600 dark:text-slate-300">Tax Label</span>
                  <input value={taxName} onChange={(e) => setTaxName(e.target.value)} placeholder="GST / VAT / Sales Tax" className="w-full min-h-[38px] px-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700" />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-600 dark:text-slate-300">Default Tax Rate (%)</span>
                  <input type="number" min="0" max="50" step="0.5" value={taxRatePercent} onChange={(e) => setTaxRatePercent(e.target.value)} className="w-full min-h-[38px] px-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700" />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-600 dark:text-slate-300">Tax Regime</span>
                  <select value={taxRegime} onChange={(e) => setTaxRegime(e.target.value)} className="w-full min-h-[38px] px-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700">
                    <option value="standard">Standard</option>
                    <option value="gst_india">GST (India)</option>
                    <option value="gst">GST (SG / AU / NZ / CA)</option>
                    <option value="vat">VAT (UK / EU / GCC)</option>
                    <option value="sales_tax">Sales Tax (US)</option>
                    <option value="consumption_tax">Consumption Tax (JP)</option>
                    <option value="exempt">Tax Exempt</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-600 dark:text-slate-300">Tax ID / GSTIN / VAT # (optional)</span>
                  <input value={gstNumber} onChange={(e) => setGstNumber(e.target.value)} placeholder="e.g. 27ABCDE1234F1Z5" className="w-full min-h-[38px] px-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700" />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-600 dark:text-slate-300">Operating Hours</span>
                  <input value={operatingHours} onChange={(e) => setOperatingHours(e.target.value)} placeholder="09:00 - 18:00 Mon-Sat" className="w-full min-h-[38px] px-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700" />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-600 dark:text-slate-300">Team Size</span>
                  <select value={teamSize} onChange={(e) => setTeamSize(e.target.value)} className="w-full min-h-[38px] px-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700">
                    <option value="Solo">Solo founder</option>
                    <option value="1-5">1-5 people</option>
                    <option value="6-20">6-20 people</option>
                    <option value="21-50">21-50 people</option>
                    <option value="50+">50+ people</option>
                  </select>
                </label>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div className="space-y-2">
                <div className="font-medium text-slate-600 dark:text-slate-300">Sales Channels (optional)</div>
                <div className="flex flex-wrap gap-2">
                  {CHANNEL_OPTIONS.map((ch) => (
                    <button
                      key={ch}
                      type="button"
                      onClick={() => toggleChannel(ch)}
                      className={`px-3 py-1.5 rounded-lg border text-xs transition-colors ${
                        salesChannels.includes(ch)
                          ? 'bg-sky-600 text-white border-sky-600'
                          : 'border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-900'
                      }`}
                    >
                      {ch}
                    </button>
                  ))}
                </div>
              </div>

              <label className="block space-y-1">
                <span className="font-medium text-slate-600 dark:text-slate-300">Existing Business Systems (comma-separated)</span>
                <input value={existingSystems} onChange={(e) => setExistingSystems(e.target.value)} placeholder="e.g. Excel, Tally, Shopify, WhatsApp" className="w-full min-h-[38px] px-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700" />
              </label>

              <div className="space-y-2">
                <div className="font-medium text-slate-600 dark:text-slate-300">Active Workspace Modules</div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {ALL_MODULES.map((m) => {
                    const active = enabledModules.includes(m.id);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => toggleModule(m.id)}
                        className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-left text-xs ${
                          active
                            ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : 'border-slate-200 dark:border-slate-800 text-slate-500'
                        }`}
                      >
                        <Check size={13} className={active ? 'opacity-100' : 'opacity-20'} />
                        <span className="truncate">{m.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
          <button
            type="button"
            onClick={() => void handleFinish(mode === 'edit' ? Boolean(initialProfile?.onboardingCompleted) : false)}
            disabled={saving}
            className="px-3 py-2 rounded-lg text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white"
          >
            {mode === 'create' ? 'Save Draft' : 'Save Progress'}
          </button>

          <div className="flex items-center gap-2">
            {step > 0 && (
              <button
                type="button"
                onClick={() => setStep((s) => s - 1)}
                className="min-h-[36px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs inline-flex items-center gap-1"
              >
                <ChevronLeft size={14} /> Back
              </button>
            )}
            {step < steps.length - 1 ? (
              <button
                type="button"
                onClick={() => setStep((s) => s + 1)}
                className="min-h-[36px] px-4 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium inline-flex items-center gap-1"
              >
                Next <ChevronRight size={14} />
              </button>
            ) : (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleFinish(true)}
                className="min-h-[36px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center gap-1.5"
              >
                <Check size={14} />{' '}
                {saving
                  ? 'Saving...'
                  : mode === 'create'
                    ? 'Create Startup'
                    : 'Save Changes'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
