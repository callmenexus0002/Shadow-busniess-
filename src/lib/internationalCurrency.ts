/**
 * International Country (ISO 3166-1 alpha-2) & Currency (ISO 4217) Engine.
 * Zero external runtime dependencies — pure browser- and server-safe TypeScript.
 *
 * Financial precision rule:
 *   NEVER blindly divide every currency by 100.
 *   Use `getCurrencyDecimals(code)` (e.g., JPY = 0, INR/USD = 2, KWD/BHD/OMR = 3)
 *   and integer minor-unit math to avoid IEEE-754 floating-point drift.
 */

export interface CurrencyMetadata {
  code: string; // ISO 4217
  name: string;
  symbol: string;
  decimals: 0 | 2 | 3 | 4;
  defaultLocale: string;
  countries?: string[]; // Primary ISO 3166-1 alpha-2 associations
}

export interface CountryMetadata {
  code: string; // ISO 3166-1 alpha-2
  name: string;
  primaryCurrency: string; // ISO 4217
  alternateCurrencies?: string[];
  defaultLocale: string;
  defaultTimeZone: string;
  financialYearStart: string; // MM-DD
  financialYearLabel: string;
  suggestedTaxName: string;
  suggestedTaxRegime: string;
  taxGuidance: string;
}

export const ISO_4217_CURRENCIES: CurrencyMetadata[] = [
  { code: 'INR', name: 'Indian Rupee', symbol: '₹', decimals: 2, defaultLocale: 'en-IN', countries: ['IN'] },
  { code: 'USD', name: 'US Dollar', symbol: '$', decimals: 2, defaultLocale: 'en-US', countries: ['US', 'EC', 'SV', 'PR'] },
  { code: 'EUR', name: 'Euro', symbol: '€', decimals: 2, defaultLocale: 'en-IE', countries: ['DE', 'FR', 'IT', 'ES', 'NL', 'BE', 'AT', 'IE', 'PT', 'FI', 'GR'] },
  { code: 'GBP', name: 'British Pound Sterling', symbol: '£', decimals: 2, defaultLocale: 'en-GB', countries: ['GB'] },
  { code: 'AED', name: 'UAE Dirham', symbol: 'AED', decimals: 2, defaultLocale: 'en-AE', countries: ['AE'] },
  { code: 'SAR', name: 'Saudi Riyal', symbol: 'SAR', decimals: 2, defaultLocale: 'en-SA', countries: ['SA'] },
  { code: 'JPY', name: 'Japanese Yen', symbol: '¥', decimals: 0, defaultLocale: 'ja-JP', countries: ['JP'] },
  { code: 'CNY', name: 'Chinese Yuan', symbol: '¥', decimals: 2, defaultLocale: 'zh-CN', countries: ['CN'] },
  { code: 'CAD', name: 'Canadian Dollar', symbol: 'CA$', decimals: 2, defaultLocale: 'en-CA', countries: ['CA'] },
  { code: 'AUD', name: 'Australian Dollar', symbol: 'A$', decimals: 2, defaultLocale: 'en-AU', countries: ['AU'] },
  { code: 'NZD', name: 'New Zealand Dollar', symbol: 'NZ$', decimals: 2, defaultLocale: 'en-NZ', countries: ['NZ'] },
  { code: 'SGD', name: 'Singapore Dollar', symbol: 'S$', decimals: 2, defaultLocale: 'en-SG', countries: ['SG'] },
  { code: 'HKD', name: 'Hong Kong Dollar', symbol: 'HK$', decimals: 2, defaultLocale: 'en-HK', countries: ['HK'] },
  { code: 'CHF', name: 'Swiss Franc', symbol: 'CHF', decimals: 2, defaultLocale: 'de-CH', countries: ['CH'] },
  { code: 'KWD', name: 'Kuwaiti Dinar', symbol: 'KD', decimals: 3, defaultLocale: 'en-KW', countries: ['KW'] },
  { code: 'BHD', name: 'Bahraini Dinar', symbol: 'BD', decimals: 3, defaultLocale: 'en-BH', countries: ['BH'] },
  { code: 'OMR', name: 'Omani Rial', symbol: 'OMR', decimals: 3, defaultLocale: 'en-OM', countries: ['OM'] },
  { code: 'JOD', name: 'Jordanian Dinar', symbol: 'JD', decimals: 3, defaultLocale: 'en-JO', countries: ['JO'] },
  { code: 'TND', name: 'Tunisian Dinar', symbol: 'DT', decimals: 3, defaultLocale: 'fr-TN', countries: ['TN'] },
  { code: 'QAR', name: 'Qatari Riyal', symbol: 'QAR', decimals: 2, defaultLocale: 'en-QA', countries: ['QA'] },
  { code: 'KRW', name: 'South Korean Won', symbol: '₩', decimals: 0, defaultLocale: 'ko-KR', countries: ['KR'] },
  { code: 'VND', name: 'Vietnamese Dong', symbol: '₫', decimals: 0, defaultLocale: 'vi-VN', countries: ['VN'] },
  { code: 'IDR', name: 'Indonesian Rupiah', symbol: 'Rp', decimals: 0, defaultLocale: 'id-ID', countries: ['ID'] },
  { code: 'CLP', name: 'Chilean Peso', symbol: 'CLP$', decimals: 0, defaultLocale: 'es-CL', countries: ['CL'] },
  { code: 'ISK', name: 'Icelandic Króna', symbol: 'kr', decimals: 0, defaultLocale: 'is-IS', countries: ['IS'] },
  { code: 'MYR', name: 'Malaysian Ringgit', symbol: 'RM', decimals: 2, defaultLocale: 'en-MY', countries: ['MY'] },
  { code: 'THB', name: 'Thai Baht', symbol: '฿', decimals: 2, defaultLocale: 'th-TH', countries: ['TH'] },
  { code: 'PHP', name: 'Philippine Peso', symbol: '₱', decimals: 2, defaultLocale: 'en-PH', countries: ['PH'] },
  { code: 'PKR', name: 'Pakistani Rupee', symbol: 'Rs', decimals: 2, defaultLocale: 'en-PK', countries: ['PK'] },
  { code: 'BDT', name: 'Bangladeshi Taka', symbol: '৳', decimals: 2, defaultLocale: 'en-BD', countries: ['BD'] },
  { code: 'LKR', name: 'Sri Lankan Rupee', symbol: 'LKR', decimals: 2, defaultLocale: 'en-LK', countries: ['LK'] },
  { code: 'NPR', name: 'Nepalese Rupee', symbol: 'NPR', decimals: 2, defaultLocale: 'en-NP', countries: ['NP'] },
  { code: 'ZAR', name: 'South African Rand', symbol: 'R', decimals: 2, defaultLocale: 'en-ZA', countries: ['ZA'] },
  { code: 'NGN', name: 'Nigerian Naira', symbol: '₦', decimals: 2, defaultLocale: 'en-NG', countries: ['NG'] },
  { code: 'KES', name: 'Kenyan Shilling', symbol: 'KSh', decimals: 2, defaultLocale: 'en-KE', countries: ['KE'] },
  { code: 'EGP', name: 'Egyptian Pound', symbol: 'E£', decimals: 2, defaultLocale: 'en-EG', countries: ['EG'] },
  { code: 'TRY', name: 'Turkish Lira', symbol: '₺', decimals: 2, defaultLocale: 'tr-TR', countries: ['TR'] },
  { code: 'ILS', name: 'Israeli New Shekel', symbol: '₪', decimals: 2, defaultLocale: 'he-IL', countries: ['IL'] },
  { code: 'BRL', name: 'Brazilian Real', symbol: 'R$', decimals: 2, defaultLocale: 'pt-BR', countries: ['BR'] },
  { code: 'MXN', name: 'Mexican Peso', symbol: 'MX$', decimals: 2, defaultLocale: 'es-MX', countries: ['MX'] },
  { code: 'ARS', name: 'Argentine Peso', symbol: 'AR$', decimals: 2, defaultLocale: 'es-AR', countries: ['AR'] },
  { code: 'COP', name: 'Colombian Peso', symbol: 'CO$', decimals: 2, defaultLocale: 'es-CO', countries: ['CO'] },
  { code: 'PEN', name: 'Peruvian Sol', symbol: 'S/', decimals: 2, defaultLocale: 'es-PE', countries: ['PE'] },
  { code: 'SEK', name: 'Swedish Krona', symbol: 'kr', decimals: 2, defaultLocale: 'sv-SE', countries: ['SE'] },
  { code: 'NOK', name: 'Norwegian Krone', symbol: 'kr', decimals: 2, defaultLocale: 'nb-NO', countries: ['NO'] },
  { code: 'DKK', name: 'Danish Krone', symbol: 'kr', decimals: 2, defaultLocale: 'da-DK', countries: ['DK'] },
  { code: 'PLN', name: 'Polish Złoty', symbol: 'zł', decimals: 2, defaultLocale: 'pl-PL', countries: ['PL'] },
  { code: 'CZK', name: 'Czech Koruna', symbol: 'Kč', decimals: 2, defaultLocale: 'cs-CZ', countries: ['CZ'] },
  { code: 'HUF', name: 'Hungarian Forint', symbol: 'Ft', decimals: 2, defaultLocale: 'hu-HU', countries: ['HU'] },
  { code: 'RON', name: 'Romanian Leu', symbol: 'lei', decimals: 2, defaultLocale: 'ro-RO', countries: ['RO'] },
  { code: 'UAH', name: 'Ukrainian Hryvnia', symbol: '₴', decimals: 2, defaultLocale: 'uk-UA', countries: ['UA'] },
  { code: 'RUB', name: 'Russian Ruble', symbol: '₽', decimals: 2, defaultLocale: 'ru-RU', countries: ['RU'] },
  { code: 'TWD', name: 'New Taiwan Dollar', symbol: 'NT$', decimals: 2, defaultLocale: 'zh-TW', countries: ['TW'] },
  { code: 'MAD', name: 'Moroccan Dirham', symbol: 'MAD', decimals: 2, defaultLocale: 'fr-MA', countries: ['MA'] },
  { code: 'GHS', name: 'Ghanaian Cedi', symbol: 'GH₵', decimals: 2, defaultLocale: 'en-GH', countries: ['GH'] },
  { code: 'UGX', name: 'Ugandan Shilling', symbol: 'USh', decimals: 0, defaultLocale: 'en-UG', countries: ['UG'] },
  { code: 'TZS', name: 'Tanzanian Shilling', symbol: 'TSh', decimals: 2, defaultLocale: 'en-TZ', countries: ['TZ'] },
  { code: 'MUR', name: 'Mauritian Rupee', symbol: 'MUR', decimals: 2, defaultLocale: 'en-MU', countries: ['MU'] },
  { code: 'BWP', name: 'Botswana Pula', symbol: 'P', decimals: 2, defaultLocale: 'en-BW', countries: ['BW'] },
  { code: 'KZT', name: 'Kazakhstani Tenge', symbol: '₸', decimals: 2, defaultLocale: 'kk-KZ', countries: ['KZ'] },
  { code: 'GEL', name: 'Georgian Lari', symbol: '₾', decimals: 2, defaultLocale: 'ka-GE', countries: ['GE'] },
  { code: 'CLF', name: 'Chilean Unit of Account (UF)', symbol: 'UF', decimals: 4, defaultLocale: 'es-CL', countries: ['CL'] },
];

export const ISO_3166_COUNTRIES: CountryMetadata[] = [
  { code: 'IN', name: 'India', primaryCurrency: 'INR', alternateCurrencies: ['USD', 'EUR'], defaultLocale: 'en-IN', defaultTimeZone: 'Asia/Kolkata', financialYearStart: '04-01', financialYearLabel: '1 April – 31 March', suggestedTaxName: 'GST', suggestedTaxRegime: 'gst_india', taxGuidance: 'Configure applicable GSTIN, HSN/SAC codes, and slab rates.' },
  { code: 'US', name: 'United States', primaryCurrency: 'USD', defaultLocale: 'en-US', defaultTimeZone: 'America/New_York', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'Sales Tax', suggestedTaxRegime: 'sales_tax', taxGuidance: 'Configure state/local sales tax rates as applicable.' },
  { code: 'GB', name: 'United Kingdom', primaryCurrency: 'GBP', alternateCurrencies: ['EUR', 'USD'], defaultLocale: 'en-GB', defaultTimeZone: 'Europe/London', financialYearStart: '04-06', financialYearLabel: '6 April – 5 April', suggestedTaxName: 'VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Configure UK VAT registration and applicable rates.' },
  { code: 'AE', name: 'United Arab Emirates', primaryCurrency: 'AED', alternateCurrencies: ['USD', 'EUR'], defaultLocale: 'en-AE', defaultTimeZone: 'Asia/Dubai', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Configure UAE TRN and VAT rate if registered.' },
  { code: 'SA', name: 'Saudi Arabia', primaryCurrency: 'SAR', alternateCurrencies: ['USD'], defaultLocale: 'en-SA', defaultTimeZone: 'Asia/Riyadh', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Configure Saudi VAT / ZATCA settings.' },
  { code: 'JP', name: 'Japan', primaryCurrency: 'JPY', alternateCurrencies: ['USD'], defaultLocale: 'ja-JP', defaultTimeZone: 'Asia/Tokyo', financialYearStart: '04-01', financialYearLabel: '1 April – 31 March', suggestedTaxName: 'Consumption Tax', suggestedTaxRegime: 'standard', taxGuidance: 'Zero-decimal currency (¥1 = 1 minor unit).' },
  { code: 'DE', name: 'Germany', primaryCurrency: 'EUR', alternateCurrencies: ['USD', 'CHF'], defaultLocale: 'de-DE', defaultTimeZone: 'Europe/Berlin', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'MwSt / VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Configure German VAT / USt-IdNr.' },
  { code: 'FR', name: 'France', primaryCurrency: 'EUR', defaultLocale: 'fr-FR', defaultTimeZone: 'Europe/Paris', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'TVA / VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Configure EU VAT registration details.' },
  { code: 'IT', name: 'Italy', primaryCurrency: 'EUR', defaultLocale: 'it-IT', defaultTimeZone: 'Europe/Rome', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'IVA / VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Configure Italian VAT details.' },
  { code: 'ES', name: 'Spain', primaryCurrency: 'EUR', defaultLocale: 'es-ES', defaultTimeZone: 'Europe/Madrid', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'IVA / VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Configure Spanish VAT details.' },
  { code: 'NL', name: 'Netherlands', primaryCurrency: 'EUR', defaultLocale: 'nl-NL', defaultTimeZone: 'Europe/Amsterdam', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'BTW / VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Configure Dutch BTW details.' },
  { code: 'BE', name: 'Belgium', primaryCurrency: 'EUR', defaultLocale: 'fr-BE', defaultTimeZone: 'Europe/Brussels', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Configure Belgian VAT details.' },
  { code: 'AT', name: 'Austria', primaryCurrency: 'EUR', defaultLocale: 'de-AT', defaultTimeZone: 'Europe/Vienna', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'USt / VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Configure Austrian VAT details.' },
  { code: 'IE', name: 'Ireland', primaryCurrency: 'EUR', alternateCurrencies: ['GBP', 'USD'], defaultLocale: 'en-IE', defaultTimeZone: 'Europe/Dublin', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Configure Irish VAT details.' },
  { code: 'PT', name: 'Portugal', primaryCurrency: 'EUR', defaultLocale: 'pt-PT', defaultTimeZone: 'Europe/Lisbon', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'IVA / VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Configure Portuguese VAT details.' },
  { code: 'FI', name: 'Finland', primaryCurrency: 'EUR', defaultLocale: 'fi-FI', defaultTimeZone: 'Europe/Helsinki', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'ALV / VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Configure Finnish VAT details.' },
  { code: 'GR', name: 'Greece', primaryCurrency: 'EUR', defaultLocale: 'el-GR', defaultTimeZone: 'Europe/Athens', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Configure Greek VAT details.' },
  { code: 'CA', name: 'Canada', primaryCurrency: 'CAD', alternateCurrencies: ['USD'], defaultLocale: 'en-CA', defaultTimeZone: 'America/Toronto', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'GST / HST', suggestedTaxRegime: 'gst_hst', taxGuidance: 'Configure federal GST/HST and provincial tax.' },
  { code: 'AU', name: 'Australia', primaryCurrency: 'AUD', alternateCurrencies: ['USD', 'NZD'], defaultLocale: 'en-AU', defaultTimeZone: 'Australia/Sydney', financialYearStart: '07-01', financialYearLabel: '1 July – 30 June', suggestedTaxName: 'GST', suggestedTaxRegime: 'gst', taxGuidance: 'Configure ABN and Australian GST.' },
  { code: 'NZ', name: 'New Zealand', primaryCurrency: 'NZD', alternateCurrencies: ['AUD'], defaultLocale: 'en-NZ', defaultTimeZone: 'Pacific/Auckland', financialYearStart: '04-01', financialYearLabel: '1 April – 31 March', suggestedTaxName: 'GST', suggestedTaxRegime: 'gst', taxGuidance: 'Configure New Zealand GST.' },
  { code: 'SG', name: 'Singapore', primaryCurrency: 'SGD', alternateCurrencies: ['USD', 'EUR'], defaultLocale: 'en-SG', defaultTimeZone: 'Asia/Singapore', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'GST', suggestedTaxRegime: 'gst', taxGuidance: 'Configure Singapore GST if registered.' },
  { code: 'HK', name: 'Hong Kong', primaryCurrency: 'HKD', alternateCurrencies: ['USD', 'CNY'], defaultLocale: 'en-HK', defaultTimeZone: 'Asia/Hong_Kong', financialYearStart: '04-01', financialYearLabel: '1 April – 31 March', suggestedTaxName: 'Tax', suggestedTaxRegime: 'standard', taxGuidance: 'No general sales tax; configure corporate tax manually.' },
  { code: 'CH', name: 'Switzerland', primaryCurrency: 'CHF', alternateCurrencies: ['EUR'], defaultLocale: 'de-CH', defaultTimeZone: 'Europe/Zurich', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'MwSt / VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Configure Swiss VAT details.' },
  { code: 'CN', name: 'China', primaryCurrency: 'CNY', alternateCurrencies: ['USD', 'HKD'], defaultLocale: 'zh-CN', defaultTimeZone: 'Asia/Shanghai', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Configure China VAT / Fapiao requirements.' },
  { code: 'KR', name: 'South Korea', primaryCurrency: 'KRW', alternateCurrencies: ['USD'], defaultLocale: 'ko-KR', defaultTimeZone: 'Asia/Seoul', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Zero-decimal currency (₩1 = 1 minor unit).' },
  { code: 'KW', name: 'Kuwait', primaryCurrency: 'KWD', alternateCurrencies: ['USD'], defaultLocale: 'en-KW', defaultTimeZone: 'Asia/Kuwait', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'Tax', suggestedTaxRegime: 'standard', taxGuidance: 'Three-decimal currency (1 KWD = 1000 fils).' },
  { code: 'BH', name: 'Bahrain', primaryCurrency: 'BHD', alternateCurrencies: ['USD'], defaultLocale: 'en-BH', defaultTimeZone: 'Asia/Bahrain', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Three-decimal currency (1 BHD = 1000 fils).' },
  { code: 'OM', name: 'Oman', primaryCurrency: 'OMR', alternateCurrencies: ['USD'], defaultLocale: 'en-OM', defaultTimeZone: 'Asia/Muscat', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Three-decimal currency (1 OMR = 1000 baisa).' },
  { code: 'QA', name: 'Qatar', primaryCurrency: 'QAR', alternateCurrencies: ['USD'], defaultLocale: 'en-QA', defaultTimeZone: 'Asia/Qatar', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'Tax', suggestedTaxRegime: 'standard', taxGuidance: 'Configure tax rules as applicable.' },
  { code: 'JO', name: 'Jordan', primaryCurrency: 'JOD', alternateCurrencies: ['USD'], defaultLocale: 'en-JO', defaultTimeZone: 'Asia/Amman', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'Sales Tax', suggestedTaxRegime: 'sales_tax', taxGuidance: 'Three-decimal currency (1 JOD = 1000 fils).' },
  { code: 'MY', name: 'Malaysia', primaryCurrency: 'MYR', alternateCurrencies: ['SGD', 'USD'], defaultLocale: 'en-MY', defaultTimeZone: 'Asia/Kuala_Lumpur', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'SST', suggestedTaxRegime: 'standard', taxGuidance: 'Configure Malaysian SST details.' },
  { code: 'TH', name: 'Thailand', primaryCurrency: 'THB', defaultLocale: 'th-TH', defaultTimeZone: 'Asia/Bangkok', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Configure Thai VAT details.' },
  { code: 'ID', name: 'Indonesia', primaryCurrency: 'IDR', alternateCurrencies: ['USD'], defaultLocale: 'id-ID', defaultTimeZone: 'Asia/Jakarta', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'PPN / VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Zero-decimal display for Rupiah.' },
  { code: 'PH', name: 'Philippines', primaryCurrency: 'PHP', defaultLocale: 'en-PH', defaultTimeZone: 'Asia/Manila', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Configure Philippine BIR VAT details.' },
  { code: 'VN', name: 'Vietnam', primaryCurrency: 'VND', alternateCurrencies: ['USD'], defaultLocale: 'vi-VN', defaultTimeZone: 'Asia/Ho_Chi_Minh', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Zero-decimal currency (₫1 = 1 minor unit).' },
  { code: 'PK', name: 'Pakistan', primaryCurrency: 'PKR', defaultLocale: 'en-PK', defaultTimeZone: 'Asia/Karachi', financialYearStart: '07-01', financialYearLabel: '1 July – 30 June', suggestedTaxName: 'Sales Tax', suggestedTaxRegime: 'sales_tax', taxGuidance: 'Configure FBR sales tax details.' },
  { code: 'BD', name: 'Bangladesh', primaryCurrency: 'BDT', defaultLocale: 'en-BD', defaultTimeZone: 'Asia/Dhaka', financialYearStart: '07-01', financialYearLabel: '1 July – 30 June', suggestedTaxName: 'VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Configure Bangladesh VAT / BIN.' },
  { code: 'LK', name: 'Sri Lanka', primaryCurrency: 'LKR', defaultLocale: 'en-LK', defaultTimeZone: 'Asia/Colombo', financialYearStart: '04-01', financialYearLabel: '1 April – 31 March', suggestedTaxName: 'VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Configure Sri Lanka VAT details.' },
  { code: 'NP', name: 'Nepal', primaryCurrency: 'NPR', alternateCurrencies: ['INR'], defaultLocale: 'en-NP', defaultTimeZone: 'Asia/Kathmandu', financialYearStart: '07-16', financialYearLabel: 'Mid-July – Mid-July', suggestedTaxName: 'VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Configure Nepal PAN / VAT details.' },
  { code: 'ZA', name: 'South Africa', primaryCurrency: 'ZAR', defaultLocale: 'en-ZA', defaultTimeZone: 'Africa/Johannesburg', financialYearStart: '03-01', financialYearLabel: '1 March – 28/29 February', suggestedTaxName: 'VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Configure South African VAT.' },
  { code: 'NG', name: 'Nigeria', primaryCurrency: 'NGN', alternateCurrencies: ['USD'], defaultLocale: 'en-NG', defaultTimeZone: 'Africa/Lagos', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Configure Nigerian FIRS VAT.' },
  { code: 'KE', name: 'Kenya', primaryCurrency: 'KES', alternateCurrencies: ['USD'], defaultLocale: 'en-KE', defaultTimeZone: 'Africa/Nairobi', financialYearStart: '07-01', financialYearLabel: '1 July – 30 June', suggestedTaxName: 'VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Configure KRA eTIMS / VAT.' },
  { code: 'EG', name: 'Egypt', primaryCurrency: 'EGP', alternateCurrencies: ['USD'], defaultLocale: 'en-EG', defaultTimeZone: 'Africa/Cairo', financialYearStart: '07-01', financialYearLabel: '1 July – 30 June', suggestedTaxName: 'VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Configure Egypt VAT.' },
  { code: 'TR', name: 'Türkiye', primaryCurrency: 'TRY', alternateCurrencies: ['EUR', 'USD'], defaultLocale: 'tr-TR', defaultTimeZone: 'Europe/Istanbul', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'KDV / VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Configure Turkish KDV.' },
  { code: 'IL', name: 'Israel', primaryCurrency: 'ILS', alternateCurrencies: ['USD'], defaultLocale: 'he-IL', defaultTimeZone: 'Asia/Jerusalem', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Configure Israeli VAT.' },
  { code: 'BR', name: 'Brazil', primaryCurrency: 'BRL', defaultLocale: 'pt-BR', defaultTimeZone: 'America/Sao_Paulo', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'ICMS / ISS', suggestedTaxRegime: 'standard', taxGuidance: 'Configure Brazilian tax rates manually.' },
  { code: 'MX', name: 'Mexico', primaryCurrency: 'MXN', alternateCurrencies: ['USD'], defaultLocale: 'es-MX', defaultTimeZone: 'America/Mexico_City', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'IVA', suggestedTaxRegime: 'vat', taxGuidance: 'Configure Mexican IVA / CFDI.' },
  { code: 'SE', name: 'Sweden', primaryCurrency: 'SEK', alternateCurrencies: ['EUR'], defaultLocale: 'sv-SE', defaultTimeZone: 'Europe/Stockholm', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'Moms / VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Configure Swedish VAT.' },
  { code: 'NO', name: 'Norway', primaryCurrency: 'NOK', defaultLocale: 'nb-NO', defaultTimeZone: 'Europe/Oslo', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'MVA / VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Configure Norwegian MVA.' },
  { code: 'DK', name: 'Denmark', primaryCurrency: 'DKK', alternateCurrencies: ['EUR'], defaultLocale: 'da-DK', defaultTimeZone: 'Europe/Copenhagen', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'Moms / VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Configure Danish VAT.' },
  { code: 'PL', name: 'Poland', primaryCurrency: 'PLN', alternateCurrencies: ['EUR'], defaultLocale: 'pl-PL', defaultTimeZone: 'Europe/Warsaw', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Configure Polish VAT.' },
  { code: 'TW', name: 'Taiwan', primaryCurrency: 'TWD', alternateCurrencies: ['USD'], defaultLocale: 'zh-TW', defaultTimeZone: 'Asia/Taipei', financialYearStart: '01-01', financialYearLabel: '1 January – 31 December', suggestedTaxName: 'VAT', suggestedTaxRegime: 'vat', taxGuidance: 'Configure Taiwan business tax.' },
];

const CURRENCY_MAP = new Map(ISO_4217_CURRENCIES.map((c) => [c.code, c]));
const COUNTRY_MAP = new Map(ISO_3166_COUNTRIES.map((c) => [c.code, c]));

export function isValidCurrencyCode(code: string | null | undefined): boolean {
  if (!code || typeof code !== 'string') return false;
  return CURRENCY_MAP.has(code.trim().toUpperCase());
}

export function getCurrencyMeta(code: string | null | undefined): CurrencyMetadata {
  const upper = (code || 'USD').trim().toUpperCase();
  return CURRENCY_MAP.get(upper) ?? CURRENCY_MAP.get('USD')!;
}

export function getCurrencyDecimals(code: string | null | undefined): 0 | 2 | 3 | 4 {
  return getCurrencyMeta(code).decimals;
}

export function getMinorUnitFactor(code: string | null | undefined): number {
  return 10 ** getCurrencyDecimals(code);
}

export function getCountryMeta(codeOrName: string | null | undefined): CountryMetadata | null {
  if (!codeOrName || typeof codeOrName !== 'string') return null;
  const trimmed = codeOrName.trim();
  const byCode = COUNTRY_MAP.get(trimmed.toUpperCase());
  if (byCode) return byCode;
  const lower = trimmed.toLowerCase();
  return ISO_3166_COUNTRIES.find((c) => c.name.toLowerCase() === lower) ?? null;
}

export function getCountryDefaults(countryCode: string): CountryMetadata | null {
  return COUNTRY_MAP.get(countryCode.trim().toUpperCase()) ?? null;
}

/**
 * Decimal-safe conversion from a user-entered major unit string/number (e.g., "1234.56", "500", "12.345")
 * into exact integer minor units based on the currency's ISO 4217 decimal precision.
 * Avoids IEEE-754 floating-point errors (e.g. 19.99 * 100 === 1998.9999999999998).
 */
export function majorToMinorUnits(value: string | number, currencyCode: string): number {
  const decimals = getCurrencyDecimals(currencyCode);
  const raw = typeof value === 'number' ? value.toString() : value.trim();
  if (!raw || raw === '-') return 0;

  const normalized = raw.replace(/,/g, '').trim();
  const negative = normalized.startsWith('-');
  const unsigned = negative ? normalized.slice(1) : normalized;
  if (!/^\d+(\.\d+)?$/.test(unsigned)) {
    const parsed = Number(unsigned);
    if (!Number.isFinite(parsed)) return 0;
    const scaled = Math.round(parsed * 10 ** decimals);
    return negative ? -scaled : scaled;
  }

  const [intPart, fracPart = ''] = unsigned.split('.');
  const padded = fracPart.padEnd(decimals + 1, '0');
  const kept = decimals > 0 ? padded.slice(0, decimals) : '';
  const roundDigit = Number(padded[decimals] ?? '0');

  let minor = BigInt(intPart + kept);
  if (roundDigit >= 5) {
    minor += 1n;
  }
  const result = Number(minor);
  return negative ? -result : result;
}

/**
 * Exact conversion from integer minor units back to a decimal major unit number (for inputs/charts).
 */
export function minorToMajorUnits(minorUnits: number, currencyCode: string): number {
  const decimals = getCurrencyDecimals(currencyCode);
  if (decimals === 0) return Math.round(minorUnits || 0);
  return (minorUnits || 0) / 10 ** decimals;
}

/**
 * Formats integer minor units with the currency's exact decimal precision and locale.
 * e.g., INR 1234567 -> "₹12,345.67" (en-IN), JPY 5000 -> "¥5,000", KWD 12500 -> "KD 12.500"
 */
export function formatMinorUnits(
  minorUnits: number,
  currencyCode = 'USD',
  localeOverride?: string,
): string {
  const meta = getCurrencyMeta(currencyCode);
  const value = minorToMajorUnits(minorUnits || 0, meta.code);
  const locale = localeOverride?.trim() || meta.defaultLocale;
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: meta.code,
      minimumFractionDigits: meta.decimals,
      maximumFractionDigits: meta.decimals,
    }).format(value);
  } catch {
    return `${meta.symbol} ${value.toFixed(meta.decimals)}`;
  }
}

/**
 * Exact integer minor-unit arithmetic for tax computation (basis points or percent).
 */
export function computeTaxMinorUnits(subtotalMinor: number, taxRatePercent: number): number {
  if (!Number.isFinite(subtotalMinor) || !Number.isFinite(taxRatePercent) || taxRatePercent <= 0) {
    return 0;
  }
  const clampedRate = Math.max(0, Math.min(50, taxRatePercent));
  const rateBps = BigInt(Math.round(clampedRate * 100)); // 18% -> 1800 bps
  const sub = BigInt(Math.round(subtotalMinor));
  // Half-up rounding: (sub * rateBps + 5000) / 10000
  const numer = sub * rateBps;
  const rounded = numer >= 0n ? (numer + 5000n) / 10000n : (numer - 5000n) / 10000n;
  return Number(rounded);
}

/**
 * Exact integer minor-unit conversion across two currencies given an EXPLICIT verified rate.
 * NEVER invents a default exchange rate when rate is missing or invalid.
 */
export function convertMinorUnitsWithRate(params: {
  amountMinor: number;
  fromCurrency: string;
  toCurrency: string;
  rate: number; // 1 major unit of fromCurrency = `rate` major units of toCurrency
}): { ok: boolean; convertedMinor?: number; error?: string } {
  if (!isValidCurrencyCode(params.fromCurrency) || !isValidCurrencyCode(params.toCurrency)) {
    return { ok: false, error: 'Unsupported ISO 4217 currency code.' };
  }
  if (!Number.isFinite(params.rate) || params.rate <= 0) {
    return { ok: false, error: 'A valid positive exchange rate is required (no rate is fabricated).' };
  }
  const fromDec = getCurrencyDecimals(params.fromCurrency);
  const toDec = getCurrencyDecimals(params.toCurrency);
  if (params.fromCurrency.toUpperCase() === params.toCurrency.toUpperCase()) {
    return { ok: true, convertedMinor: Math.round(params.amountMinor) };
  }
  const fromMajor = params.amountMinor / 10 ** fromDec;
  const toMajor = fromMajor * params.rate;
  const convertedMinor = Math.round(toMajor * 10 ** toDec);
  return { ok: true, convertedMinor };
}

export interface FxRateRecord {
  fromCurrency: string;
  toCurrency: string;
  rate: number;
  source: 'manual_owner' | 'provider_api';
  providerName?: string;
  effectiveAt: string;
}

export interface FxRateProviderAdapter {
  name: string;
  fetchRate(fromCurrency: string, toCurrency: string): Promise<FxRateRecord | null>;
}

/**
 * Safe placeholder adapter indicating no external live FX API key is configured.
 * Returns null honestly instead of inventing exchange rates.
 */
export const unconfiguredFxProvider: FxRateProviderAdapter = {
  name: 'none_configured',
  async fetchRate() {
    return null;
  },
};

export function searchCountries(query: string): CountryMetadata[] {
  const q = query.trim().toLowerCase();
  if (!q) return ISO_3166_COUNTRIES;
  return ISO_3166_COUNTRIES.filter(
    (c) =>
      c.name.toLowerCase().includes(q) ||
      c.code.toLowerCase().includes(q) ||
      c.primaryCurrency.toLowerCase().includes(q),
  );
}

export function searchCurrencies(query: string): CurrencyMetadata[] {
  const q = query.trim().toLowerCase();
  if (!q) return ISO_4217_CURRENCIES;
  return ISO_4217_CURRENCIES.filter(
    (c) =>
      c.code.toLowerCase().includes(q) ||
      c.name.toLowerCase().includes(q) ||
      c.symbol.toLowerCase().includes(q),
  );
}
