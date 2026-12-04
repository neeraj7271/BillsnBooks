import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MappingRuleOrmEntity } from '../../infrastructure/persistence/entities/mapping-rule.orm-entity';
import { RuleLearningEventOrmEntity } from '../../infrastructure/persistence/entities/rule-learning-event.orm-entity';
import { RuleEngineService } from './rule-engine.service';
import { RuleEngineController } from './rule-engine.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([MappingRuleOrmEntity, RuleLearningEventOrmEntity]),
  ],
  controllers: [RuleEngineController],
  providers: [RuleEngineService],
  exports: [RuleEngineService],
})
export class RuleEngineModule {}
