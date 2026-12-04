import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { QueryRunner } from 'typeorm';
import { UnitOfWorkService } from '../../infrastructure/persistence/unit-of-work/unit-of-work.service';
import {
  MappingRuleOrmEntity,
  RuleActions,
  RuleConditions,
} from '../../infrastructure/persistence/entities/mapping-rule.orm-entity';
import { RuleLearningEventOrmEntity } from '../../infrastructure/persistence/entities/rule-learning-event.orm-entity';
import {
  ExtractorResult,
  LearnRuleInput,
  ResolveContextInput,
  RuleFieldType,
  RuleLedgerCandidate,
  RuleResolution,
  RuleScope,
} from './rule-engine.types';
import { normMatch, normMemory, tokenOverlapScore } from './rule-normalizer';
import {
  extractBankNarrationDetails,
  findMatchingCompanyLedger,
  isBankNoiseToken,
  isRemarkToken,
  PAYROLL_SETTLEMENT_SYNONYMS,
  resolveSystemBankRule,
} from './extractors/bank-narration.extractor';

@Injectable()
export class RuleEngineService {
  constructor(private readonly uow: UnitOfWorkService) {}

  /**
   * Scope-specific extractor registry. Extend here when adding new scopes
   * (e.g. SALES_REGISTER, PURCHASE_REGISTER, INVOICE_OCR).
   */
  extract(scope: RuleScope, rawText: string): ExtractorResult {
    if (scope === 'BANK_STATEMENT') {
      return extractBankNarrationDetails(rawText);
    }
    const cleaned = (rawText || '')
      .trim()
      .replace(/\s+/g, ' ')
      .replace(/^(?:M\/s\.?|Mr\.?|Mrs\.?|Ms\.?|Shri)\s+/i, '')
      .trim();
    return { extractedKey: cleaned, remark: null, channel: null };
  }

  /**
   * Increments confirmCount + hitCount when a rule-matched row is posted.
   */
  async recordConfirmByRuleId(qr: QueryRunner, ruleId: string): Promise<void> {
    if (!ruleId) return;
    const rule = await qr.manager.findOne(MappingRuleOrmEntity, { where: { id: ruleId } });
    if (!rule) return;
    const nowIso = new Date().toISOString();
    rule.stats = {
      hitCount: (rule.stats?.hitCount || 0) + 1,
      confirmCount: (rule.stats?.confirmCount || 0) + 1,
      overrideCount: rule.stats?.overrideCount || 0,
      lastHitAt: nowIso,
      lastLearnedAt: rule.stats?.lastLearnedAt || nowIso,
    };
    await qr.manager.save(MappingRuleOrmEntity, rule);
  }

  /**
   * Loads all active rules for a company & scope in a single query.
   * Call once per import batch and pass the array into `resolveSync`.
   */
  async loadCompanyRules(
    qr: QueryRunner,
    tenantId: string,
    companyId: string,
    scope: RuleScope,
  ): Promise<MappingRuleOrmEntity[]> {
    return qr.manager.find(MappingRuleOrmEntity, {
      where: { tenantId, companyId, scope, status: 'active' },
      order: { priority: 'DESC', updatedAt: 'DESC' },
    });
  }

  /**
   * Synchronous waterfall resolver for batch validation (zero DB queries per row).
   */
  resolveSync(
    input: ResolveContextInput,
    rules: MappingRuleOrmEntity[],
    ledgers: RuleLedgerCandidate[],
    allowedLedgerIds?: Set<string>,
  ): RuleResolution {
    const fieldType: RuleFieldType = input.fieldType || 'ledger';
    const rawText = (input.rawText || '').trim();
    const extracted = this.extract(input.scope, rawText);
    const keyNorm = normMemory(extracted.extractedKey);
    const rawNorm = normMemory(rawText);

    const baseUnmapped: RuleResolution = {
      matched: false,
      actions: {},
      source: 'unmapped',
      confidence: 0,
      ruleId: null,
      extractedKey: extracted.extractedKey,
      remark: extracted.remark,
    };

    if (!rawText) return baseUnmapped;

    const isAllowed = (ledgerId?: string | null): boolean => {
      if (!ledgerId) return false;
      if (allowedLedgerIds && !allowedLedgerIds.has(ledgerId)) return false;
      return ledgers.some((l) => l.id === ledgerId);
    };

    const matchesConditions = (cond: RuleConditions | undefined): boolean => {
      if (!cond) return true;
      if (cond.direction && input.direction && cond.direction !== input.direction) return false;
      if (cond.channel && extracted.channel && cond.channel.toUpperCase() !== extracted.channel.toUpperCase()) {
        return false;
      }
      if (typeof cond.minAmount === 'number' && typeof input.amount === 'number' && input.amount < cond.minAmount) {
        return false;
      }
      if (typeof cond.maxAmount === 'number' && typeof input.amount === 'number' && input.amount > cond.maxAmount) {
        return false;
      }
      return true;
    };

    const resolveRuleActions = (rule: MappingRuleOrmEntity): RuleActions | null => {
      const a = rule.actions || {};
      if (a.targetLedgerId && isAllowed(a.targetLedgerId)) {
        const led = ledgers.find((l) => l.id === a.targetLedgerId);
        return {
          ...a,
          targetLedgerName: led?.name || a.targetLedgerName || null,
        };
      }
      if (a.targetLedgerName) {
        const targetNorm = normMemory(a.targetLedgerName);
        const byName = ledgers.find(
          (l) => normMemory(l.name) === targetNorm && (!allowedLedgerIds || allowedLedgerIds.has(l.id)),
        );
        if (byName) {
          return { ...a, targetLedgerId: byName.id, targetLedgerName: byName.name };
        }
      }
      return null;
    };

    const scopedRules = rules.filter((r) => r.fieldType === fieldType && r.status === 'active');

    // 1. Exact normalized memory rules (prefer direction-specific over generic)
    const exactCandidates = scopedRules.filter(
      (r) =>
        r.matchType === 'exact_norm' &&
        (r.sourceNorm === keyNorm || (rawNorm && r.sourceNorm === rawNorm)) &&
        matchesConditions(r.conditions),
    );
    exactCandidates.sort((a, b) => {
      const dirScoreA = a.conditions?.direction ? 1 : 0;
      const dirScoreB = b.conditions?.direction ? 1 : 0;
      if (dirScoreB !== dirScoreA) return dirScoreB - dirScoreA;
      return b.priority - a.priority;
    });

    for (const rule of exactCandidates) {
      const actions = resolveRuleActions(rule);
      if (actions) {
        return {
          matched: true,
          actions,
          source: rule.origin === 'manual' ? 'manual_rule' : 'learned_rule',
          confidence: Number(rule.confidenceBase || 0.95),
          ruleId: rule.id,
          extractedKey: extracted.extractedKey,
          remark: extracted.remark,
        };
      }
    }

    // 2. User-created keyword (`contains`) and `regex` rules
    const rawUpper = rawText.toUpperCase();
    const keyUpper = extracted.extractedKey.toUpperCase();
    const patternRules = scopedRules.filter(
      (r) => (r.matchType === 'contains' || r.matchType === 'regex') && matchesConditions(r.conditions),
    );
    for (const rule of patternRules) {
      let hit = false;
      if (rule.matchType === 'contains') {
        const kw = (rule.sourceText || '').trim().toUpperCase();
        if (kw.length >= 2 && (rawUpper.includes(kw) || keyUpper.includes(kw))) hit = true;
      } else if (rule.matchType === 'regex') {
        try {
          const re = new RegExp(rule.sourceText, 'i');
          hit = re.test(rawText) || re.test(extracted.extractedKey);
        } catch {
          hit = false;
        }
      }
      if (hit) {
        const actions = resolveRuleActions(rule);
        if (actions) {
          return {
            matched: true,
            actions,
            source: 'keyword_rule',
            confidence: Number(rule.confidenceBase || 0.92),
            ruleId: rule.id,
            extractedKey: extracted.extractedKey,
            remark: extracted.remark,
          };
        }
      }
    }

    // 3. Built-in System Bank Rules (Bank Charges, Interest, Cash, Sweep, Tax)
    if (input.scope === 'BANK_STATEMENT') {
      const candidateLedgers = allowedLedgerIds ? ledgers.filter((l) => allowedLedgerIds.has(l.id)) : ledgers;
      const sysHit = resolveSystemBankRule(rawText, candidateLedgers);
      if (sysHit) {
        return {
          matched: true,
          actions: {
            targetLedgerId: sysHit.ledger.id,
            targetLedgerName: sysHit.ledger.name,
            bookingMode: sysHit.rule.bookingMode || null,
          },
          source: 'system_rule',
          confidence: 0.95,
          ruleId: null,
          ruleCategory: sysHit.rule.category,
          extractedKey: extracted.extractedKey,
          remark: extracted.remark,
        };
      }
    }

    // 4. Master Exact Match against extracted key
    const candidateLedgers = allowedLedgerIds ? ledgers.filter((l) => allowedLedgerIds.has(l.id)) : ledgers;
    if (extracted.extractedKey && !isBankNoiseToken(extracted.extractedKey)) {
      const keyMatchNorm = normMatch(extracted.extractedKey);
      const exactMasterRaw = candidateLedgers.filter((l) => {
        const ln = normMemory(l.name);
        const lm = normMatch(l.name);
        return (keyNorm && ln === keyNorm) || (keyMatchNorm.length >= 3 && lm === keyMatchNorm);
      });
      const exactMaster = Array.from(new Map(exactMasterRaw.map((l) => [l.id, l])).values());
      if (exactMaster.length === 1) {
        return {
          matched: true,
          actions: {
            targetLedgerId: exactMaster[0].id,
            targetLedgerName: exactMaster[0].name,
          },
          source: 'exact_master',
          confidence: 0.93,
          ruleId: null,
          extractedKey: extracted.extractedKey,
          remark: extracted.remark,
        };
      }
    }

    // 5. Payroll / Settlement remark fallback (BANK_STATEMENT)
    if (input.scope === 'BANK_STATEMENT' && extracted.remark && isRemarkToken(extracted.remark)) {
      const payrollLed = findMatchingCompanyLedger(PAYROLL_SETTLEMENT_SYNONYMS, candidateLedgers);
      if (payrollLed) {
        return {
          matched: true,
          actions: {
            targetLedgerId: payrollLed.id,
            targetLedgerName: payrollLed.name,
            bookingMode: input.direction === 'DEBIT' ? 'EXPENSE' : null,
          },
          source: 'system_rule',
          confidence: 0.88,
          ruleId: null,
          ruleCategory: 'payroll_settlement',
          extractedKey: extracted.extractedKey,
          remark: extracted.remark,
        };
      }
    }

    // 6. Fuzzy token-overlap match against extracted key
    if (extracted.extractedKey && !isBankNoiseToken(extracted.extractedKey)) {
      let bestLedger: RuleLedgerCandidate | null = null;
      let bestScore = 0;
      let secondScore = 0;
      for (const led of candidateLedgers) {
        const s = tokenOverlapScore(extracted.extractedKey, led.name);
        if (s > bestScore) {
          secondScore = bestScore;
          bestScore = s;
          bestLedger = led;
        } else if (s > secondScore) {
          secondScore = s;
        }
      }
      // Require strong score (>= 85) and clear margin over runner-up to avoid ambiguity
      if (bestLedger && bestScore >= 85 && (bestScore >= 95 || bestScore - secondScore >= 10)) {
        return {
          matched: true,
          actions: {
            targetLedgerId: bestLedger.id,
            targetLedgerName: bestLedger.name,
          },
          source: 'fuzzy_master',
          confidence: Number((bestScore / 100).toFixed(2)),
          ruleId: null,
          extractedKey: extracted.extractedKey,
          remark: extracted.remark,
        };
      }
      if (bestLedger && bestScore >= 40) {
        return {
          ...baseUnmapped,
          suggestedLedger: { id: bestLedger.id, name: bestLedger.name, score: bestScore },
        };
      }
    }

    return baseUnmapped;
  }

  /**
   * Learns from a user's confirmation or correction inside an active transaction,
   * recording an audit event and upserting the matching rule.
   */
  async learnWithQr(
    qr: QueryRunner,
    tenantId: string,
    companyId: string,
    userId: string | null,
    input: LearnRuleInput,
  ): Promise<MappingRuleOrmEntity | null> {
    const fieldType = input.fieldType || 'ledger';
    const matchType = input.matchType || 'exact_norm';
    const extracted = input.extractedKey
      ? { extractedKey: input.extractedKey }
      : this.extract(input.scope, input.rawText);

    const keyText = (extracted.extractedKey || input.rawText || '').trim();
    const sourceNorm = normMemory(keyText);
    const action = input.userAction || 'corrected';

    const ev = qr.manager.create(RuleLearningEventOrmEntity, {
      tenantId,
      companyId,
      scope: input.scope,
      fieldType,
      referenceId: input.referenceId || null,
      ruleId: null,
      rawText: (input.rawText || '').slice(0, 1000),
      extractedKey: sourceNorm || keyText.slice(0, 290),
      suggestedActions: input.suggestedActions || null,
      suggestedSource: input.suggestedSource || null,
      finalActions: input.finalActions || null,
      userAction: action,
      userId,
    });

    if (!sourceNorm || action === 'cleared' || !input.finalActions?.targetLedgerId) {
      await qr.manager.save(RuleLearningEventOrmEntity, ev);
      return null;
    }

    const direction = input.conditions?.direction;
    const candidates = await qr.manager.find(MappingRuleOrmEntity, {
      where: { tenantId, companyId, scope: input.scope, fieldType, matchType, sourceNorm },
    });

    const existing = candidates.find((c) => (c.conditions?.direction || null) === (direction || null)) || null;
    const nowIso = new Date().toISOString();

    let savedRule: MappingRuleOrmEntity;
    if (existing) {
      const prevLedgerId = existing.actions?.targetLedgerId || null;
      const prevMode = existing.actions?.bookingMode || null;
      const nextLedgerId = input.finalActions.targetLedgerId || null;
      const nextMode = input.finalActions.bookingMode || null;
      const changed = prevLedgerId !== nextLedgerId || prevMode !== nextMode;

      existing.sourceText = keyText;
      existing.actions = input.finalActions;
      existing.conditions = { ...(existing.conditions || {}), ...(input.conditions || {}) };
      existing.status = 'active';
      existing.stats = {
        hitCount: (existing.stats?.hitCount || 0) + 1,
        confirmCount: (existing.stats?.confirmCount || 0) + (action === 'accepted' && !changed ? 1 : 0),
        overrideCount: (existing.stats?.overrideCount || 0) + (changed ? 1 : 0),
        lastHitAt: nowIso,
        lastLearnedAt: nowIso,
      };
      savedRule = await qr.manager.save(MappingRuleOrmEntity, existing);
    } else {
      const created = qr.manager.create(MappingRuleOrmEntity, {
        tenantId,
        companyId,
        scope: input.scope,
        fieldType,
        matchType,
        sourceText: keyText,
        sourceNorm,
        conditions: input.conditions || {},
        actions: input.finalActions,
        priority: 100,
        origin: 'learned',
        confidenceBase: '0.95',
        stats: {
          hitCount: 0,
          confirmCount: action === 'accepted' ? 1 : 0,
          overrideCount: 0,
          lastHitAt: null,
          lastLearnedAt: nowIso,
        },
        status: 'active',
        createdBy: userId,
      });
      savedRule = await qr.manager.save(MappingRuleOrmEntity, created);
    }

    ev.ruleId = savedRule.id;
    await qr.manager.save(RuleLearningEventOrmEntity, ev);
    return savedRule;
  }

  async listRules(
    tenantId: string,
    companyId: string,
    scope?: string,
    status?: string,
  ): Promise<MappingRuleOrmEntity[]> {
    return this.uow.executeInTransaction(async (qr) => {
      const where: Record<string, any> = { tenantId, companyId };
      if (scope) where.scope = scope;
      if (status) where.status = status;
      return qr.manager.find(MappingRuleOrmEntity, {
        where,
        order: { priority: 'DESC', updatedAt: 'DESC' },
      });
    });
  }

  async createRule(
    tenantId: string,
    companyId: string,
    userId: string | null,
    body: {
      scope: RuleScope;
      fieldType?: RuleFieldType;
      matchType?: 'exact_norm' | 'contains' | 'regex';
      sourceText: string;
      conditions?: RuleConditions;
      actions: RuleActions;
      priority?: number;
    },
  ): Promise<MappingRuleOrmEntity> {
    if (!body.sourceText?.trim()) throw new BadRequestException('sourceText is required');
    if (!body.actions?.targetLedgerId) throw new BadRequestException('actions.targetLedgerId is required');
    const sourceNorm = normMemory(body.sourceText);
    if (!sourceNorm) throw new BadRequestException('sourceText must contain alphanumeric characters');

    return this.uow.executeInTransaction(async (qr) => {
      const rule = qr.manager.create(MappingRuleOrmEntity, {
        tenantId,
        companyId,
        scope: body.scope || 'BANK_STATEMENT',
        fieldType: body.fieldType || 'ledger',
        matchType: body.matchType || 'exact_norm',
        sourceText: body.sourceText.trim(),
        sourceNorm,
        conditions: body.conditions || {},
        actions: body.actions,
        priority: typeof body.priority === 'number' ? body.priority : 150,
        origin: 'manual',
        confidenceBase: '1.00',
        status: 'active',
        createdBy: userId,
      });
      return qr.manager.save(MappingRuleOrmEntity, rule);
    });
  }

  async createRulesBulk(
    tenantId: string,
    companyId: string,
    userId: string | null,
    items: Array<{
      scope: RuleScope;
      fieldType?: RuleFieldType;
      matchType?: 'exact_norm' | 'contains' | 'regex';
      sourceText: string;
      conditions?: RuleConditions;
      actions: RuleActions;
      priority?: number;
    }>,
  ): Promise<MappingRuleOrmEntity[]> {
    if (!Array.isArray(items) || items.length === 0) {
      throw new BadRequestException('At least one rule is required');
    }
    return this.uow.executeInTransaction(async (qr) => {
      const saved: MappingRuleOrmEntity[] = [];
      for (const body of items) {
        if (!body.sourceText?.trim() || !body.actions?.targetLedgerId) continue;
        const sourceNorm = normMemory(body.sourceText);
        if (!sourceNorm) continue;
        const matchType = body.matchType || 'exact_norm';
        const scope = body.scope || 'BANK_STATEMENT';
        const fieldType = body.fieldType || 'ledger';
        const direction = body.conditions?.direction || null;

        const existingCandidates = await qr.manager.find(MappingRuleOrmEntity, {
          where: { tenantId, companyId, scope, fieldType, matchType, sourceNorm },
        });
        const existing =
          existingCandidates.find((c) => (c.conditions?.direction || null) === direction) || null;

        if (existing) {
          existing.sourceText = body.sourceText.trim();
          existing.actions = body.actions;
          existing.conditions = body.conditions || {};
          existing.priority = typeof body.priority === 'number' ? body.priority : existing.priority;
          existing.origin = 'manual';
          existing.status = 'active';
          saved.push(await qr.manager.save(MappingRuleOrmEntity, existing));
        } else {
          const rule = qr.manager.create(MappingRuleOrmEntity, {
            tenantId,
            companyId,
            scope,
            fieldType,
            matchType,
            sourceText: body.sourceText.trim(),
            sourceNorm,
            conditions: body.conditions || {},
            actions: body.actions,
            priority: typeof body.priority === 'number' ? body.priority : 150,
            origin: 'manual',
            confidenceBase: '1.00',
            status: 'active',
            createdBy: userId,
          });
          saved.push(await qr.manager.save(MappingRuleOrmEntity, rule));
        }
      }
      return saved;
    });
  }

  async updateRule(
    tenantId: string,
    companyId: string,
    ruleId: string,
    patch: {
      sourceText?: string;
      matchType?: string;
      conditions?: RuleConditions;
      actions?: RuleActions;
      priority?: number;
      status?: 'active' | 'disabled';
    },
  ): Promise<MappingRuleOrmEntity> {
    return this.uow.executeInTransaction(async (qr) => {
      const rule = await qr.manager.findOne(MappingRuleOrmEntity, {
        where: { id: ruleId, tenantId, companyId },
      });
      if (!rule) throw new NotFoundException(`Rule ${ruleId} not found`);
      if (patch.sourceText !== undefined) {
        const s = patch.sourceText.trim();
        const n = normMemory(s);
        if (!n) throw new BadRequestException('sourceText must contain alphanumeric characters');
        rule.sourceText = s;
        rule.sourceNorm = n;
      }
      if (patch.matchType !== undefined) rule.matchType = patch.matchType;
      if (patch.conditions !== undefined) rule.conditions = patch.conditions;
      if (patch.actions !== undefined) rule.actions = patch.actions;
      if (patch.priority !== undefined) rule.priority = patch.priority;
      if (patch.status !== undefined) rule.status = patch.status;
      return qr.manager.save(MappingRuleOrmEntity, rule);
    });
  }

  async deleteRule(tenantId: string, companyId: string, ruleId: string): Promise<{ deleted: true }> {
    return this.uow.executeInTransaction(async (qr) => {
      const res = await qr.manager.delete(MappingRuleOrmEntity, { id: ruleId, tenantId, companyId });
      if (!res.affected) throw new NotFoundException(`Rule ${ruleId} not found`);
      return { deleted: true };
    });
  }

  async listEvents(
    tenantId: string,
    companyId: string,
    scope?: string,
    limit = 100,
  ): Promise<RuleLearningEventOrmEntity[]> {
    return this.uow.executeInTransaction(async (qr) => {
      const where: Record<string, any> = { tenantId, companyId };
      if (scope) where.scope = scope;
      return qr.manager.find(RuleLearningEventOrmEntity, {
        where,
        order: { createdAt: 'DESC' },
        take: Math.min(Math.max(limit, 1), 500),
      });
    });
  }
}
