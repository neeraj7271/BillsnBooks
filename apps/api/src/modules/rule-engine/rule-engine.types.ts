import { RuleActions, RuleConditions } from '../../infrastructure/persistence/entities/mapping-rule.orm-entity';

export type RuleScope =
  | 'BANK_STATEMENT'
  | 'SALES_REGISTER'
  | 'PURCHASE_REGISTER'
  | 'INVOICE_OCR'
  | 'EXPENSE';

export type RuleFieldType = 'ledger' | 'party' | 'item' | 'booking_mode' | 'tax';

export type RuleMatchType = 'exact_norm' | 'contains' | 'regex' | 'gstin' | 'hsn';

export type RuleOrigin = 'system' | 'learned' | 'manual';

export type RuleResolutionSource =
  | 'manual_rule'
  | 'learned_rule'
  | 'keyword_rule'
  | 'system_rule'
  | 'exact_master'
  | 'fuzzy_master'
  | 'unmapped';

export interface RuleLedgerCandidate {
  id: string;
  name: string;
  gstin?: string | null;
}

export interface ExtractorResult {
  /** Primary cleaned key for rule lookup (e.g. extracted counterparty name). */
  extractedKey: string;
  /** Optional secondary remark (e.g. SALARY, RENT, F&F). */
  remark?: string | null;
  /** Optional channel (UPI, NEFT, RTGS, IMPS, POS, CHEQUE). */
  channel?: string | null;
}

export interface ResolveContextInput {
  scope: RuleScope;
  fieldType?: RuleFieldType;
  rawText: string;
  direction?: 'DEBIT' | 'CREDIT';
  amount?: number;
  channel?: string;
}

export interface RuleResolution {
  matched: boolean;
  actions: RuleActions;
  source: RuleResolutionSource;
  confidence: number;
  ruleId: string | null;
  ruleCategory?: string;
  extractedKey: string;
  remark?: string | null;
  suggestedLedger?: { id: string; name: string; score: number } | null;
}

export interface LearnRuleInput {
  scope: RuleScope;
  fieldType?: RuleFieldType;
  referenceId?: string | null;
  rawText: string;
  /** Optional pre-extracted key; if omitted, the scope extractor computes it. */
  extractedKey?: string;
  matchType?: RuleMatchType;
  conditions?: RuleConditions;
  finalActions: RuleActions;
  suggestedActions?: RuleActions | null;
  suggestedSource?: string | null;
  userAction?: 'accepted' | 'corrected' | 'cleared';
}
