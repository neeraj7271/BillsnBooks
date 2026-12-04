import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  Request,
} from '@nestjs/common';
import { requireContext } from '../../common/http/request-context';
import { RuleEngineService } from './rule-engine.service';
import { RuleFieldType, RuleScope } from './rule-engine.types';
import { RuleActions, RuleConditions } from '../../infrastructure/persistence/entities/mapping-rule.orm-entity';

@Controller('v1/companies/:companyId/rules')
export class RuleEngineController {
  constructor(private readonly ruleEngine: RuleEngineService) {}

  @Get()
  listRules(
    @Param('companyId') companyId: string,
    @Query('scope') scope?: string,
    @Query('status') status?: string,
    @Request() req?: any,
  ) {
    const { tenantId } = requireContext(req);
    return this.ruleEngine.listRules(tenantId, companyId, scope, status);
  }

  @Post()
  createRule(
    @Param('companyId') companyId: string,
    @Body()
    body: {
      scope: RuleScope;
      fieldType?: RuleFieldType;
      matchType?: 'exact_norm' | 'contains' | 'regex';
      sourceText: string;
      conditions?: RuleConditions;
      actions: RuleActions;
      priority?: number;
    },
    @Request() req?: any,
  ) {
    const { tenantId, userId } = requireContext(req);
    return this.ruleEngine.createRule(tenantId, companyId, userId, body);
  }

  @Post('bulk')
  createRulesBulk(
    @Param('companyId') companyId: string,
    @Body()
    body: {
      rules: Array<{
        scope: RuleScope;
        fieldType?: RuleFieldType;
        matchType?: 'exact_norm' | 'contains' | 'regex';
        sourceText: string;
        conditions?: RuleConditions;
        actions: RuleActions;
        priority?: number;
      }>;
    },
    @Request() req?: any,
  ) {
    const { tenantId, userId } = requireContext(req);
    return this.ruleEngine.createRulesBulk(tenantId, companyId, userId, body?.rules || []);
  }

  @Patch(':ruleId')
  updateRule(
    @Param('companyId') companyId: string,
    @Param('ruleId') ruleId: string,
    @Body()
    body: {
      sourceText?: string;
      matchType?: string;
      conditions?: RuleConditions;
      actions?: RuleActions;
      priority?: number;
      status?: 'active' | 'disabled';
    },
    @Request() req?: any,
  ) {
    const { tenantId } = requireContext(req);
    return this.ruleEngine.updateRule(tenantId, companyId, ruleId, body);
  }

  @Delete(':ruleId')
  deleteRule(
    @Param('companyId') companyId: string,
    @Param('ruleId') ruleId: string,
    @Request() req?: any,
  ) {
    const { tenantId } = requireContext(req);
    return this.ruleEngine.deleteRule(tenantId, companyId, ruleId);
  }

  @Get('events')
  listEvents(
    @Param('companyId') companyId: string,
    @Query('scope') scope?: string,
    @Query('limit') limit?: string,
    @Request() req?: any,
  ) {
    const { tenantId } = requireContext(req);
    return this.ruleEngine.listEvents(tenantId, companyId, scope, limit ? parseInt(limit, 10) : 100);
  }
}
